import * as net from "net";
import { StringDecoder } from "node:string_decoder";
import { Z80DebugSession } from "./debugSession";
import { DebugBackendError, InternalDebugBackend } from "./backend";

type Request = { id?: number | string; method: string; params?: Record<string, any> };
type Response = { id?: number | string; result?: unknown; error?: { code: string; message: string } };
type Transport = { writeLine: (line: string) => void; end: () => void };
const MAX_FRAME = 1024 * 1024;
function invalid(message: string): never { throw new DebugBackendError("INVALID_ARGUMENT", message); }
function integer(value: unknown, minimum: number, maximum: number, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) invalid(`Invalid ${name}`);
  return value;
}

class Dispatcher {
  readonly backend: InternalDebugBackend;
  private owner?: object;
  constructor(readonly session: Z80DebugSession) { this.backend = new InternalDebugBackend(session); }
  disconnect(token: object): void { if (this.owner === token) void this.backend.pause(); }
  async handle(req: Request, token: object): Promise<unknown> {
    const p = req.params ?? {};
    const addr = () => integer(p.addr ?? 0, 0, 65535, "address");
    const stopped = () => this.backend.assertStopped();
    switch (req.method) {
      case "ping": return { pong: true };
      case "getBackendInfo": return this.backend.getInfo();
      case "run": {
        stopped(); this.owner = token;
        try { return await this.backend.run(p.maxSteps ?? 200000); }
        finally { if (this.owner === token) this.owner = undefined; }
      }
      case "pause": { const result = await this.backend.pause(); return { ...result.stop, ...result }; }
      case "stepInstruction": return this.backend.stepInstruction(p.count ?? 1);
      case "getRegisters": return this.session.getRegisters();
      case "setRegisters": {
        stopped(); const current = this.session.getRegisters();
        for (const [key, value] of Object.entries(p)) {
          if (!(key in current)) invalid(`Unknown register '${key}'`);
          integer(value, 0, ["pc", "sp", "ix", "iy"].includes(key) ? 65535 : 255, "register value");
        }
        return this.session.setRegisters(p);
      }
      case "readMemory": return this.session.readMemory(addr(), integer(p.len ?? 1, 0, 65536, "memory length"));
      case "writeMemory": {
        stopped(); const address = addr();
        if (!Array.isArray(p.data) || p.data.length > 65536) invalid("Invalid memory data");
        for (const byte of p.data) integer(byte, 0, 255, "memory byte");
        this.session.writeMemory(address, p.data); return { ok: true };
      }
      case "readPort": return this.session.readPort(integer(p.port ?? 0, 0, 65535, "port"));
      case "writePort": stopped(); this.session.writePort(integer(p.port ?? 0, 0, 65535, "port"), integer(p.value ?? 0, 0, 255, "port value")); return { ok: true };
      case "addBreakpoint":
        stopped();
        if (p.kind !== "exec" || p.condition !== undefined) throw new DebugBackendError("UNSUPPORTED", "Only unconditional execution breakpoints are supported");
        integer(p.addr, 0, 65535, "breakpoint address");
        if (typeof p.enabled !== "boolean" || (p.id !== undefined && typeof p.id !== "string")) invalid("Invalid breakpoint");
        return this.session.addBreakpoint(p as any);
      case "removeBreakpoint": stopped(); return { removed: this.session.removeBreakpoint(String(p.id ?? "")) };
      case "listBreakpoints": return this.session.listBreakpoints();
      case "getTimeState": return this.session.getTimeState();
      case "getCallStack": return this.session.getCallStack();
      case "getOutput": return this.session.getOutput();
      case "queueConsoleInput": return { queued: this.session.queueConsoleInput(String(p.text ?? ""), !!p.appendCr) };
      case "resolveAddress": return this.session.resolveAddress(addr());
      case "resolveLocation": return this.session.resolveLocation(p as any);
      case "quit": if (this.owner === token) await this.backend.pause(); return { bye: true };
      case "terminate": await this.backend.dispose(); return { bye: true };
      default: throw new DebugBackendError("METHOD_NOT_FOUND", `Unknown method: ${req.method}`);
    }
  }
}

