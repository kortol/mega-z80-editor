"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.constantIntValue = exports.constantFloatBits = void 0;
exports.evaluateFloatConstant = evaluateFloatConstant;
const float32_1 = require("./float32");
const word = (value) => (value << 16) >> 16;
const constantFloatBits = (value) => value.kind === "float" ? value.bits : (0, float32_1.float32FromInt)(value.value);
exports.constantFloatBits = constantFloatBits;
const constantIntValue = (value) => value.kind === "float" ? (0, float32_1.float32ToInt)(value.bits) : word(value.value);
exports.constantIntValue = constantIntValue;
const truth = (value) => value.kind === "float" ? (0, float32_1.float32Truth)(value.bits) : Number(word(value.value) !== 0);
/** Static initializer evaluator. Runtime reads/calls never enter this path. */
function evaluateFloatConstant(expr) {
    if (expr.kind === "floatConst")
        return { kind: "float", bits: expr.bits };
    if (expr.kind === "const")
        return { kind: "int", value: word(expr.value) };
    if (expr.kind === "cast" && expr.type.kind === "scalar") {
        const value = evaluateFloatConstant(expr.expr);
        if (!value)
            return undefined;
        return expr.type.name === "float" ? { kind: "float", bits: (0, exports.constantFloatBits)(value) } : { kind: "int", value: expr.type.name === "char" ? (0, exports.constantIntValue)(value) & 255 : (0, exports.constantIntValue)(value) };
    }
    if (expr.kind === "conditional") {
        const condition = evaluateFloatConstant(expr.condition);
        return condition ? evaluateFloatConstant(truth(condition) ? expr.thenExpr : expr.elseExpr) : undefined;
    }
    if (expr.kind !== "binary")
        return undefined;
    const left = evaluateFloatConstant(expr.left);
    if (!left)
        return undefined;
    if (expr.op === "&&" && !truth(left))
        return { kind: "int", value: 0 };
    if (expr.op === "||" && truth(left))
        return { kind: "int", value: 1 };
    const right = evaluateFloatConstant(expr.right);
    if (!right)
        return undefined;
    if (expr.isUnaryNegation && right.kind === "float")
        return { kind: "float", bits: (right.bits ^ 0x80000000) >>> 0 };
    if (expr.isUnaryPlus && right.kind === "float")
        return right;
    if (expr.op === "&&" || expr.op === "||")
        return { kind: "int", value: expr.op === "&&" ? Number(truth(left) && truth(right)) : Number(truth(left) || truth(right)) };
    if (left.kind === "float" || right.kind === "float") {
        const a = (0, exports.constantFloatBits)(left), b = (0, exports.constantFloatBits)(right);
        if (["==", "!=", "<", "<=", ">", ">="].includes(expr.op))
            return { kind: "int", value: (0, float32_1.float32Compare)(expr.op, a, b) };
        if (["+", "-", "*", "/"].includes(expr.op))
            return { kind: "float", bits: (0, float32_1.float32Binary)(expr.op, a, b) };
        throw new Error("float requires integer operands for bitwise, shift and remainder");
    }
    const a = left.value, b = right.value;
    let value;
    switch (expr.op) {
        case "+":
            value = a + b;
            break;
        case "-":
            value = a - b;
            break;
        case "*":
            value = a * b;
            break;
        case "/":
            if (!b)
                throw new Error("integer constant division by zero");
            value = Number(BigInt(a) / BigInt(b));
            break;
        case "%":
            if (!b)
                throw new Error("integer constant division by zero");
            value = a % b;
            break;
        case "==":
            value = Number(a === b);
            break;
        case "!=":
            value = Number(a !== b);
            break;
        case "<":
            value = Number(a < b);
            break;
        case "<=":
            value = Number(a <= b);
            break;
        case ">":
            value = Number(a > b);
            break;
        case ">=":
            value = Number(a >= b);
            break;
        case "&":
            value = a & b;
            break;
        case "|":
            value = a | b;
            break;
        case "^":
            value = a ^ b;
            break;
        case "<<":
            value = a << b;
            break;
        case ">>":
            value = a >> b;
            break;
        default: return undefined;
    }
    return { kind: "int", value: word(value) };
}
