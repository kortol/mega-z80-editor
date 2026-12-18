"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenMsxDebugAdapter = void 0;
const node_events_1 = require("node:events");
const node_crypto_1 = require("node:crypto");
const node_fs_1 = __importDefault(require("node:fs"));
const core_1 = require("@mz80/core");
const transport_1 = require("./transport");
const xml_1 = require("./xml");
const registers = ["a", "f", "b", "c", "d", "e", "h", "l", "ix", "iy", "sp", "pc", "i", "r"];
const wideRegisters = new Set(["ix", "iy", "sp", "pc"]);
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
function integer(value, min, max, label) {
    if (!Number.isSafeInteger(value) || value < min || value > max)
        throw new core_1.DebugBackendError("INVALID_ARGUMENT", `Invalid ${label}`);
    return value;
}
/** Owned C-BIOS RAM debug session. No shell, external attach, bank mapping or Tcl injection surface. */
class OpenMsxDebugAdapter extends node_events_1.EventEmitter {
    transport;
    operationTimeout;
    sessionId = (0, node_crypto_1.randomUUID)();
    state = "stopped";
    sequence = 0;
    pc = 0;
    last;
    active;
    modifying = false;
    disposing = false;
    disposePromise;
    nextBreakpoint = 1;
    breakpoints = new Map();
    version = "";
    suspendedUpdates = 0;
    constructor(transport, operationTimeout) {
        super();
        this.transport = transport;
        this.operationTimeout = operationTimeout;
        transport.on("update", (message) => {
            if (message.attributes.type === "status" && message.attributes.name === "cpu" && message.text === "suspended")
                this.suspendedUpdates++;
        });
        transport.on("log", message => this.emit("log", message));
        transport.on("cleanupFailure", error => this.emit("cleanupFailure", error));
        transport.on("closed", (error) => {
            this.state = "disconnected";
            const active = this.active;
            this.active = undefined;
            active?.reject(error);
            if (!this.disposing)
                this.emit("disconnected", error);
        });
    }
    static async launch(options) {
        if ((options.image === undefined) === (options.imagePath === undefined))
            throw new core_1.DebugBackendError("INVALID_ARGUMENT", "Specify exactly one image or imagePath");
        if ((options.machine ?? "C-BIOS_MSX1") !== "C-BIOS_MSX1" || (options.profile ?? "ram") !== "ram")
            throw new core_1.DebugBackendError("UNSUPPORTED", "Only the C-BIOS_MSX1 RAM profile is supported");
        const image = options.imagePath !== undefined ? node_fs_1.default.readFileSync(options.imagePath) : Buffer.from(options.image);
        const base = integer(options.loadAddress ?? 0xC100, 0xC000, 0xFFFF, "RAM load address");
        integer(image.length, 1, 0x10000 - base, "RAM image length");
        const entry = integer(options.entry ?? base, base, base + image.length - 1, "entry inside image");
        const stack = integer(options.stackTop ?? 0xE000, 0xC000, 0xFFFF, "stack top");
        if (stack >= base && stack < base + image.length)
            throw new core_1.DebugBackendError("INVALID_ARGUMENT", "Stack top overlaps the loaded image");
        const timeout = integer(options.operationTimeoutMs ?? 5000, 1, 60000, "operation timeout");
        const executable = options.executable ?? process.env.MZ80_OPENMSX ?? (process.platform === "win32" ? "C:/Program Files/openMSX/openmsx.exe" : "openmsx");
        const transport = await transport_1.OpenMsxTransport.launch({ executable, args: ["-machine", "C-BIOS_MSX1", "-control", "stdio"], commandTimeoutMs: options.commandTimeoutMs });
        const adapter = new OpenMsxDebugAdapter(transport, timeout);
        try {
            adapter.version = (await transport.command("openmsx_info version")).trim();
            if (!/^openMSX 21\./.test(adapter.version))
                throw new core_1.DebugBackendError("UNSUPPORTED_VERSION", `Tested protocol profile requires openMSX 21.x, got ${adapter.version}`);
            await transport.command("set save_settings_on_exit false");
            await transport.command("openmsx_update enable status");
            await transport.command("set throttle off");
            await transport.command("set power on");
            await transport.command("after time 2 {debug break}");
            await adapter.waitSuspended(Date.now() + timeout);
            await adapter.writeBlock(base, image);
            const actual = await adapter.readMemory(base, image.length);
            if (!Buffer.from(actual).equals(image))
                throw new core_1.DebugBackendError("LOAD_FAILED", "RAM image read-back mismatch");
            await adapter.setRegisters({ pc: entry, sp: stack });
            const actualRegisters = await adapter.getRegisters();
            if (actualRegisters.pc !== entry || actualRegisters.sp !== stack)
                throw new core_1.DebugBackendError("LOAD_FAILED", "PC/SP read-back mismatch");
            adapter.pc = entry;
            adapter.last = adapter.result({ kind: "pause", message: "Stopped at entry" });
            return adapter;
        }
        catch (error) {
            await adapter.dispose();
            throw error;
        }
    }
    getInfo() {
        return { protocolVersion: 2, backend: "openmsx", sessionId: this.sessionId, state: this.state, stopSequence: this.sequence,
            capabilities: { pause: true, instructionStep: true, stepOver: false, stepOut: false, conditionalBreakpoints: false, watchpoints: false, memorySize: 65536, instructionBudget: false, callStack: false } };
    }
    getDetails() {
        return { version: this.version, machine: "C-BIOS_MSX1", profile: "ram", transport: "XML stdio via Node helper", suspendedUpdates: this.suspendedUpdates, ...this.transport.getDetails() };
    }
    assertStopped() {
        if (this.disposing || this.modifying || this.state !== "stopped")
            throw new core_1.DebugBackendError("INVALID_STATE", "Operation requires a stopped target");
    }
    async mutate(operation) {
        this.assertStopped();
        this.modifying = true;
        try {
            return await operation();
        }
        finally {
            this.modifying = false;
        }
    }
    result(stop) { return { stop, history: [], sessionId: this.sessionId, stopSequence: this.sequence, pc: this.pc }; }
    async getRegisters() {
        const text = await this.transport.command("list " + registers.map(name => `[reg ${name.toUpperCase()}]`).join(" "));
        const values = text.trim().split(/\s+/).map(Number);
        if (values.length !== registers.length || values.some((value, index) => !Number.isInteger(value) || value < 0 || value > (wideRegisters.has(registers[index]) ? 65535 : 255))) {
            const error = new core_1.DebugBackendError("INVALID_RESPONSE", "Invalid openMSX register snapshot");
            this.transport.abort(error);
            throw error;
        }
        return Object.fromEntries(registers.map((name, index) => [name, values[index]]));
    }
    async setRegisters(values) {
        const entries = Object.entries(values);
        for (const [name, value] of entries) {
            if (!registers.includes(name))
                throw new core_1.DebugBackendError("INVALID_ARGUMENT", `Unknown register ${name}`);
            integer(value, 0, wideRegisters.has(name) ? 65535 : 255, "register value");
        }
        return this.mutate(async () => {
            for (const [name, value] of entries)
                await this.transport.command((0, xml_1.tclCommand)("reg", name.toUpperCase(), value));
        });
    }
    async readMemory(address, length) {
        integer(address, 0, 65535, "memory address");
        integer(length, 0, 65536 - address, "memory length");
        if (!length)
            return [];
        const text = (await this.transport.command(`binary encode hex [debug read_block memory ${address} ${length}]`)).trim();
        if (text.length !== length * 2 || !/^[\da-f]+$/i.test(text)) {
            const error = new core_1.DebugBackendError("INVALID_RESPONSE", "Invalid openMSX memory response");
            this.transport.abort(error);
            throw error;
        }
        return Array.from(Buffer.from(text, "hex"));
    }
    async writeBlock(address, data) {
        await this.transport.command(`debug write_block memory ${address} [binary format H* ${Buffer.from(data).toString("hex")}]`);
    }
    async writeMemory(address, data) {
        integer(address, 0xC000, 65535, "RAM address");
        integer(data.length, 0, 65536 - address, "RAM data length");
        const bytes = Array.from(data);
        for (const byte of bytes)
            integer(byte, 0, 255, "memory byte");
        return this.mutate(async () => { if (bytes.length)
            await this.writeBlock(address, Uint8Array.from(bytes)); });
    }
    async addBreakpoint(input) {
        if (input.kind !== "exec" || input.condition !== undefined)
            throw new core_1.DebugBackendError("UNSUPPORTED", "Only unconditional execution breakpoints are supported");
        integer(input.addr, 0, 65535, "breakpoint address");
        if (typeof input.enabled !== "boolean" || (input.id !== undefined && (typeof input.id !== "string" || !input.id)))
            throw new core_1.DebugBackendError("INVALID_ARGUMENT", "Invalid breakpoint");
        return this.mutate(async () => {
            let id = input.id;
            if (id === undefined) {
                do {
                    id = `bp-${this.nextBreakpoint++}`;
                } while (this.breakpoints.has(id));
            }
            await this.removeBreakpointImpl(id);
            const backendId = input.enabled ? (await this.transport.command((0, xml_1.tclCommand)("debug", "set_bp", input.addr))).trim() : undefined;
            if (input.enabled && !backendId)
                throw new core_1.DebugBackendError("INVALID_RESPONSE", "Missing openMSX breakpoint ID");
            const breakpoint = { id, kind: "exec", addr: input.addr, enabled: input.enabled };
            this.breakpoints.set(id, { ...breakpoint, backendId });
            return breakpoint;
        });
    }
    async removeBreakpointImpl(id) {
        const breakpoint = this.breakpoints.get(id);
        if (!breakpoint)
            return false;
        if (breakpoint.backendId)
            await this.transport.command((0, xml_1.tclCommand)("debug", "remove_bp", breakpoint.backendId));
        this.breakpoints.delete(id);
        return true;
    }
    async removeBreakpoint(id) { return this.mutate(() => this.removeBreakpointImpl(id)); }
    listBreakpoints() { return [...this.breakpoints.values()].map(({ backendId: _, ...breakpoint }) => breakpoint); }
    run(maxSteps) {
        if (maxSteps !== undefined)
            throw new core_1.DebugBackendError("UNSUPPORTED", "openMSX does not provide an exact instruction budget");
        return this.execute("run");
    }
    stepInstruction(count = 1) {
        if (count !== 1)
            throw new core_1.DebugBackendError("UNSUPPORTED", "openMSX supports one instruction per step request");
        return this.execute("step");
    }
    stepOver() { throw new core_1.DebugBackendError("UNSUPPORTED", "openMSX step over is not available in this profile"); }
    stepOut() { throw new core_1.DebugBackendError("UNSUPPORTED", "openMSX call history is not available in this profile"); }
    getCallStack() { throw new core_1.DebugBackendError("UNSUPPORTED", "openMSX call history is not available in this profile"); }
    execute(kind) {
        this.assertStopped();
        this.state = "running";
        const active = { kind, pauseRequested: false };
        active.promise = new Promise((resolve, reject) => { active.resolve = resolve; active.reject = reject; });
        this.active = active;
        void this.advance(active).catch(error => {
            if (this.active !== active)
                return;
            this.active = undefined;
            // A failed control operation leaves CPU state uncertain: invalidate the session.
            this.state = "disconnected";
            active.reject(error);
            this.transport.abort(error);
        });
        return active.promise;
    }
    async advance(active) {
        const before = await this.getRegisters();
        if (active.kind === "step")
            await this.transport.command("debug step");
        else {
            // Resume past a current-PC breakpoint once; intermediate stops are not published.
            if ([...this.breakpoints.values()].some(bp => bp.enabled && bp.addr === before.pc)) {
                await this.transport.command("debug step");
                await this.waitSuspended(Date.now() + this.operationTimeout);
            }
            if (!active.pauseRequested)
                await this.transport.command("debug cont");
        }
        const deadline = active.kind === "step" ? Date.now() + this.operationTimeout : undefined;
        await this.waitSuspended(deadline, active);
        if (this.active !== active)
            return;
        const registers = await this.getRegisters();
        this.pc = registers.pc;
        const breakpoint = [...this.breakpoints.values()].find(bp => bp.enabled && bp.addr === this.pc);
        const stop = active.kind === "step" ? { kind: "step", message: "Stepped 1 instruction" } : breakpoint ?
            { kind: "breakpoint", breakpointId: breakpoint.id, address: this.pc } : { kind: "pause", message: "CPU suspended" };
        this.active = undefined;
        this.state = "stopped";
        this.sequence++;
        this.last = this.result(stop);
        active.resolve(this.last);
        if (!this.disposing)
            this.emit("stopped", this.last);
    }
    async waitSuspended(deadline, active) {
        while (true) {
            const breaked = (await this.transport.command("debug breaked")).trim();
            if (breaked === "1")
                return;
            if (breaked !== "0")
                throw new core_1.DebugBackendError("INVALID_RESPONSE", "Invalid CPU break state");
            if ((deadline && Date.now() >= deadline) || (active?.pauseDeadline && Date.now() >= active.pauseDeadline))
                throw new core_1.DebugBackendError("TIMEOUT", "Timed out waiting for CPU suspension");
            await delay(10);
        }
    }
    pause() {
        if (this.state === "disconnected")
            return Promise.reject(new core_1.DebugBackendError("TRANSPORT_CLOSED", "openMSX is disconnected"));
        const active = this.active;
        if (!active)
            return Promise.resolve(this.last);
        if (!active.pauseRequested) {
            active.pauseRequested = true;
            active.pauseDeadline = Date.now() + this.operationTimeout;
            void this.transport.command("debug break").catch(error => this.transport.abort(error));
        }
        return active.promise;
    }
    dispose() {
        if (!this.disposePromise) {
            this.disposing = true;
            this.disposePromise = (async () => {
                if (this.active) {
                    try {
                        await this.pause();
                    }
                    catch { /* Transport already failed. */ }
                }
                await this.transport.shutdown();
                this.state = "disconnected";
            })();
        }
        return this.disposePromise;
    }
}
exports.OpenMsxDebugAdapter = OpenMsxDebugAdapter;
