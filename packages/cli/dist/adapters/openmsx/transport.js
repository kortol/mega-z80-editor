"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenMsxTransport = void 0;
const node_events_1 = require("node:events");
const node_child_process_1 = require("node:child_process");
const node_path_1 = __importDefault(require("node:path"));
const core_1 = require("@mz80/core");
const xml_1 = require("./xml");
/** One FIFO command in flight. Updates/logs never consume the reply slot. */
class OpenMsxTransport extends node_events_1.EventEmitter {
    child;
    queue = [];
    active;
    fatal;
    expectedExit = false;
    shutdownPromise;
    closed;
    didClose = false;
    stderr = "";
    targetPid;
    targetExited = false;
    exitCode = null;
    timeout;
    maxFrame;
    readyResolve;
    readyReject;
    ready;
    constructor(options) {
        super();
        this.timeout = options.commandTimeoutMs ?? 5000;
        this.maxFrame = options.maxFrameBytes ?? 1024 * 1024;
        if (!Number.isSafeInteger(this.timeout) || this.timeout < 1 || this.timeout > 60000 || !Number.isSafeInteger(this.maxFrame) || this.maxFrame < 64)
            throw new core_1.DebugBackendError("INVALID_ARGUMENT", "Invalid openMSX transport limits");
        this.ready = new Promise((resolve, reject) => { this.readyResolve = resolve; this.readyReject = reject; });
        // No shell. A detached Windows child has no parent console.
        this.child = (0, node_child_process_1.spawn)(process.execPath, [node_path_1.default.join(__dirname, "helper.js")], {
            detached: process.platform === "win32", windowsHide: true, stdio: ["pipe", "pipe", "pipe", "ipc"],
            env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        });
        const parser = new xml_1.OpenMsxXmlReader(message => this.receive(message), this.maxFrame);
        const startupTimer = setTimeout(() => this.abort(new core_1.DebugBackendError("TIMEOUT", "openMSX helper startup timed out")), this.timeout);
        this.child.on("message", (message) => {
            if (message?.type === "ready") {
                this.targetPid = message.pid;
                clearTimeout(startupTimer);
                this.readyResolve();
            }
            else if (message?.type === "failure")
                this.abort(new core_1.DebugBackendError("LAUNCH_FAILED", String(message.message)));
            else if (message?.type === "exit") {
                this.targetExited = true;
                this.exitCode = message.code;
            }
        });
        this.child.on("error", error => this.abort(new core_1.DebugBackendError("LAUNCH_FAILED", error.message)));
        this.child.stdin.on("error", error => this.abort(new core_1.DebugBackendError("TRANSPORT_CLOSED", error.message)));
        this.child.stdout.on("data", (chunk) => {
            try {
                parser.push(chunk);
            }
            catch (error) {
                this.abort(new core_1.DebugBackendError("INVALID_XML", error.message));
            }
        });
        this.child.stderr.on("data", chunk => { this.stderr = (this.stderr + chunk.toString()).slice(-8192); });
        this.closed = new Promise(resolve => this.child.once("close", code => {
            clearTimeout(startupTimer);
            this.didClose = true;
            this.exitCode ??= code;
            // An abruptly killed helper cannot run its disconnect/child cleanup handler.
            if (!this.targetExited && this.targetPid) {
                try {
                    process.kill(this.targetPid);
                }
                catch { /* The owned emulator may already be gone. */ }
            }
            if (!this.expectedExit && !this.fatal) {
                let detail = "";
                try {
                    parser.end();
                }
                catch (error) {
                    detail = error.message + "; ";
                }
                this.fail(new core_1.DebugBackendError("TRANSPORT_CLOSED", `${detail}openMSX closed (${code}): ${this.stderr}`));
            }
            this.rejectPending(this.fatal ?? new core_1.DebugBackendError("TRANSPORT_CLOSED", "openMSX closed"));
            resolve();
        }));
        this.child.send({ type: "launch", executable: options.executable, args: options.args, visible: options.visible === true });
        this.child.stdin.write("<openmsx-control>\n");
    }
    static async launch(options) {
        const transport = new OpenMsxTransport(options);
        try {
            await transport.ready;
            return transport;
        }
        catch (error) {
            await transport.shutdown();
            throw error;
        }
    }
    getDetails() { return { processId: this.targetPid, helperProcessId: this.child.pid, exitCode: this.exitCode, stderr: this.stderr }; }
    command(source) {
        if (this.fatal || this.didClose || this.expectedExit)
            return Promise.reject(this.fatal ?? new core_1.DebugBackendError("TRANSPORT_CLOSED", "openMSX is closing"));
        let encoded;
        try {
            encoded = (0, xml_1.escapeXml)(source);
        }
        catch (error) {
            return Promise.reject(new core_1.DebugBackendError("INVALID_ARGUMENT", error.message));
        }
        if (Buffer.byteLength(encoded) > this.maxFrame || this.queue.length >= 128)
            return Promise.reject(new core_1.DebugBackendError("INVALID_ARGUMENT", "openMSX command/queue limit exceeded"));
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => this.abort(new core_1.DebugBackendError("TIMEOUT", "openMSX command timed out")), this.timeout);
            this.queue.push({ source: encoded, resolve, reject, timer });
            this.dispatch();
        });
    }
    dispatch() {
        if (this.active || this.fatal || this.didClose)
            return;
        this.active = this.queue.shift();
        if (this.active)
            this.child.stdin.write(`<command>${this.active.source}</command>\n`);
    }
    receive(message) {
        if (this.fatal)
            return;
        if (message.tag !== "reply") {
            this.emit(message.tag, message);
            return;
        }
        const request = this.active;
        if (!request || !["ok", "nok"].includes(message.attributes.result))
            throw new Error("Unmatched/invalid openMSX reply");
        this.active = undefined;
        clearTimeout(request.timer);
        if (message.attributes.result === "ok")
            request.resolve(message.text);
        else
            request.reject(new core_1.DebugBackendError("COMMAND_FAILED", message.text));
        this.dispatch();
    }
    rejectPending(error) {
        const pending = [...(this.active ? [this.active] : []), ...this.queue];
        this.active = undefined;
        this.queue.length = 0;
        for (const request of pending) {
            clearTimeout(request.timer);
            request.reject(error);
        }
        this.readyReject(error);
    }
    fail(error) {
        if (this.fatal)
            return;
        this.fatal = error;
        this.rejectPending(error);
        this.emit("closed", error);
    }
    abort(error) {
        this.fail(error);
        if (this.child.connected)
            this.child.send({ type: "abort" }, () => { });
        this.child.stdin?.end();
        void this.shutdown().catch(error => this.emit("cleanupFailure", error));
    }
    shutdown() {
        if (!this.shutdownPromise)
            this.shutdownPromise = this.closeOwnedProcesses();
        return this.shutdownPromise;
    }
    async closeOwnedProcesses() {
        if (!this.fatal && !this.didClose) {
            const exit = this.command("exit");
            this.expectedExit = true;
            try {
                await exit;
            }
            catch { /* Fatal/early exit still releases every request. */ }
        }
        this.child.stdin?.end();
        await this.waitClosed(1800);
        if (!this.didClose) {
            if (this.child.connected)
                this.child.send({ type: "abort" }, () => { });
            await this.waitClosed(1000);
        }
        if (!this.didClose) {
            // Only this owned helper PID/tree is targeted, never a process name.
            if (process.platform === "win32" && this.child.pid)
                await new Promise(resolve => (0, node_child_process_1.execFile)("taskkill", ["/PID", String(this.child.pid), "/T", "/F"], { windowsHide: true }, () => resolve()));
            else
                this.child.kill("SIGKILL");
            await this.waitClosed(1000);
            if (!this.didClose)
                throw new core_1.DebugBackendError("TIMEOUT", "openMSX helper cleanup timed out");
        }
    }
    async waitClosed(timeout) {
        let timer;
        try {
            await Promise.race([this.closed, new Promise(resolve => { timer = setTimeout(resolve, timeout); })]);
        }
        finally {
            clearTimeout(timer);
        }
    }
}
exports.OpenMsxTransport = OpenMsxTransport;
