import type { SourceExpr } from './tsFrontendAst';
import { IntegerType, IntegerValue } from './integerModel';
/** Pure C1 folding; short-circuit and ?: never evaluate an unselected arm. */
export declare function evaluateIntegerConstant(expr: SourceExpr, sizeofValue?: (expr: SourceExpr) => number | undefined, typeOf?: (expr: SourceExpr) => IntegerType | undefined): IntegerValue | undefined;
