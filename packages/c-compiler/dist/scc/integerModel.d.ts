/** C1 integer semantics. Plain char is a distinct unsigned 8-bit type. */
export type IntegerType = "char" | "signed char" | "unsigned char" | "short" | "unsigned short" | "int" | "unsigned int";
export type IntegerValue = Readonly<{
    type: IntegerType;
    bits: number;
}>;
export type IntegerBinary = "+" | "-" | "*" | "/" | "%" | "&" | "|" | "^" | "<<" | ">>" | "==" | "!=" | "<" | "<=" | ">" | ">=";
export declare const INTEGER_TYPES: readonly IntegerType[];
export declare function integerProperties(type: IntegerType): Readonly<{
    width: 8 | 16;
    signed: boolean;
    rank: 0 | 1 | 2;
}>;
export declare function integerValue(type: IntegerType, value: number | bigint): IntegerValue;
export declare function integerNumber(value: IntegerValue): bigint;
export declare function convertInteger(value: IntegerValue, type: IntegerType): IntegerValue;
export declare function promoteInteger(type: IntegerType): "int" | "unsigned int";
export declare function commonIntegerType(left: IntegerType, right: IntegerType): "int" | "unsigned int";
export declare function integerUnary(op: "+" | "-" | "~" | "!", input: IntegerValue): IntegerValue;
export declare function integerBinary(op: IntegerBinary, left: IntegerValue, right: IntegerValue): IntegerValue;
/** Only the c89-16 literal contract; legacy parser behavior remains separate. */
export declare function parseIntegerLiteral(text: string): IntegerValue;
