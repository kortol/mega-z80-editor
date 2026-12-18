import { EventEmitter } from "node:events";
import { spawn, ChildProcess, execFile } from "node:child_process";
import path from "node:path";
import { DebugBackendError } from "@mz80/core";
import { escapeXml, OpenMsxXmlMessage, OpenMsxXmlReader } from "./xml";

export type OpenMsxTransportOptions = { executable: string; args: string[]; commandTimeoutMs?: number; maxFrameBytes?: number; visible?: boolean };
type Pending = { source: string; resolve: (text: string) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

/** One FIFO command in flight. Updates/logs never consume the reply slot. */
export class OpenMsxTransport extends EventEmitter {
  private readonly child: ChildProcess;
  private readonly queue: Pending[] = [];
  private active?: Pending;
  private fatal?: Error;
  private expectedExit = false;
  private shutdownPromise?: Promise<void>;
  private readonly closed: Promise<void>;
  private didClose = false;
  private stderr = "";
  private targetPid?: number;
  private targetExited = false;
  private exitCode: number | null = null;
  private readonly timeout: number;
  private readonly maxFrame: number;
  private readyResolve!: () => void;
  private readyReject!: (error: Error) => void;
  private readonly ready: Promise<void>;
  private constructor(options: OpenMsxTransportOptions) {
    super();
    this.timeout = options.commandTimeoutMs ?? 5000; this.maxFrame = options.maxFrameBytes ?? 1024 * 1024;
    if (!Number.isSafeInteger(this.timeout) || this.timeout < 1 || this.timeout > 60000 || !Number.isSafeInteger(this.maxFrame) || this.maxFrame < 64) throw new DebugBackendError("INVALID_ARGUMENT", "Invalid openMSX transport limits");
    this.ready = new Promise((resolve, reject) => { this.readyResolve = resolve; this.readyReject = reject; });
    // No shell. A detached Windows child has no parent console.
    this.child = spawn(process.execPath, [path.join(__dirname, "helper.js")], {
      detached: process.platform === "win32", windowsHide: true, stdio: ["pipe", "pipe", "pipe", "ipc"],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    });
    const parser = new OpenMsxXmlReader(message => this.receive(message), this.maxFrame);
    const startupTimer = setTimeout(() => this.abort(new DebugBackendError("TIMEOUT", "openMSX helper startup timed out")), this.timeout);
    this.child.on("message", (message: any) => {
      if (message?.type === "ready") { this.targetPid = message.pid; clearTimeout(startupTimer); this.readyResolve(); }
      else if (message?.type === "failure") this.abort(new DebugBackendError("LAUNCH_FAILED", String(message.message)));
      else if (message?.type === "exit") { this.targetExited = true; this.exitCode = message.code; }
    });
    this.child.on("error", error => this.abort(new DebugBackendError("LAUNCH_FAILED", error.message)));
    this.child.stdin!.on("error", error => this.abort(new DebugBackendError("TRANSPORT_CLOSED", error.message)));
    this.child.stdout!.on("data", (chunk: Buffer) => {
      try { parser.push(chunk); } catch (error) { this.abort(new DebugBackendError("INVALID_XML", (error as Error).message)); }
    });
    this.child.stderr!.on("data", chunk => { this.stderr = (this.stderr + chunk.toString()).slice(-8192); });
    this.closed = new Promise(resolve => this.child.once("close", code => {
      clearTimeout(startupTimer); this.didClose = true; this.exitCode ??= code;
      // An abruptly killed helper cannot run its disconnect/child cleanup handler.
      if (!this.targetExited && this.targetPid) {
        try { process.kill(this.targetPid); } catch { /* The owned emulator may already be gone. */ }
      }
      if (!this.expectedExit && !this.fatal) {
        let detail = ""; try { parser.end(); } catch (error) { detail = (error as Error).message + "; "; }
        this.fail(new DebugBackendError("TRANSPORT_CLOSED", `${detail}openMSX closed (${code}): ${this.stderr}`));
      }
      this.rejectPending(this.fatal ?? new DebugBackendError("TRANSPORT_CLOSED", "openMSX closed"));
      resolve();
    }));
    this.child.send({ type: "launch", executable: options.executable, args: options.args, visible: options.visible === true });
    this.child.stdin!.write("<openmsx-control>\n");
  }
  static async launch(options: OpenMsxTransportOptions): Promise<OpenMsxTransport> {
    const transport = new OpenMsxTransport(options);
    try { await transport.ready; return transport; }
    catch (error) { await transport.shutdown(); throw error; }
  }
  getDetails() { return { processId: this.targetPid, helperProcessId: this.child.pid, exitCode: this.exitCode, stderr: this.stderr }; }
  command(source: string): Promise<string> {
    if (this.fatal || this.didClose || this.expectedExit) return Promise.reject(this.fatal ?? new DebugBackendError("TRANSPORT_CLOSED", "openMSX is closing"));
    let encoded: string;
    try { encoded = escapeXml(source); } catch (error) { return Promise.reject(new DebugBackendError("INVALID_ARGUMENT", (error as Error).message)); }
    if (Buffer.byteLength(encoded) > this.maxFrame || this.queue.length >= 128) return Promise.reject(new DebugBackendError("INVALID_ARGUMENT", "openMSX command/queue limit exceeded"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.abort(new DebugBackendError("TIMEOUT", "openMSX command timed out")), this.timeout);
      this.queue.push({ source: encoded, resolve, reject, timer }); this.dispatch();
    });
  }
  private dispatch(): void {
    if (this.active || this.fatal || this.didClose) return;
    this.active = this.queue.shift();
    if (this.active) this.child.stdin!.write(`<command>${this.active.source}</command>\n`);
  }
  private receive(message: OpenMsxXmlMessage): void {
    if (this.fatal) return;
    if (message.tag !== "reply") { this.emit(message.tag, message); return; }
    const request = this.active;
    if (!request || !["ok", "nok"].includes(message.attributes.result)) throw new Error("Unmatched/invalid openMSX reply");
    this.active = undefined; clearTimeout(request.timer);
    if (message.attributes.result === "ok") request.resolve(message.text);
    else request.reject(new DebugBackendError("COMMAND_FAILED", message.text));
    this.dispatch();
  }
  private rejectPending(error: Error): void {
    const pending = [...(this.active ? [this.active] : []), ...this.queue]; this.active = undefined; this.queue.length = 0;
    for (const request of pending) { clearTimeout(request.timer); request.reject(error); }
    this.readyReject(error);
  }
  private fail(error: Error): void {
    if (this.fatal) return;
    this.fatal = error; this.rejectPending(error); this.emit("closed", error);
  }
  abort(error: Error): void {
    this.fail(error);
    if (this.child.connected) this.child.send({ type: "abort" }, () => {});
    this.child.stdin?.end();
    void this.shutdown().catch(error => this.emit("cleanupFailure", error));
  }
  shutdown(): Promise<void> {
    if (!this.shutdownPromise) this.shutdownPromise = this.closeOwnedProcesses();
    return this.shutdownPromise;
  }
  private async closeOwnedProcesses(): Promise<void> {
    if (!this.fatal && !this.didClose) {
      const exit = this.command("exit"); this.expectedExit = true;
      try { await exit; } catch { /* Fatal/early exit still releases every request. */ }
    }
    this.child.stdin?.end();
    await this.waitClosed(1800);
    if (!this.didClose) {
      if (this.child.connected) this.child.send({ type: "abort" }, () => {});
      await this.waitClosed(1000);
    }
    if (!this.didClose) {
      // Only this owned helper PID/tree is targeted, never a process name.
      if (process.platform === "win32" && this.child.pid) await new Promise<void>(resolve => execFile("taskkill", ["/PID", String(this.child.pid), "/T", "/F"], { windowsHide: true }, () => resolve()));
      else this.child.kill("SIGKILL");
      await this.waitClosed(1000);
      if (!this.didClose) throw new DebugBackendError("TIMEOUT", "openMSX helper cleanup timed out");
    }
  }
  private async waitClosed(timeout: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    try { await Promise.race([this.closed, new Promise<void>(resolve => { timer = setTimeout(resolve, timeout); })]); }
    finally { clearTimeout(timer); }
  }
}
