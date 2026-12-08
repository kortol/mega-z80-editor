import type { BoundExpr, BoundProgram } from "./tsFrontendSemantic";
export declare function isFloatType(type: unknown): boolean;
/** Resolve scalar floating conversions explicitly before storage-oriented lowering. */
export declare function validateFloatTransport(program: BoundProgram): void;
export declare function normalizeFloatExpression(expr: BoundExpr): void;
