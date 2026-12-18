import * as net from "net";
import * as readline from "readline";
import { StringDecoder } from "node:string_decoder";
import { parseNum } from "./core";

type RpcResponse = {
  id?: number;
  result?: unknown;
  error?: { code: string; message: string };
};

function parseConnect(addr: string): { host: string; port: number } {
  const s = String(addr || "").trim();
  if (!s) return { host: "127.0.0.1", port: 4700 };
  const m = /^(.+):(\d+)$/.exec(s);
  if (m) {
    const port = Number.parseInt(m[2], 10);
    if (!(port >= 1 && port <= 65535)) throw new Error(`Invalid port: ${addr}`);
    return { host: m[1], port };
  }
  const port = Number.parseInt(s, 10);
  if (!(port >= 1 && port <= 65535)) throw new Error(`Invalid connect address: ${addr}`);
  return { host: "127.0.0.1", port };
}

export type DebugRpcClientOptions = { requestTimeoutMs?: number; connectTimeoutMs?: number; maxFrameBytes?: number; onDisconnect?: (error: Error) => void };
export class DebugRpcTransportError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}
export class DebugRpcClient {
  private socket: net.Socket | null = null;
  private connected = false;
  private connecting?: Promise<void>;
  private carry = "";
  private decoder = new StringDecoder("utf8");
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (res: RpcResponse) => void; reject: (error: Error) => void; timer?: NodeJS.Timeout }>();
  private readonly requestTimeout: number;
  private readonly connectTimeout: number;
  private readonly maxFrame: number;
  private readonly onDisconnect?: (error: Error) => void;
  constructor(options: DebugRpcClientOptions = {}) {
    this.onDisconnect = options.onDisconnect;
    this.requestTimeout = options.requestTimeoutMs ?? 10000;
    this.connectTimeout = options.connectTimeoutMs ?? 5000;
    this.maxFrame = options.maxFrameBytes ?? 1024 * 1024;
    for (const value of [this.requestTimeout, this.connectTimeout, this.maxFrame]) if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid RPC client limits");
    if (!this.connectTimeout || !this.maxFrame) throw new Error("RPC connect/frame limits must be positive");
  }
  async connect(addr: string): Promise<void> {
    if (this.connected) return;
    if (this.connecting) return this.connecting;
    const { host, port } = parseConnect(addr);
    const socket = net.createConnection({ host, port });
    this.socket = socket; this.carry = ""; this.decoder = new StringDecoder("utf8");
    const attempt = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { const error = new DebugRpcTransportError("TIMEOUT", "RPC connect timed out"); reject(error); this.fail(error, socket); }, this.connectTimeout);
      socket.once("connect", () => { clearTimeout(timer); if (this.socket !== socket) return; this.connected = true; resolve(); });
      socket.on("error", error => { clearTimeout(timer); reject(error); this.fail(error, socket); });
      socket.on("close", () => { clearTimeout(timer); const error = new DebugRpcTransportError("TRANSPORT_CLOSED", "RPC connection closed"); reject(error); this.fail(error, socket); });
      socket.on("end", () => this.fail(new DebugRpcTransportError("TRANSPORT_CLOSED", "RPC peer ended connection"), socket));
      socket.on("data", data => { if (this.socket === socket) this.onData(this.decoder.write(data)); });
    });
    this.connecting = attempt;
    try { await attempt; } finally { if (this.connecting === attempt) this.connecting = undefined; }
  }
  private fail(error: Error, socket = this.socket): void {
    if (socket !== this.socket) return;
    const wasConnected = this.connected;
    this.socket = null; this.connected = false; this.carry = "";
    socket?.destroy();
    for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(error); }
    this.pending.clear();
    if (wasConnected) this.onDisconnect?.(error);
  }
  close(): void { this.fail(new DebugRpcTransportError("TRANSPORT_CLOSED", "RPC client closed")); }
  request(method: string, params?: unknown, options: { timeoutMs?: number } = {}): Promise<RpcResponse> {
    if (!this.socket || !this.connected) throw new DebugRpcTransportError("TRANSPORT_CLOSED", "Not connected");
    const timeout = options.timeoutMs ?? this.requestTimeout;
    if (!Number.isSafeInteger(timeout) || timeout < 0) throw new Error("Invalid RPC request timeout");
    const id = this.nextId++, socket = this.socket;
    const line = JSON.stringify(params === undefined ? { id, method } : { id, method, params });
    if (Buffer.byteLength(line) > this.maxFrame) throw new DebugRpcTransportError("FRAME_TOO_LARGE", "RPC request exceeds frame limit");
    return new Promise((resolve, reject) => {
      const timer = timeout ? setTimeout(() => this.fail(new DebugRpcTransportError("TIMEOUT", "RPC request timed out: " + method), socket), timeout) : undefined;
      this.pending.set(id, { resolve, reject, timer });
      socket.write(line + "\n", error => { if (error) this.fail(error, socket); });
    });
  }
  private onData(chunk: string): void {
    this.carry += chunk;
    while (this.socket) {
      const index = this.carry.indexOf("\n");
      if (index < 0) break;
      const line = this.carry.slice(0, index).trim(); this.carry = this.carry.slice(index + 1);
      if (Buffer.byteLength(line) > this.maxFrame) { this.fail(new DebugRpcTransportError("FRAME_TOO_LARGE", "RPC response exceeds frame limit")); return; }
      if (!line) continue;
      let response: RpcResponse;
      try { response = JSON.parse(line); }
      catch { this.fail(new DebugRpcTransportError("INVALID_RESPONSE", "Invalid RPC JSON response")); return; }
      if (!response || typeof response !== "object" || Array.isArray(response) ||
          (response.id !== undefined && typeof response.id !== "number") ||
          (response.error !== undefined && (!response.error || typeof response.error.code !== "string" || typeof response.error.message !== "string"))) {
        this.fail(new DebugRpcTransportError("INVALID_RESPONSE", "Invalid RPC response")); return;
      }
      if (typeof response.id !== "number") continue;
      const request = this.pending.get(response.id); if (!request) continue;
      this.pending.delete(response.id); clearTimeout(request.timer); request.resolve(response);
    }
    if (Buffer.byteLength(this.carry) > this.maxFrame) this.fail(new DebugRpcTransportError("FRAME_TOO_LARGE", "RPC response exceeds frame limit"));
  }
}

