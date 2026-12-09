/** Compile-time binary32 encoding. Decimal input is rounded once, using integers. */
export declare function encodeFloat32Literal(text: string): number;
export declare function float32Bytes(bits: number): number[];
/** Exact binary rational rounding for folding; never uses host floating arithmetic. */
export declare function roundFloat32Ratio(value: bigint, denominator?: bigint, scale?: number, negativeZero?: boolean): number;
export declare function float32Binary(op: "+" | "-" | "*" | "/", left: number, right: number): number;
export declare function float32FromInt(value: number): number;
export declare function float32FromUint(value: number): number;
export declare function float32ToUint(bits: number): number;
export declare function float32ToInt(bits: number): number;
export declare function float32Truth(bits: number): number;
export declare function float32Compare(op: string, left: number, right: number): number;
