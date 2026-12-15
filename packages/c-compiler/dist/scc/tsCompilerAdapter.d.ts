import { Logger } from "@mz80/core";
import { CompilerAdapter, CompilerAdapterCompileOptions, CompileSccSourceResult } from "./compilerAdapter";
import { TsAbiProfile } from "./tsProgram";
import type { IntegerModel } from './tsFrontendAst';
import { ForeignInterfaceSpec } from './foreignAbi';
export type TsSccCompilerAdapterOptions = {
    fixtureId?: string;
    abi?: TsAbiProfile;
    integerModel?: IntegerModel;
    foreignInterfaces?: ForeignInterfaceSpec[];
    /** Program scope permits absent declarations and emits TU-owned import entries. */
    foreignMode?: 'unit' | 'program';
};
export declare class TsSccCompilerAdapter implements CompilerAdapter {
    private readonly fixtureId?;
    private readonly abi;
    private readonly integerModel;
    private readonly foreignInterfaces;
    private readonly foreignMode;
    constructor(opts?: TsSccCompilerAdapterOptions);
    compileToRel(logger: Logger, opts: CompilerAdapterCompileOptions): CompileSccSourceResult;
    get abiProfile(): TsAbiProfile;
    get configuredForeignInterfaces(): readonly ForeignInterfaceSpec[];
    withForeignInterfaces(foreignInterfaces: ForeignInterfaceSpec[], foreignMode?: 'unit' | 'program'): TsSccCompilerAdapter;
}
