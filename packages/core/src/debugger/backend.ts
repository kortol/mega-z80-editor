import { randomUUID } from "node:crypto";
import { Z80DebugSession, StopReason } from "./debugSession";

export type DebugBackendState = "stopped" | "running" | "exited" | "disconnected";
export type DebugExecutionResult = {
  stop: StopReason;
  history: string[];
  sessionId: string;
  stopSequence: number;
  pc: number;
};
export type DebugBackendInfo = {
  protocolVersion: 2;
  backend: "internal" | "openmsx";
  sessionId: string;
  state: DebugBackendState;
  stopSequence: number;
  capabilities: {
    pause: boolean; instructionStep: boolean; stepOver: boolean; stepOut: boolean;
    conditionalBreakpoints: boolean; watchpoints: boolean; memorySize: number;
    instructionBudget: boolean; callStack: boolean;
  };
};
export class DebugBackendError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}
export interface DebugBackend {
  getInfo(): DebugBackendInfo;
  run(maxSteps?: number): Promise<DebugExecutionResult>;
  pause(): Promise<DebugExecutionResult>;
  stepInstruction(count?: number): DebugExecutionResult | Promise<DebugExecutionResult>;
  dispose(): Promise<void>;
}

/** Cooperative execution boundary. The synchronous core/session API stays usable. */
export class InternalDebugBackend implements DebugBackend {
  readonly sessionId = randomUUID();
  private state: DebugBackendState = "stopped";
  private sequence = 0;
  private disposing = false;
  private last: DebugExecutionResult;
  private active?: { cancelled: boolean; promise: Promise<DebugExecutionResult> };

  constructor(readonly session: Z80DebugSession, private readonly chunkSize = 2048) {
    if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > 65536) throw new Error("Invalid debug chunk size");
    this.last = this.result({ kind: "pause", message: "Stopped at entry" }, []);
  }
  getInfo(): DebugBackendInfo {
    return { protocolVersion: 2, backend: "internal", sessionId: this.sessionId, state: this.state, stopSequence: this.sequence,
      capabilities: { pause: true, instructionStep: true, stepOver: true, stepOut: true, conditionalBreakpoints: false, watchpoints: false, memorySize: 65536, instructionBudget: true, callStack: true } };
  }
  assertStopped(): void {
    if (this.disposing || this.state !== "stopped") throw new DebugBackendError("INVALID_STATE", "Operation requires a stopped target");
  }
  private budget(value: number): number {
    if (!Number.isSafeInteger(value) || value < 1 || value > 1000000000) throw new DebugBackendError("INVALID_ARGUMENT", "Instruction budget must be an integer from 1 to 1000000000");
    return value;
  }
  private result(stop: StopReason, history: string[]): DebugExecutionResult {
    return { stop, history, sessionId: this.sessionId, stopSequence: this.sequence, pc: this.session.getRegisters().pc };
  }
  private stopped(stop: StopReason, history: string[]): DebugExecutionResult {
    this.state = stop.kind === "targetExit" ? "exited" : "stopped";
    this.sequence++;
    this.last = this.result(stop, history);
    return this.last;
  }
  run(maxSteps = 200000): Promise<DebugExecutionResult> {
    this.assertStopped();
    let remaining = this.budget(maxSteps), first = true;
    this.state = "running";
    const active = { cancelled: false, promise: undefined as unknown as Promise<DebugExecutionResult> };
    this.active = active;
    active.promise = new Promise((resolve, reject) => {
      const finish = (stop: StopReason, history: string[]) => {
        this.active = undefined;
        resolve(this.stopped(stop, history));
      };
      const advance = () => {
        try {
          if (active.cancelled) { finish({ kind: "pause", message: "Pause requested" }, []); return; }
          const amount = Math.min(remaining, this.chunkSize);
          // Only the first chunk may step past the breakpoint being resumed.
          const result = this.session.run(amount, first);
          first = false; remaining -= amount;
          if (result.stop.kind !== "step") { finish(result.stop, result.history); return; }
          if (remaining === 0) { finish({ kind: "step", message: "Instruction budget exhausted" }, result.history); return; }
          setImmediate(advance);
        } catch (error) { this.active = undefined; this.state = "stopped"; reject(error); }
      };
      setImmediate(advance);
    });
    return active.promise;
  }
  pause(): Promise<DebugExecutionResult> {
    if (!this.active) return Promise.resolve(this.last);
    this.active.cancelled = true;
    return this.active.promise;
  }
  stepInstruction(count = 1): DebugExecutionResult {
    this.assertStopped();
    this.budget(count);
    if (count > this.chunkSize) throw new DebugBackendError("INVALID_ARGUMENT", `Step count exceeds ${this.chunkSize}; use run for larger budgets`);
    const result = this.session.stepInstruction(count);
    return this.stopped(result.stop, result.history);
  }
  async dispose(): Promise<void> { this.disposing = true; await this.pause(); this.state = "disconnected"; }
}
