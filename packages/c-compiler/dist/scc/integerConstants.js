"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.evaluateIntegerConstant = evaluateIntegerConstant;
const integerModel_1 = require("./integerModel");
function resultType(expr, typeOf) {
    if (expr.kind === 'const')
        return expr.integerType ?? 'int';
    if (expr.kind === 'cast' && expr.type.kind === 'scalar')
        return expr.type.integerType ?? expr.type.name;
    if (expr.kind === 'binary') {
        if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(expr.op))
            return 'int';
        const left = resultType(expr.left, typeOf), right = resultType(expr.right, typeOf);
        if (!left || !right)
            return;
        return expr.op === '<<' || expr.op === '>>' ? (0, integerModel_1.promoteInteger)(left) : (0, integerModel_1.commonIntegerType)(left, right);
    }
    if (expr.kind === 'conditional') {
        const left = resultType(expr.thenExpr, typeOf), right = resultType(expr.elseExpr, typeOf);
        return left && right ? (0, integerModel_1.commonIntegerType)(left, right) : undefined;
    }
    if (expr.kind === 'sizeofExpr' || expr.kind === 'sizeofType')
        return 'unsigned int';
    return typeOf?.(expr);
}
/** Pure C1 folding; short-circuit and ?: never evaluate an unselected arm. */
function evaluateIntegerConstant(expr, sizeofValue, typeOf) {
    const evaluate = (value) => evaluateIntegerConstant(value, sizeofValue, typeOf);
    if (expr.kind === 'const')
        return (0, integerModel_1.integerValue)(expr.integerType ?? 'int', expr.value);
    if (expr.kind === 'cast' && expr.type.kind === 'scalar' && expr.type.name !== 'float') {
        const value = evaluate(expr.expr);
        return value ? (0, integerModel_1.convertInteger)(value, expr.type.integerType ?? expr.type.name) : undefined;
    }
    if (expr.kind === 'sizeofType' || expr.kind === 'sizeofExpr') {
        const value = sizeofValue?.(expr);
        return value === undefined ? undefined : (0, integerModel_1.integerValue)('unsigned int', value);
    }
    if (expr.kind === 'conditional') {
        const condition = evaluate(expr.condition);
        if (!condition)
            return;
        const chosen = evaluate((0, integerModel_1.integerNumber)(condition) !== 0n ? expr.thenExpr : expr.elseExpr);
        const type = resultType(expr, typeOf);
        if (!type)
            throw new Error('C1 static conditional requires compatible arithmetic branches');
        return chosen ? (0, integerModel_1.convertInteger)(chosen, type) : undefined;
    }
    if (expr.kind !== 'binary')
        return;
    if (expr.isUnaryNegation || expr.isUnaryPlus) {
        const value = evaluate(expr.right);
        return value ? (0, integerModel_1.integerUnary)(expr.isUnaryNegation ? '-' : '+', value) : undefined;
    }
    const left = evaluate(expr.left);
    if (!left)
        return;
    if (expr.op === '&&' && (0, integerModel_1.integerNumber)(left) === 0n)
        return (0, integerModel_1.integerValue)('int', 0);
    if (expr.op === '||' && (0, integerModel_1.integerNumber)(left) !== 0n)
        return (0, integerModel_1.integerValue)('int', 1);
    const right = evaluate(expr.right);
    if (!right)
        return;
    if (expr.op === '&&' || expr.op === '||')
        return (0, integerModel_1.integerValue)('int', Number((0, integerModel_1.integerNumber)(right) !== 0n));
    return (0, integerModel_1.integerBinary)(expr.op, left, right);
}
