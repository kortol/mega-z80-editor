import { ForeignInterfaceSpec } from './foreignAbi';
import { BoundProgram } from './tsFrontendSemantic';
import { ProgramSpec, TsAbiProfile } from './tsProgram';
export type ForeignUnitBinding = {
    kind: 'import' | 'export' | 'data';
    local: string;
    external: string;
    contract: string;
    definition: boolean;
    entry?: string;
};
export type ForeignUnitMetadata = {
    version: 1;
    kind: 'ts-foreign';
    profile: string;
    abi: TsAbiProfile;
    integerModel: 'legacy16' | 'c89-16';
    objectSha256: string;
    bindings: ForeignUnitBinding[];
};
export declare function foreignContract(value: unknown): string;
/** Per-translation-unit typed registration. No CLI or manifest-path resolution here. */
export declare function prepareForeignBridges(program: BoundProgram, interfaces: ForeignInterfaceSpec[], abi: TsAbiProfile, context?: {
    program?: boolean;
    unitId?: string;
}): {
    outbound: string[];
    finish: (spec: ProgramSpec) => ForeignUnitBinding[];
};
