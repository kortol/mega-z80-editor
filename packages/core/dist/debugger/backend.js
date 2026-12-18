"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.InternalDebugBackend = exports.DebugBackendError = void 0;
const node_crypto_1 = require("node:crypto");
class DebugBackendError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}
exports.DebugBackendError = DebugBackendError;
/** Cooperative execution boundary. The synchronous core/session API stays usable. */
class InternalDebugBackend {
    session;
    chunkSize;
    sessionId = (0, node_crypto_1.randomUUID)();
    state = "stopped";
    sequence = 0;
    disposing = false;
    last;
    active;
    constructor(session, chunkSize = 2048) {
        this.session = session;
        this.chunkSize = chunkSize;
        if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > 65536)
            throw new Error("Invalid debug chunk size");
        this.last = this.result({ kind: "pause", message: "Stopped at entry" }, []);
    }
    getInfo() {
        return { protocolVersion: 2, backend: "internal", sessionId: this.sessionId, state: this.state, stopSequence: this.sequence,
            capabilities: { pause: true, instructionStep: true, stepOver: true, stepOut: true, conditionalBreakpoints: false, watchpoints: false, memorySize: 65536, instructionBudget: true, callStack: true } };
    }
    assertStopped() {
        if (this.disposing || this.state !== "stopped")
            throw new DebugBackendError("INVALID_STATE", "Operation requires a stopped target");
    }
    budget(value) {
        if (!Number.isSafeInteger(value) || value < 1 || value > 1000000000)
            throw new DebugBackendError("INVALID_ARGUMENT", "Instruction budget must be an integer from 1 to 1000000000");
        return value;
    }
    result(stop, history) {
        return { stop, history, sessionId: this.sessionId, stopSequence: this.sequence, pc: this.session.getRegisters().pc };
    }
    stopped(stop, history) {
        this.state = stop.kind === "targetExit" ? "exited" : "stopped";
        this.sequence++;
        this.last = this.result(stop, history);
        return this.last;
    }
    run(maxSteps = 200000) {
        this.assertStopped();
        let remaining = this.budget(maxSteps), first = true;
        this.state = "running";
        const active = { cancelled: false, promise: undefined };
        this.active = active;
        active.promise = new Promise((resolve, reject) => {
            const finish = (stop, history) => {
                this.active = undefined;
                resolve(this.stopped(stop, history));
            };
            const advance = () => {
                try {
                    if (active.cancelled) {
                        finish({ kind: "pause", message: "Pause requested" }, []);
                        return;
                    }
                    const amount = Math.min(remaining, this.chunkSize);
                    // Only the first chunk may step past the breakpoint being resumed.
                    const result = this.session.run(amount, first);
                    first = false;
                    remaining -= amount;
                    if (result.stop.kind !== "step") {
                        finish(result.stop, result.history);
                        return;
                    }
                    if (remaining === 0) {
                        finish({ kind: "step", message: "Instruction budget exhausted" }, result.history);
                        return;
                    }
                    setImmediate(advance);
                }
                catch (error) {
                    this.active = undefined;
                    this.state = "stopped";
                    reject(error);
                }
            };
            setImmediate(advance);
        });
        return active.promise;
    }
    pause() {
        if (!this.active)
            return Promise.resolve(this.last);
        this.active.cancelled = true;
        return this.active.promise;
    }
    stepInstruction(count = 1) {
        this.assertStopped();
        this.budget(count);
        if (count > this.chunkSize)
            throw new DebugBackendError("INVALID_ARGUMENT", `Step count exceeds ${this.chunkSize}; use run for larger budgets`);
        const result = this.session.stepInstruction(count);
        return this.stopped(result.stop, result.history);
    }
    async dispose() { this.disposing = true; await this.pause(); this.state = "disconnected"; }
}
exports.InternalDebugBackend = InternalDebugBackend;
