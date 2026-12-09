import type { SourceProgram } from './tsFrontendAst';
/** Validate static pointer types with the same address rules as relocation lowering. */
export declare function validateIntegerInitializers(program: SourceProgram, sizeofExpression?: (expr: import('./tsFrontendAst').SourceExpr) => number): void;
