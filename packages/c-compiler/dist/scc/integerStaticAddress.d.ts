import type { SourceExpr, SourceType } from './tsFrontendAst';
export type StaticObjectAddress = {
    name: string;
    offset: number;
    type: SourceType;
};
type Field = (type: Extract<SourceType, {
    kind: 'aggregate';
}>, name: string) => {
    offset: number;
    type: SourceType;
} | null;
export declare function integerArrayElementType(type: Extract<SourceType, {
    kind: 'array';
}>): SourceType;
export declare function integerObjectPointerType(type: SourceType): any;
/** Resolve an address constant without reading a pointer object or evaluating a call. */
export declare function resolveIntegerStaticAddress(expr: SourceExpr, globals: ReadonlyMap<string, {
    type: SourceType;
}>, field: Field, aggregateSize: (type: Extract<SourceType, {
    kind: 'aggregate';
}>) => number, mode?: 'pointer' | 'object'): StaticObjectAddress | null;
export {};
