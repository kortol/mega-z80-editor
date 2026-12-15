import { assemble } from "@mz80/assembler";
import { Logger } from "@mz80/core";
import { ForeignAbiProfile } from './foreignAbi';
import { RunTool, ToolMode } from "./externalToolchain";
type AssembleFile = typeof assemble;
export type CompileSccSourceResult = {
    inputFile: string;
    preprocessedFile: string;
    sccAsmFile: string;
    asmFile: string;
    relFile: string;
    stageDir: string;
    foreignAbi?: {
        profile: ForeignAbiProfile;
        metadataFile: string;
    };
    foreignMetadataFile?: string;
};
export type CompilerAdapterCompileOptions = {
    startupEntry?: string;
    runtimeFeatures?: import("./runtimeFeatures").NumericFeature[];
    inputFile: string;
    tempDir: string;
    outputRelFile?: string;
    includeDirs?: string[];
    cppArgs?: string[];
    sccArgs?: string[];
    verbose?: boolean;
    sym?: boolean;
    smap?: boolean;
    defines?: Record<string, string>;
    bundledIncludeDirs?: string[];
};
export interface CompilerAdapter {
    compileToRel(logger: Logger, opts: CompilerAdapterCompileOptions): CompileSccSourceResult;
}
export type ExternalSccCompilerAdapterOptions = {
    dcppPath?: string;
    sccz80Path?: string;
    toolMode?: ToolMode;
    runTool?: RunTool;
    assembleFile?: AssembleFile;
    tracePipeline?: boolean;
    /** Explicit reference ABI import with private reference CPU helpers. */
    foreignAbi?: ForeignAbiProfile;
};
export declare class ExternalSccCompilerAdapter implements CompilerAdapter {
    private readonly dcppPath;
    private readonly sccz80Path;
    private readonly toolMode;
    private readonly runTool;
    private readonly assembleFile;
    private readonly tracePipeline;
    private readonly foreignAbi?;
    constructor(opts?: ExternalSccCompilerAdapterOptions);
    compileToRel(logger: Logger, opts: CompilerAdapterCompileOptions): CompileSccSourceResult;
}
export declare function compileSccSourceToRel(logger: Logger, opts: CompilerAdapterCompileOptions, adapter: CompilerAdapter): CompileSccSourceResult;
export {};
