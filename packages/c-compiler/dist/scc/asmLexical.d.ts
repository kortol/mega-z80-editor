/** Shared lexical boundary for SCC text: quoted data and comments are opaque. */
export declare function splitSccComment(line: string): {
    code: string;
    comment: string;
};
export declare function mapSccCode(code: string, transform: (text: string) => string): string;
/** A relocatable label denotes this statement's current location. */
export declare function anchorSccLocation(code: string, allocate: () => string): {
    code: string;
    label?: string;
};
