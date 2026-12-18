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
exports.DebugRpcClient = exports.DebugRpcTransportError = void 0;
exports.runRemoteCommand = runRemoteCommand;
exports.runRemoteScript = runRemoteScript;
exports.runRemoteRepl = runRemoteRepl;
const net = __importStar(require("net"));
const readline = __importStar(require("readline"));
const node_string_decoder_1 = require("node:string_decoder");
const core_1 = require("./core");
function parseConnect(addr) {
    const s = String(addr || "").trim();
    if (!s)
        return { host: "127.0.0.1", port: 4700 };
    const m = /^(.+):(\d+)$/.exec(s);
    if (m) {
        const port = Number.parseInt(m[2], 10);
        if (!(port >= 1 && port <= 65535))
            throw new Error(`Invalid port: ${addr}`);
        return { host: m[1], port };
    }
    const port = Number.parseInt(s, 10);
    if (!(port >= 1 && port <= 65535))
        throw new Error(`Invalid connect address: ${addr}`);
    return { host: "127.0.0.1", port };
}
class DebugRpcTransportError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}
exports.DebugRpcTransportError = DebugRpcTransportError;
class DebugRpcClient {
    socket = null;
    connected = false;
    connecting;
    carry = "";
    decoder = new node_string_decoder_1.StringDecoder("utf8");
    nextId = 1;
    pending = new Map();
    requestTimeout;
    connectTimeout;
    maxFrame;
    onDisconnect;
    constructor(options = {}) {
        this.onDisconnect = options.onDisconnect;
        this.requestTimeout = options.requestTimeoutMs ?? 10000;
        this.connectTimeout = options.connectTimeoutMs ?? 5000;
        this.maxFrame = options.maxFrameBytes ?? 1024 * 1024;
        for (const value of [this.requestTimeout, this.connectTimeout, this.maxFrame])
            if (!Number.isSafeInteger(value) || value < 0)
                throw new Error("Invalid RPC client limits");
        if (!this.connectTimeout || !this.maxFrame)
            throw new Error("RPC connect/frame limits must be positive");
    }
    async connect(addr) {
        if (this.connected)
            return;
        if (this.connecting)
            return this.connecting;
        const { host, port } = parseConnect(addr);
        const socket = net.createConnection({ host, port });
        this.socket = socket;
        this.carry = "";
        this.decoder = new node_string_decoder_1.StringDecoder("utf8");
        const attempt = new Promise((resolve, reject) => {
            const timer = setTimeout(() => { const error = new DebugRpcTransportError("TIMEOUT", "RPC connect timed out"); reject(error); this.fail(error, socket); }, this.connectTimeout);
            socket.once("connect", () => { clearTimeout(timer); if (this.socket !== socket)
                return; this.connected = true; resolve(); });
            socket.on("error", error => { clearTimeout(timer); reject(error); this.fail(error, socket); });
            socket.on("close", () => { clearTimeout(timer); const error = new DebugRpcTransportError("TRANSPORT_CLOSED", "RPC connection closed"); reject(error); this.fail(error, socket); });
            socket.on("end", () => this.fail(new DebugRpcTransportError("TRANSPORT_CLOSED", "RPC peer ended connection"), socket));
            socket.on("data", data => { if (this.socket === socket)
                this.onData(this.decoder.write(data)); });
        });
        this.connecting = attempt;
        try {
            await attempt;
        }
        finally {
            if (this.connecting === attempt)
                this.connecting = undefined;
        }
    }
    fail(error, socket = this.socket) {
        if (socket !== this.socket)
            return;
        const wasConnected = this.connected;
        this.socket = null;
        this.connected = false;
        this.carry = "";
        socket?.destroy();
        for (const request of this.pending.values()) {
            clearTimeout(request.timer);
            request.reject(error);
        }
        this.pending.clear();
        if (wasConnected)
            this.onDisconnect?.(error);
    }
    close() { this.fail(new DebugRpcTransportError("TRANSPORT_CLOSED", "RPC client closed")); }
    request(method, params, options = {}) {
        if (!this.socket || !this.connected)
            throw new DebugRpcTransportError("TRANSPORT_CLOSED", "Not connected");
        const timeout = options.timeoutMs ?? this.requestTimeout;
        if (!Number.isSafeInteger(timeout) || timeout < 0)
            throw new Error("Invalid RPC request timeout");
        const id = this.nextId++, socket = this.socket;
        const line = JSON.stringify(params === undefined ? { id, method } : { id, method, params });
        if (Buffer.byteLength(line) > this.maxFrame)
            throw new DebugRpcTransportError("FRAME_TOO_LARGE", "RPC request exceeds frame limit");
        return new Promise((resolve, reject) => {
            const timer = timeout ? setTimeout(() => this.fail(new DebugRpcTransportError("TIMEOUT", "RPC request timed out: " + method), socket), timeout) : undefined;
            this.pending.set(id, { resolve, reject, timer });
            socket.write(line + "\n", error => { if (error)
                this.fail(error, socket); });
        });
    }
    onData(chunk) {
        this.carry += chunk;
        while (this.socket) {
            const index = this.carry.indexOf("\n");
            if (index < 0)
                break;
            const line = this.carry.slice(0, index).trim();
            this.carry = this.carry.slice(index + 1);
            if (Buffer.byteLength(line) > this.maxFrame) {
                this.fail(new DebugRpcTransportError("FRAME_TOO_LARGE", "RPC response exceeds frame limit"));
                return;
            }
            if (!line)
                continue;
            let response;
            try {
                response = JSON.parse(line);
            }
            catch {
                this.fail(new DebugRpcTransportError("INVALID_RESPONSE", "Invalid RPC JSON response"));
                return;
            }
            if (!response || typeof response !== "object" || Array.isArray(response) ||
                (response.id !== undefined && typeof response.id !== "number") ||
                (response.error !== undefined && (!response.error || typeof response.error.code !== "string" || typeof response.error.message !== "string"))) {
                this.fail(new DebugRpcTransportError("INVALID_RESPONSE", "Invalid RPC response"));
                return;
            }
            if (typeof response.id !== "number")
                continue;
            const request = this.pending.get(response.id);
            if (!request)
                continue;
            this.pending.delete(response.id);
            clearTimeout(request.timer);
            request.resolve(response);
        }
        if (Buffer.byteLength(this.carry) > this.maxFrame)
            this.fail(new DebugRpcTransportError("FRAME_TOO_LARGE", "RPC response exceeds frame limit"));
    }
}
exports.DebugRpcClient = DebugRpcClient;
function pretty(v) {
    if (typeof v === "string")
        return v;
    return JSON.stringify(v, null, 2);
}
function parseBytes(text) {
    return text
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .map((s) => (0, core_1.parseNum)(s) & 0xff);
}
async function runRemoteCommand(client, raw) {
    const line = raw.trim();
    if (!line)
        return true;
    const t = line.split(/\s+/);
    const cmd = t[0].toLowerCase();
    const send = async (method, params) => {
        const res = await client.request(method, params, method === "run" ? { timeoutMs: 0 } : {});
        if (res.error) {
            console.error(`${res.error.code}: ${res.error.message}`);
            return true;
        }
        console.log(pretty(res.result));
        if (method === "quit")
            return false;
        return true;
    };
    if (cmd === "quit" || cmd === "q" || cmd === "exit")
        return send("quit");
    if (cmd === "ping")
        return send("ping");
    if (cmd === "regs" || cmd === "r")
        return send("getRegisters");
    if (cmd === "break" || cmd === "b") {
        const sub = (t[1] ?? "list").toLowerCase();
        if (sub === "list")
            return send("listBreakpoints");
        if ((sub === "add" || sub === "del") && t[2]) {
            if (sub === "add") {
                return send("addBreakpoint", { kind: "exec", addr: (0, core_1.parseNum)(t[2]) & 0xffff, enabled: true });
            }
            return send("removeBreakpoint", { id: t[2] });
        }
        throw new Error(`Invalid break command: ${line}`);
    }
    if (cmd === "step" || cmd === "s") {
        return send("stepInstruction", { count: t[1] ? (0, core_1.parseNum)(t[1]) : 1 });
    }
    if (cmd === "run" || cmd === "c") {
        return send("run", { maxSteps: t[1] ? (0, core_1.parseNum)(t[1]) : 200000 });
    }
    if (cmd === "pause")
        return send("pause");
    if (cmd === "time")
        return send("getTimeState");
    if (cmd === "where") {
        if (!t[1])
            throw new Error(`Invalid where command: ${line}`);
        return send("resolveAddress", { addr: (0, core_1.parseNum)(t[1]) & 0xffff });
    }
    if (cmd === "loc") {
        if (!t[1] || !t[2])
            throw new Error(`Invalid loc command: ${line}`);
        const file = t[1];
        const lineNo = (0, core_1.parseNum)(t[2]);
        const column = t[3] ? (0, core_1.parseNum)(t[3]) : undefined;
        return send("resolveLocation", column != null ? { file, line: lineNo, column } : { file, line: lineNo });
    }
    if (cmd === "mem" || cmd === "d") {
        const addr = t[1] ? (0, core_1.parseNum)(t[1]) : 0;
        const len = t[2] ? (0, core_1.parseNum)(t[2]) : 64;
        return send("readMemory", { addr, len });
    }
    if (cmd === "write" || cmd === "wm") {
        if (!t[1] || !t[2])
            throw new Error(`Invalid write command: ${line}`);
        const addr = (0, core_1.parseNum)(t[1]);
        const data = parseBytes(t.slice(2).join(" "));
        return send("writeMemory", { addr, data });
    }
    if (cmd === "readport" || cmd === "inp") {
        if (!t[1])
            throw new Error(`Invalid readport command: ${line}`);
        return send("readPort", { port: (0, core_1.parseNum)(t[1]) & 0xffff });
    }
    if (cmd === "writeport" || cmd === "outp") {
        if (!t[1] || !t[2])
            throw new Error(`Invalid writeport command: ${line}`);
        return send("writePort", { port: (0, core_1.parseNum)(t[1]) & 0xffff, value: (0, core_1.parseNum)(t[2]) & 0xff });
    }
    throw new Error(`Unknown command: ${line}`);
}
async function runRemoteScript(client, script) {
    const commands = script
        .split(";")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
    for (const c of commands) {
        const keep = await runRemoteCommand(client, c);
        if (!keep)
            break;
    }
}
async function runRemoteRepl(client) {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
        prompt: "dbg-remote> ",
    });
    rl.prompt();
    let activeRun;
    for await (const line of rl) {
        try {
            if (/^\s*(run|c)(\s|$)/i.test(line)) {
                if (activeRun)
                    throw new Error("Target is already running");
                activeRun = runRemoteCommand(client, line).then(() => { }, error => {
                    console.error(error instanceof Error ? error.message : String(error));
                }).finally(() => { activeRun = undefined; rl.prompt(); });
                rl.prompt();
                continue;
            }
            const keep = await runRemoteCommand(client, line);
            if (!keep)
                break;
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            console.error(msg);
        }
        rl.prompt();
    }
    rl.close();
    // EOF must also release a pending run instead of leaving the REPL alive.
    if (activeRun) {
        client.close();
        await activeRun;
    }
}
