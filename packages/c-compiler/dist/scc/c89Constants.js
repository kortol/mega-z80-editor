"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.convertC89Constant = convertC89Constant;
exports.evaluateC89Constant = evaluateC89Constant;
const integerModel_1 = require("./integerModel");
const float32_1 = require("./float32");
function convertC89Constant(value, type) {
    if (type === 'float')
        return value.type === 'float' ? value : { type: 'float', bits: !(0, integerModel_1.integerProperties)(value.type).signed && (0, integerModel_1.integerProperties)(value.type).width === 16 ? (0, float32_1.float32FromUint)(value.bits) : (0, float32_1.float32FromInt)(Number((0, integerModel_1.integerNumber)(value))) };
    if (value.type === 'float')
        return (0, integerModel_1.integerValue)(type, (0, integerModel_1.integerProperties)(type).signed ? (0, float32_1.float32ToInt)(value.bits) : (0, float32_1.float32ToUint)(value.bits));
    return (0, integerModel_1.convertInteger)(value, type);
}
/** Typed folding shares the integer kernel and exact binary32 oracle, never signed-reinterprets uint. */
function evaluateC89Constant(expr, sizeofValue, typeOf) {
    const evaluate = (value) => evaluateC89Constant(value, sizeofValue, typeOf);
    const truth = (value) => value.type === 'float' ? (0, float32_1.float32Truth)(value.bits) !== 0 : (0, integerModel_1.integerNumber)(value) !== 0n;
    const type = (value) => {
        if (value.kind === 'const')
            return value.integerType ?? 'int';
        if (value.kind === 'floatConst')
            return 'float';
        if (value.kind === 'cast' && value.type.kind === 'scalar')
            return value.type.integerType ?? value.type.name;
        if (value.kind === 'sizeofExpr' || value.kind === 'sizeofType')
            return 'unsigned int';
        if (value.kind === 'binary') {
            if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(value.op))
                return 'int';
            const a = type(value.left), b = type(value.right);
            if (!a || !b)
                return;
            if (a === 'float' || b === 'float')
                return 'float';
            return value.op === '<<' || value.op === '>>' ? (0, integerModel_1.promoteInteger)(a) : (0, integerModel_1.commonIntegerType)(a, b);
        }
        if (value.kind === 'conditional') {
            const a = type(value.thenExpr), b = type(value.elseExpr);
            if (!a || !b)
                return;
            return a === 'float' || b === 'float' ? 'float' : (0, integerModel_1.commonIntegerType)(a, b);
        }
        const found = typeOf(value);
        return found?.kind === 'scalar' ? found.integerType ?? found.name : undefined;
    };
    if (expr.kind === 'const')
        return (0, integerModel_1.integerValue)(expr.integerType ?? 'int', expr.value);
    if (expr.kind === 'floatConst')
        return { type: 'float', bits: expr.bits };
    if (expr.kind === 'sizeofExpr' || expr.kind === 'sizeofType') {
        const size = sizeofValue(expr);
        return size === undefined ? undefined : (0, integerModel_1.integerValue)('unsigned int', size);
    }
    if (expr.kind === 'cast' && expr.type.kind === 'scalar') {
        const value = evaluate(expr.expr);
        return value ? convertC89Constant(value, expr.type.integerType ?? expr.type.name) : undefined;
    }
    if (expr.kind === 'conditional') {
        const condition = evaluate(expr.condition);
        if (!condition)
            return;
        const resultType = type(expr);
        if (!resultType)
            throw new Error('C1 static conditional requires compatible arithmetic branches');
        const chosen = evaluate(truth(condition) ? expr.thenExpr : expr.elseExpr);
        return chosen ? convertC89Constant(chosen, resultType) : undefined;
    }
    if (expr.kind !== 'binary')
        return;
    if (expr.isUnaryNegation || expr.isUnaryPlus) {
        const value = evaluate(expr.right);
        if (!value)
            return;
        return value.type === 'float' ? { type: 'float', bits: expr.isUnaryNegation ? (value.bits ^ 0x80000000) >>> 0 : value.bits } : (0, integerModel_1.integerUnary)(expr.isUnaryNegation ? '-' : '+', value);
    }
    const left = evaluate(expr.left);
    if (!left)
        return;
    if (expr.op === '&&' && !truth(left))
        return (0, integerModel_1.integerValue)('int', 0);
    if (expr.op === '||' && truth(left))
        return (0, integerModel_1.integerValue)('int', 1);
    const right = evaluate(expr.right);
    if (!right)
        return;
    if (expr.op === '&&' || expr.op === '||')
        return (0, integerModel_1.integerValue)('int', Number(truth(right)));
    if (left.type === 'float' || right.type === 'float') {
        const a = convertC89Constant(left, 'float').bits, b = convertC89Constant(right, 'float').bits;
        if (['==', '!=', '<', '<=', '>', '>='].includes(expr.op))
            return (0, integerModel_1.integerValue)('int', (0, float32_1.float32Compare)(expr.op, a, b));
        if (!['+', '-', '*', '/'].includes(expr.op))
            throw new Error('C1 constant float requires arithmetic operators');
        return { type: 'float', bits: (0, float32_1.float32Binary)(expr.op, a, b) };
    }
    return (0, integerModel_1.integerBinary)(expr.op, left, right);
}