function reader(dispatcher: Dispatcher, transport: Transport, terminate: () => void) {
  const token = {}, decoder = new StringDecoder("utf8"), pending = new Set<number | string>();
  let carry = "", closed = false;
  const send = (response: Response) => { if (!closed) transport.writeLine(JSON.stringify(response)); };
  const close = () => { if (closed) return; closed = true; dispatcher.disconnect(token); };
  const fail = (id: Request["id"], code: string, message: string) => send({ id, error: { code, message } });
  const processLine = async (line: string) => {
    let req: Request;
    try { req = JSON.parse(line); }
    catch { fail(undefined, "INVALID_JSON", "Invalid JSON request"); return; }
    if (!req || typeof req !== "object" || Array.isArray(req) || typeof req.method !== "string" ||
        (req.id !== undefined && typeof req.id !== "number" && typeof req.id !== "string") ||
        (req.params !== undefined && (!req.params || typeof req.params !== "object" || Array.isArray(req.params)))) {
      fail(undefined, "INVALID_REQUEST", "Invalid RPC request"); return;
    }
    if (req.id !== undefined && pending.has(req.id)) { fail(req.id, "INVALID_REQUEST", "Duplicate request id"); return; }
    if (req.id !== undefined) pending.add(req.id);
    try {
      const result = await dispatcher.handle(req, token);
      send({ id: req.id, result });
      if (req.method === "quit" || req.method === "terminate") {
        if (req.method === "terminate") terminate();
        close(); transport.end();
      }
    } catch (error: any) { fail(req.id, error?.code ?? "INTERNAL_ERROR", error?.message ?? String(error)); }
    finally { if (req.id !== undefined) pending.delete(req.id); }
  };
  return {
    close,
    read(chunk: Buffer | string) {
      if (closed) return;
      carry += typeof chunk === "string" ? chunk : decoder.write(chunk);
      while (!closed) {
        const newline = carry.indexOf("\n");
        if (newline < 0) break;
        const line = carry.slice(0, newline); carry = carry.slice(newline + 1);
        if (Buffer.byteLength(line) > MAX_FRAME) { fail(undefined, "FRAME_TOO_LARGE", "RPC frame exceeds 1 MiB"); close(); transport.end(); return; }
        if (line.trim()) void processLine(line);
      }
      if (Buffer.byteLength(carry) > MAX_FRAME) { fail(undefined, "FRAME_TOO_LARGE", "RPC frame exceeds 1 MiB"); close(); transport.end(); }
    },
  };
}

export function startDebugRpcStdio(session: Z80DebugSession): void {
  const dispatcher = new Dispatcher(session);
  const end = () => { process.stdout.write("", () => process.exit(0)); };
  const input = reader(dispatcher, { writeLine: line => { process.stdout.write(line + "\n"); }, end }, end);
  process.stdin.on("data", chunk => input.read(chunk));
  process.stdin.on("end", () => { input.close(); void dispatcher.backend.dispose(); });
}

export function startDebugRpcTcp(session: Z80DebugSession, host: string, port: number): net.Server {
  const dispatcher = new Dispatcher(session), sockets = new Set<net.Socket>();
  const shutdown = () => { server.close(); for (const socket of sockets) socket.end(); };
  const server = net.createServer(socket => {
    sockets.add(socket);
    const input = reader(dispatcher, { writeLine: line => { socket.write(line + "\n"); }, end: () => socket.end() }, shutdown);
    socket.on("data", chunk => input.read(chunk));
    socket.on("end", () => { input.close(); socket.end(); });
    socket.on("error", () => input.close());
    socket.on("close", () => { input.close(); sockets.delete(socket); });
  });
  server.on("close", () => { void dispatcher.backend.dispose(); });
  server.listen(port, host);
  return server;
}
