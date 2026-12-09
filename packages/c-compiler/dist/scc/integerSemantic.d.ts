import type { BoundProgram } from './tsFrontendSemantic';
import { IntegerType } from './integerModel';
export declare const integerType: (type: any) => IntegerType;
export declare const isIntegerNullConstant: (node: any) => boolean;
export declare function convertIntegerExpr(expr: any, type: any): any;
export declare function integerValuePointer(value: any): any;
export declare function integerUpdate(pointer: any, right: any, op: string, mode: 'prefix' | 'postfix', type: any): any;
/** Applied bottom-up during binding, so parents observe canonical result types. */
export declare function normalizeIntegerNode(node: any): any;
export declare function normalizeIntegerProgram(program: BoundProgram): void;
