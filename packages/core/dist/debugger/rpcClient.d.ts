type RpcResponse = {
    id?: number;
    result?: unknown;
    error?: {
        code: string;
        message: string;
    };
};
export type DebugRpcClientOptions = {
    requestTimeoutMs?: number;
    connectTimeoutMs?: number;
    maxFrameBytes?: number;
    onDisconnect?: (error: Error) => void;
};
export declare class DebugRpcTransportError extends Error {
    readonly code: string;
    constructor(code: string, message: string);
}
export declare class DebugRpcClient {
    private socket;
    private connected;
    private connecting?;
    private carry;
    private decoder;
    private nextId;
    private readonly pending;
    private readonly requestTimeout;
    private readonly connectTimeout;
    private readonly maxFrame;
    private readonly onDisconnect?;
    constructor(options?: DebugRpcClientOptions);
    connect(addr: string): Promise<void>;
    private fail;
    close(): void;
    request(method: string, params?: unknown, options?: {
        timeoutMs?: number;
    }): Promise<RpcResponse>;
    private onData;
}
export declare function runRemoteCommand(client: DebugRpcClient, raw: string): Promise<boolean>;
export declare function runRemoteScript(client: DebugRpcClient, script: string): Promise<void>;
export declare function runRemoteRepl(client: DebugRpcClient): Promise<void>;
export {};
