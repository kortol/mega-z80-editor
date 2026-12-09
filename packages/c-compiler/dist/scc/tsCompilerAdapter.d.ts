import { Logger } from "@mz80/core";
import { CompilerAdapter, CompilerAdapterCompileOptions, CompileSccSourceResult } from "./compilerAdapter";
import { TsAbiProfile } from "./tsProgram";
import type { IntegerModel } from './tsFrontendAst';
export type TsSccCompilerAdapterOptions = {
    fixtureId?: string;
    abi?: TsAbiProfile;
    integerModel?: IntegerModel;
};
export declare class TsSccCompilerAdapter implements CompilerAdapter {
    private readonly fixtureId?;
    private readonly abi;
    private readonly integerModel;
    constructor(opts?: TsSccCompilerAdapterOptions);
    compileToRel(logger: Logger, opts: CompilerAdapterCompileOptions): CompileSccSourceResult;
    get abiProfile(): TsAbiProfile;
}