function pretty(v: unknown): string {
  if (typeof v === "string") return v;
  return JSON.stringify(v, null, 2);
}

function parseBytes(text: string): number[] {
  return text
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => parseNum(s) & 0xff);
}

export async function runRemoteCommand(
  client: DebugRpcClient,
  raw: string,
): Promise<boolean> {
  const line = raw.trim();
  if (!line) return true;
  const t = line.split(/\s+/);
  const cmd = t[0].toLowerCase();

  const send = async (method: string, params?: unknown): Promise<boolean> => {
    const res = await client.request(method, params, method === "run" ? { timeoutMs: 0 } : {});
    if (res.error) {
      console.error(`${res.error.code}: ${res.error.message}`);
      return true;
    }
    console.log(pretty(res.result));
    if (method === "quit") return false;
    return true;
  };

  if (cmd === "quit" || cmd === "q" || cmd === "exit") return send("quit");
  if (cmd === "ping") return send("ping");
  if (cmd === "regs" || cmd === "r") return send("getRegisters");
  if (cmd === "break" || cmd === "b") {
    const sub = (t[1] ?? "list").toLowerCase();
    if (sub === "list") return send("listBreakpoints");
    if ((sub === "add" || sub === "del") && t[2]) {
      if (sub === "add") {
        return send("addBreakpoint", { kind: "exec", addr: parseNum(t[2]) & 0xffff, enabled: true });
      }
      return send("removeBreakpoint", { id: t[2] });
    }
    throw new Error(`Invalid break command: ${line}`);
  }
  if (cmd === "step" || cmd === "s") {
    return send("stepInstruction", { count: t[1] ? parseNum(t[1]) : 1 });
  }
  if (cmd === "run" || cmd === "c") {
    return send("run", { maxSteps: t[1] ? parseNum(t[1]) : 200000 });
  }
  if (cmd === "pause") return send("pause");
  if (cmd === "time") return send("getTimeState");
  if (cmd === "where") {
    if (!t[1]) throw new Error(`Invalid where command: ${line}`);
    return send("resolveAddress", { addr: parseNum(t[1]) & 0xffff });
  }
  if (cmd === "loc") {
    if (!t[1] || !t[2]) throw new Error(`Invalid loc command: ${line}`);
    const file = t[1];
    const lineNo = parseNum(t[2]);
    const column = t[3] ? parseNum(t[3]) : undefined;
    return send("resolveLocation", column != null ? { file, line: lineNo, column } : { file, line: lineNo });
  }
  if (cmd === "mem" || cmd === "d") {
    const addr = t[1] ? parseNum(t[1]) : 0;
    const len = t[2] ? parseNum(t[2]) : 64;
    return send("readMemory", { addr, len });
  }
  if (cmd === "write" || cmd === "wm") {
    if (!t[1] || !t[2]) throw new Error(`Invalid write command: ${line}`);
    const addr = parseNum(t[1]);
    const data = parseBytes(t.slice(2).join(" "));
    return send("writeMemory", { addr, data });
  }
  if (cmd === "readport" || cmd === "inp") {
    if (!t[1]) throw new Error(`Invalid readport command: ${line}`);
    return send("readPort", { port: parseNum(t[1]) & 0xffff });
  }
  if (cmd === "writeport" || cmd === "outp") {
    if (!t[1] || !t[2]) throw new Error(`Invalid writeport command: ${line}`);
    return send("writePort", { port: parseNum(t[1]) & 0xffff, value: parseNum(t[2]) & 0xff });
  }
  throw new Error(`Unknown command: ${line}`);
}

export async function runRemoteScript(
  client: DebugRpcClient,
  script: string,
): Promise<void> {
  const commands = script
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (const c of commands) {
    const keep = await runRemoteCommand(client, c);
    if (!keep) break;
  }
}

export async function runRemoteRepl(client: DebugRpcClient): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: "dbg-remote> ",
  });
  rl.prompt();
  let activeRun: Promise<void> | undefined;
  for await (const line of rl) {
    try {
      if (/^\s*(run|c)(\s|$)/i.test(line)) {
        if (activeRun) throw new Error("Target is already running");
        activeRun = runRemoteCommand(client, line).then(() => {}, error => {
          console.error(error instanceof Error ? error.message : String(error));
        }).finally(() => { activeRun = undefined; rl.prompt(); });
        rl.prompt();
        continue;
      }
      const keep = await runRemoteCommand(client, line);
      if (!keep) break;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(msg);
    }
    rl.prompt();
  }
  rl.close();
  // EOF must also release a pending run instead of leaving the REPL alive.
  if (activeRun) { client.close(); await activeRun; }
}
