import { RelModule } from "./linker/core/types";
import { LinkMemoryLayout } from "./linker/memoryLayout";
export declare function link(inputFiles: string[], outputFile: string, opts: {
    verbose?: boolean;
    map?: boolean;
    sym?: boolean;
    smap?: boolean;
    log?: boolean;
    com?: boolean;
    binFrom?: string | number;
    binTo?: string | number;
    orgText?: string | number;
    orgData?: string | number;
    orgBss?: string | number;
    orgCustom?: string | number;
    fullpath?: "off" | "rel" | "on" | boolean | string;
    requireSymbols?: string[];
    memory?: LinkMemoryLayout;
}): void;
export type ResolvedLinkInput = {
    file: string;
    member?: string;
    module: RelModule;
};
/** The same lazy archive selection used by link(), without writing artifacts. */
export declare function resolveLinkInputs(files: string[]): ResolvedLinkInput[];
