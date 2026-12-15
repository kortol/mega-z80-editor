import { ForeignInterfaceSpec } from './foreignAbi';
export type ForeignInterfaceInput = string | ForeignInterfaceSpec;
/** Manifest paths are relative to baseDir; object paths are relative to their manifest. */
export declare function loadForeignInterfaces(inputs?: readonly ForeignInterfaceInput[], baseDir?: string): ForeignInterfaceSpec[];
export declare function foreignObjectFiles(specs: readonly ForeignInterfaceSpec[]): string[];
/** Native MZ80AR1 plus optional compiler-owned, content-bound member metadata. */
export declare function createSccArchive(inputs: string[], output: string): void;
/** Validate exactly the same members selected by the native linker's lazy extraction. */
export declare function validateForeignLinkInputs(files: string[], specs: readonly ForeignInterfaceSpec[], options?: {
    memory?: unknown;
}): void;
