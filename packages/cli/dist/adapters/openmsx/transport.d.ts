import { EventEmitter } from "node:events";
export type OpenMsxTransportOptions = {
    executable: string;
    args: string[];
    commandTimeoutMs?: number;
    maxFrameBytes?: number;
    visible?: boolean;
};
/** One FIFO command in flight. Updates/logs never consume the reply slot. */
export declare class OpenMsxTransport extends EventEmitter {
    private readonly child;
    private readonly queue;
    private active?;
    private fatal?;
    private expectedExit;
    private shutdownPromise?;
    private readonly closed;
    private didClose;
    private stderr;
    private targetPid?;
    private targetExited;
    private exitCode;
    private readonly timeout;
    private readonly maxFrame;
    private readyResolve;
    private readyReject;
    private readonly ready;
    private constructor();
    static launch(options: OpenMsxTransportOptions): Promise<OpenMsxTransport>;
    getDetails(): {
        processId: number | undefined;
        helperProcessId: number | undefined;
        exitCode: number | null;
        stderr: string;
    };
    command(source: string): Promise<string>;
    private dispatch;
    private receive;
    private rejectPending;
    private fail;
    abort(error: Error): void;
    shutdown(): Promise<void>;
    private closeOwnedProcesses;
    private waitClosed;
}
