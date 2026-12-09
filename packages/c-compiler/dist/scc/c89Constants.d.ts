import type { SourceExpr, SourceType } from './tsFrontendAst';
import { IntegerType, IntegerValue } from './integerModel';
export type C89Constant = IntegerValue | {
    type: 'float';
    bits: number;
};
export declare function convertC89Constant(value: C89Constant, type: IntegerType | 'float'): C89Constant;
/** Typed folding shares the integer kernel and exact binary32 oracle, never signed-reinterprets uint. */
export declare function evaluateC89Constant(expr: SourceExpr, sizeofValue: (expr: SourceExpr) => number | undefined, typeOf: (expr: SourceExpr) => SourceType | undefined): C89Constant | undefined;
