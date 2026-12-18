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
        pause: boolean;
        instructionStep: boolean;
        stepOver: boolean;
        stepOut: boolean;
        conditionalBreakpoints: boolean;
        watchpoints: boolean;
        memorySize: number;
        instructionBudget: boolean;
        callStack: boolean;
    };
};
export declare class DebugBackendError extends Error {
    readonly code: string;
    constructor(code: string, message: string);
}
export interface DebugBackend {
    getInfo(): DebugBackendInfo;
    run(maxSteps?: number): Promise<DebugExecutionResult>;
    pause(): Promise<DebugExecutionResult>;
    stepInstruction(count?: number): DebugExecutionResult | Promise<DebugExecutionResult>;
    dispose(): Promise<void>;
}
/** Cooperative execution boundary. The synchronous core/session API stays usable. */
export declare class InternalDebugBackend implements DebugBackend {
    readonly session: Z80DebugSession;
    private readonly chunkSize;
    readonly sessionId: `${string}-${string}-${string}-${string}-${string}`;
    private state;
    private sequence;
    private disposing;
    private last;
    private active?;
    constructor(session: Z80DebugSession, chunkSize?: number);
    getInfo(): DebugBackendInfo;
    assertStopped(): void;
    private budget;
    private result;
    private stopped;
    run(maxSteps?: number): Promise<DebugExecutionResult>;
    pause(): Promise<DebugExecutionResult>;
    stepInstruction(count?: number): DebugExecutionResult;
    dispose(): Promise<void>;
}
