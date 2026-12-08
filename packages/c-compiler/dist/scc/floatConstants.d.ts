import type { SourceExpr } from "./tsFrontendAst";
type Constant = {
    kind: "float";
    bits: number;
} | {
    kind: "int";
    value: number;
};
export declare const constantFloatBits: (value: Constant) => number;
export declare const constantIntValue: (value: Constant) => number;
/** Static initializer evaluator. Runtime reads/calls never enter this path. */
export declare function evaluateFloatConstant(expr: SourceExpr): Constant | undefined;
export {};
