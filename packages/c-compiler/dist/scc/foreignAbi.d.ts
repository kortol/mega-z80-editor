export declare const FOREIGN_ABI_PROFILE: "z80scc-096-sp-v1";
export type ForeignAbiProfile = typeof FOREIGN_ABI_PROFILE;
export declare const FOREIGN_HELPERS: readonly ["gchar", "gint", "pchar", "pint", "bool", "sxt", "or", "and", "xor", "eq", "ne", "gt", "le", "ge", "lt", "uge", "ult", "ugt", "ule", "asr", "asl", "sub", "neg", "com", "lneg", "mul", "div", "case"];
export declare function requireForeignAbiProfile(profile: unknown): ForeignAbiProfile;
export type ForeignReferenceLock = {
    version: 1;
    profile: ForeignAbiProfile;
    package: string;
    banner: string[];
    compilerFlags: string[];
    preprocessorFlags: string[];
    optimizer: false;
    frame: 'sp';
    hashes: Record<string, string>;
    helperAssetSha256: string;
    sourceBuild: {
        compiler: string;
        flags: string[];
        lowercaseFiles: boolean;
    };
};
export declare function getForeignReferenceLock(): ForeignReferenceLock;
/** Strict reference command uses real, byte-identical tools/source, never a mock. */
export declare function verifyForeignReferenceToolchain(root: string): ForeignReferenceLock;
/** Validate the direct C input before dcpp can silently shorten identifiers. */
export declare function validateForeignSource(source: string): void;
export type PreparedForeignAsm = {
    source: string;
    helpers: string[];
    namespace: string;
    profile: ForeignAbiProfile;
};
/** CPU-only provider is embedded privately per object. No external CRT or OS code. */
export declare function prepareForeignSccAsm(source: string, profile: ForeignAbiProfile): PreparedForeignAsm;
export type ForeignValueType = string | {
    kind: 'callback';
    returns: ForeignValueType;
    params: ForeignValueType[];
};
export type ForeignFunctionInterface = {
    local: string;
    external: string;
    returns: ForeignValueType;
    params: ForeignValueType[];
};
export type ForeignDataInterface = {
    local: string;
    external: string;
    direction: 'import' | 'export';
    type: string;
    count: number;
    readonly: boolean;
};
export type ForeignInterfaceSpec = {
    version: 1;
    profile: ForeignAbiProfile;
    objects: Array<{
        file: string;
        sha256: string;
    }>;
    imports: ForeignFunctionInterface[];
    exports: ForeignFunctionInterface[];
    data: ForeignDataInterface[];
    effects: {
        callbacks: 'none' | 'declared' | 'unknown';
        callbackLifetime?: 'call';
    };
};
/** Structural schema gate; typed registration additionally checks C declarations and callback policy. */
export declare function validateForeignInterface(value: unknown): ForeignInterfaceSpec;
export declare function verifyNativeForeignObject(file: string, expectedHash: string): void;
export declare function readForeignInterface(file: string): ForeignInterfaceSpec;
