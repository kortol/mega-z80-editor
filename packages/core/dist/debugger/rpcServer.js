"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.startDebugRpcStdio = startDebugRpcStdio;
exports.startDebugRpcTcp = startDebugRpcTcp;
const net = __importStar(require("net"));
const node_string_decoder_1 = require("node:string_decoder");
const backend_1 = require("./backend");
const MAX_FRAME = 1024 * 1024;
function invalid(message) { throw new backend_1.DebugBackendError("INVALID_ARGUMENT", message); }
function integer(value, minimum, maximum, name) {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum)
        invalid(`Invalid ${name}`);
    return value;
}
class Dispatcher {
    session;
    backend;
    owner;
    constructor(session) {
        this.session = session;
        this.backend = new backend_1.InternalDebugBackend(session);
    }
    disconnect(token) { if (this.owner === token)
        void this.backend.pause(); }
    async handle(req, token) {
        const p = req.params ?? {};
        const addr = () => integer(p.addr ?? 0, 0, 65535, "address");
        const stopped = () => this.backend.assertStopped();
        switch (req.method) {
            case "ping": return { pong: true };
            case "getBackendInfo": return this.backend.getInfo();
            case "run": {
                stopped();
                this.owner = token;
                try {
                    return await this.backend.run(p.maxSteps ?? 200000);
                }
                finally {
                    if (this.owner === token)
                        this.owner = undefined;
                }
            }
            case "pause": {
                const result = await this.backend.pause();
                return { ...result.stop, ...result };
            }
            case "stepInstruction": return this.backend.stepInstruction(p.count ?? 1);
            case "getRegisters": return this.session.getRegisters();
            case "setRegisters": {
                stopped();
                const current = this.session.getRegisters();
                for (const [key, value] of Object.entries(p)) {
                    if (!(key in current))
                        invalid(`Unknown register '${key}'`);
                    integer(value, 0, ["pc", "sp", "ix", "iy"].includes(key) ? 65535 : 255, "register value");
                }
                return this.session.setRegisters(p);
            }
            case "readMemory": return this.session.readMemory(addr(), integer(p.len ?? 1, 0, 65536, "memory length"));
            case "writeMemory": {
                stopped();
                const address = addr();
                if (!Array.isArray(p.data) || p.data.length > 65536)
                    invalid("Invalid memory data");
                for (const byte of p.data)
                    integer(byte, 0, 255, "memory byte");
                this.session.writeMemory(address, p.data);
                return { ok: true };
            }
            case "readPort": return this.session.readPort(integer(p.port ?? 0, 0, 65535, "port"));
            case "writePort":
                stopped();
                this.session.writePort(integer(p.port ?? 0, 0, 65535, "port"), integer(p.value ?? 0, 0, 255, "port value"));
                return { ok: true };
            case "addBreakpoint":
                stopped();
                if (p.kind !== "exec" || p.condition !== undefined)
                    throw new backend_1.DebugBackendError("UNSUPPORTED", "Only unconditional execution breakpoints are supported");
                integer(p.addr, 0, 65535, "breakpoint address");
                if (typeof p.enabled !== "boolean" || (p.id !== undefined && typeof p.id !== "string"))
                    invalid("Invalid breakpoint");
                return this.session.addBreakpoint(p);
            case "removeBreakpoint":
                stopped();
                return { removed: this.session.removeBreakpoint(String(p.id ?? "")) };
            case "listBreakpoints": return this.session.listBreakpoints();
            case "getTimeState": return this.session.getTimeState();
            case "getCallStack": return this.session.getCallStack();
            case "getOutput": return this.session.getOutput();
            case "queueConsoleInput": return { queued: this.session.queueConsoleInput(String(p.text ?? ""), !!p.appendCr) };
            case "resolveAddress": return this.session.resolveAddress(addr());
            case "resolveLocation": return this.session.resolveLocation(p);
            case "quit":
                if (this.owner === token)
                    await this.backend.pause();
                return { bye: true };
            case "terminate":
                await this.backend.dispose();
                return { bye: true };
            default: throw new backend_1.DebugBackendError("METHOD_NOT_FOUND", `Unknown method: ${req.method}`);
        }
    }
}
function reader(dispatcher, transport, terminate) {
    const token = {}, decoder = new node_string_decoder_1.StringDecoder("utf8"), pending = new Set();
    let carry = "", closed = false;
    const send = (response) => { if (!closed)
        transport.writeLine(JSON.stringify(response)); };
    const close = () => { if (closed)
        return; closed = true; dispatcher.disconnect(token); };
    const fail = (id, code, message) => send({ id, error: { code, message } });
    const processLine = async (line) => {
        let req;
        try {
            req = JSON.parse(line);
        }
        catch {
            fail(undefined, "INVALID_JSON", "Invalid JSON request");
            return;
        }
        if (!req || typeof req !== "object" || Array.isArray(req) || typeof req.method !== "string" ||
            (req.id !== undefined && typeof req.id !== "number" && typeof req.id !== "string") ||
            (req.params !== undefined && (!req.params || typeof req.params !== "object" || Array.isArray(req.params)))) {
            fail(undefined, "INVALID_REQUEST", "Invalid RPC request");
            return;
        }
        if (req.id !== undefined && pending.has(req.id)) {
            fail(req.id, "INVALID_REQUEST", "Duplicate request id");
            return;
        }
        if (req.id !== undefined)
            pending.add(req.id);
        try {
            const result = await dispatcher.handle(req, token);
            send({ id: req.id, result });
            if (req.method === "quit" || req.method === "terminate") {
                if (req.method === "terminate")
                    terminate();
                close();
                transport.end();
            }
        }
        catch (error) {
            fail(req.id, error?.code ?? "INTERNAL_ERROR", error?.message ?? String(error));
        }
        finally {
            if (req.id !== undefined)
                pending.delete(req.id);
        }
    };
    return {
        close,
        read(chunk) {
            if (closed)
                return;
            carry += typeof chunk === "string" ? chunk : decoder.write(chunk);
            while (!closed) {
                const newline = carry.indexOf("\n");
                if (newline < 0)
                    break;
                const line = carry.slice(0, newline);
                carry = carry.slice(newline + 1);
                if (Buffer.byteLength(line) > MAX_FRAME) {
                    fail(undefined, "FRAME_TOO_LARGE", "RPC frame exceeds 1 MiB");
                    close();
                    transport.end();
                    return;
                }
                if (line.trim())
                    void processLine(line);
            }
            if (Buffer.byteLength(carry) > MAX_FRAME) {
                fail(undefined, "FRAME_TOO_LARGE", "RPC frame exceeds 1 MiB");
                close();
                transport.end();
            }
        },
    };
}
function startDebugRpcStdio(session) {
    const dispatcher = new Dispatcher(session);
    const end = () => { process.stdout.write("", () => process.exit(0)); };
    const input = reader(dispatcher, { writeLine: line => { process.stdout.write(line + "\n"); }, end }, end);
    process.stdin.on("data", chunk => input.read(chunk));
    process.stdin.on("end", () => { input.close(); void dispatcher.backend.dispose(); });
}
function startDebugRpcTcp(session, host, port) {
    const dispatcher = new Dispatcher(session), sockets = new Set();
    const shutdown = () => { server.close(); for (const socket of sockets)
        socket.end(); };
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
