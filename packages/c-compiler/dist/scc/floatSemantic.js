"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isFloatType = isFloatType;
exports.validateFloatTransport = validateFloatTransport;
exports.normalizeFloatExpression = normalizeFloatExpression;
const float32_1 = require("./float32");
const integerTypeIdentity_1 = require("./integerTypeIdentity");
const integerSemantic_1 = require("./integerSemantic");
const integerModel_1 = require("./integerModel");
const floatType = { kind: "scalar", name: "float", width: 4 };
const intType = { kind: "scalar", name: "int", width: 2 };
function replace(node, value) { for (const key of Object.keys(node))
    delete node[key]; Object.assign(node, value); }
function truth(expr) {
    if (!isFloatType(expr?.type))
        return expr;
    return expr.kind === "floatConst" ? { kind: "const", value: (0, float32_1.float32Truth)(expr.bits), type: intType } : { kind: "floatTruth", expr, type: intType };
}
function isFloatType(type) {
    const value = type;
    return value?.kind === "scalar" && value.name === "float";
}
/** Resolve scalar floating conversions explicitly before storage-oriented lowering. */
function validateFloatTransport(program) {
    const convert = (expr, type, explicit = false) => {
        const expected = program.integerModel === 'c89-16' && type?.kind === 'array' ? (0, integerTypeIdentity_1.integerArrayDecayType)(type) : type;
        if (program.integerModel === 'c89-16' && !explicit) {
            if (expr?.kind === 'string') {
                if (expected?.kind !== 'pointer' || !(0, integerTypeIdentity_1.integerPointerCompatible)(expected, { kind: 'pointer', pointee: 'char', pointeeIntegerType: 'char' }))
                    throw new Error('C1 incompatible string pointer conversion');
                return expr;
            }
            if (expected?.kind === 'scalar' && (expr?.type?.kind === 'pointer' || expr?.type?.kind === 'functionPointer'))
                throw new Error('C1 pointer-to-integer conversion requires explicit cast');
            if ((expected?.kind === 'pointer' && expr?.type?.kind === 'functionPointer') || (expected?.kind === 'functionPointer' && expr?.type?.kind === 'pointer'))
                throw new Error('C1 incompatible object/function pointer conversion');
            if ((expected?.kind === 'pointer' || expected?.kind === 'functionPointer') && expr?.type?.kind === 'scalar' && !(0, integerSemantic_1.isIntegerNullConstant)(expr))
                throw new Error('C1 pointer conversion requires compatible pointer or null constant');
            if (expected?.kind === 'pointer' && expr?.type?.kind === 'pointer' && !(0, integerTypeIdentity_1.integerPointerCompatible)(expected, expr.type))
                throw new Error('C1 incompatible pointer conversion');
            if (expected?.kind === 'functionPointer' && expr?.type?.kind === 'functionPointer' && (0, integerTypeIdentity_1.integerSignatureKey)(expected) !== (0, integerTypeIdentity_1.integerSignatureKey)(expr.type))
                throw new Error('C1 function-pointer signature mismatch');
        }
        if (expected?.kind === "functionPointer" && expr?.type?.kind === "functionPointer") {
            const clean = (value) => Array.isArray(value) ? value.map(clean) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== "qualifiers" && key !== "width").map(([key, child]) => [key, clean(child)])) : value;
            const left = JSON.stringify(clean(expected)), right = JSON.stringify(clean(expr.type));
            if ((left.includes('"float"') || right.includes('"float"')) && left !== right)
                throw new Error("float function-pointer signature mismatch");
        }
        if (isFloatType(type) && !isFloatType(expr?.type)) {
            if (expr?.type?.kind !== "scalar" || expr.kind === "string")
                throw new Error("float conversion requires an arithmetic scalar, not a pointer");
            const c1 = program.integerModel === 'c89-16', sourceType = expr.type.integerType ?? expr.type.name;
            const unsigned = c1 && (0, integerModel_1.promoteInteger)(sourceType) === 'unsigned int';
            if (expr.kind === "const")
                return { kind: "floatConst", bits: unsigned ? (0, float32_1.float32FromUint)(expr.value) : (0, float32_1.float32FromInt)(c1 ? Number((0, integerModel_1.integerNumber)((0, integerModel_1.integerValue)(sourceType, expr.value))) : expr.value), type: floatType };
            return { kind: "floatConvert", expr, type: floatType, ...(unsigned ? { unsignedInteger: true } : {}) };
        }
        if (!isFloatType(type) && isFloatType(expr?.type)) {
            if (expected?.kind !== "scalar")
                throw new Error("float conversion requires an arithmetic scalar, not a pointer");
            const c1 = program.integerModel === 'c89-16', unsigned = c1 && !(0, integerModel_1.integerProperties)(expected.integerType ?? expected.name).signed;
            if (expr.kind === "floatConst") {
                const value = unsigned ? (0, float32_1.float32ToUint)(expr.bits) : (0, float32_1.float32ToInt)(expr.bits);
                return { kind: "const", value: c1 ? (0, integerModel_1.integerValue)(expected.integerType ?? expected.name, value).bits : expected.name === 'char' ? value & 255 : value, type: expected };
            }
            const value = { kind: "floatConvert", expr, type: c1 ? { ...intType, integerType: unsigned ? 'unsigned int' : 'int' } : intType, ...(unsigned ? { unsignedInteger: true } : {}) };
            return expected.name === "char" ? { kind: "cast", expr: value, type: expected } : value;
        }
        return expr;
    };
    const visit = (node, returnType, seen = new Set()) => {
        if (!node || typeof node !== "object" || seen.has(node))
            return;
        seen.add(node);
        if (["scalar", "pointer", "array", "aggregate", "functionPointer", "local", "param", "global", "function", "extern"].includes(node.kind))
            return;
        // Normalize children first: a conditional can acquire float type when its
        // integer-constant branch is converted. Its parent must see that type.
        for (const value of Object.values(node))
            if (Array.isArray(value))
                value.forEach(item => visit(item, returnType, seen));
            else
                visit(value, returnType, seen);
        if (node.kind === "comma")
            node.type = node.right.type;
        if (["compare", "logical", "bitwise", "shift", "multiplicative", "additive"].includes(node.kind) && (isFloatType(node.left?.type) || isFloatType(node.right?.type))) {
            if (["bitwise", "shift"].includes(node.kind) || node.op === "%")
                throw new Error("float requires integer operands for bitwise, shift and remainder");
            if (node.kind === "logical") {
                node.left = truth(node.left);
                node.right = truth(node.right);
            }
            else if (node.isUnaryPlus)
                replace(node, { ...node.right });
            else if (node.isUnaryNegation) {
                const value = node.right;
                replace(node, value.kind === "floatConst" ? { kind: "floatConst", bits: (value.bits ^ 0x80000000) >>> 0, type: floatType } : { kind: "floatNeg", expr: value, type: floatType });
            }
            else {
                const comparison = node.kind === "compare";
                node.left = convert(node.left, floatType);
                node.right = convert(node.right, floatType);
                node.kind = comparison ? "floatCompare" : "floatBinary";
                node.type = comparison ? intType : floatType;
                if (node.left.kind === "floatConst" && node.right.kind === "floatConst") {
                    const left = node.left.bits, right = node.right.bits, op = node.op;
                    replace(node, comparison ? { kind: "const", value: (0, float32_1.float32Compare)(op, left, right), type: intType } : { kind: "floatConst", bits: (0, float32_1.float32Binary)(op, left, right), type: floatType });
                }
            }
        }
        if (node.condition)
            node.condition = truth(node.condition);
        if (node.kind === "switch" && isFloatType(node.expr?.type))
            throw new Error("switch requires an integer expression, not float");
        if (node.index && isFloatType(node.index.type))
            throw new Error("array index requires an integer expression, not float");
        if (node.kind === "derefIncDec" && isFloatType(node.type)) {
            replace(node, { kind: "floatUpdate", pointer: node.pointer, right: { kind: "floatConst", bits: (0, float32_1.float32FromInt)(1), type: floatType }, op: node.op === "++" ? "+" : "-", mode: node.mode, type: floatType });
        }
        if (node.kind === "derefAssign" && node.expr?.kind === "floatBinary" && node.expr.isCompoundAssignment) {
            replace(node, { kind: "floatUpdate", pointer: node.pointer, right: node.expr.right, op: node.expr.op, mode: "prefix", type: floatType });
        }
        if (node.kind === "vaArg" && isFloatType(node.type))
            throw new Error("va_arg(float) is invalid: float promotes to unsupported double");
        if (node.kind === 'integerUpdate' && (isFloatType(node.type) || isFloatType(node.right?.type))) {
            if (node.type.kind !== 'scalar' || !['+', '-', '*', '/'].includes(node.op))
                throw new Error('float compound assignment requires arithmetic scalar operands and +, -, *, /');
            if (isFloatType(node.type)) {
                node.kind = 'floatUpdate';
                node.right = convert(node.right, floatType);
            }
        }
        if (node.kind === "return")
            node.expr = convert(node.expr, returnType);
        if (["assign", "assignGlobal", "derefAssign", "cast"].includes(node.kind))
            node.expr = convert(node.expr, node.local?.type ?? node.global?.type ?? node.type, node.kind === 'cast');
        if (node.kind === "cast" && ((isFloatType(node.type) && node.expr.kind === "floatConst") || (node.type.kind === "scalar" && !isFloatType(node.type) && node.expr.kind === "const")))
            replace(node, { ...node.expr, type: node.type });
        if (node.kind === "conditional") {
            const resultType = isFloatType(node.thenExpr.type) ? node.thenExpr.type : node.elseExpr.type;
            if (isFloatType(resultType)) {
                node.type = resultType;
                node.thenExpr = convert(node.thenExpr, resultType);
                node.elseExpr = convert(node.elseExpr, resultType);
            }
        }
        if (node.kind === "call" || node.kind === "indirectCall") {
            const signature = node.signature ?? node.target;
            node.args = node.args.map((arg, index) => {
                const type = signature.params?.[index];
                if (!type && isFloatType(arg.type))
                    throw new Error("float default argument promotion requires unsupported double; use a typed fixed parameter");
                if (!type && program.integerModel === 'c89-16' && arg.type?.kind === 'scalar' && !isFloatType(arg.type))
                    return { kind: 'cast', expr: arg, type: { kind: 'scalar', name: 'int', width: 2, integerType: (0, integerModel_1.promoteInteger)(arg.type.integerType ?? arg.type.name) } };
                return type ? convert(arg, type) : arg;
            });
        }
    };
    if (program.integerModel === 'c89-16')
        for (const global of program.globals) {
            if (global.type.kind !== 'pointer' && global.type.kind !== 'functionPointer')
                continue;
            const expr = global.initializer?.kind === 'expr' ? global.initializer.expr : undefined;
            if (!expr || expr.kind === 'cast')
                continue;
            if (expr.kind === 'const') {
                convert({ ...expr, type: intType }, global.type);
                continue;
            }
            if (expr.kind !== 'ref' && expr.kind !== 'addressOf')
                continue;
            const fn = program.functions.find(value => value.name === expr.name) ?? program.functionDeclarations?.find(value => value.name === expr.name);
            if (fn) {
                convert({ type: { kind: 'functionPointer', returnType: fn.returnType, params: fn.params.map(param => 'type' in param ? param.type : param), isVariadic: fn.isVariadic } }, global.type);
                continue;
            }
            const symbol = program.globals.find(value => value.name === expr.name);
            if (!symbol)
                continue;
            const type = symbol.type;
            if (expr.kind === 'ref' && type.kind === 'array')
                convert({ type: (0, integerTypeIdentity_1.integerArrayDecayType)(type) }, global.type);
            else if (expr.kind === 'addressOf' && type.kind === 'scalar')
                convert({ type: { kind: 'pointer', pointee: type.name, pointeeIntegerType: type.integerType, pointeeQualifiers: type.qualifiers } }, global.type);
        }
    for (const fn of program.functions)
        visit(fn.body, fn.returnType);
}
function normalizeFloatExpression(expr) {
    validateFloatTransport({ kind: "boundProgram", globals: [], functions: [{ kind: "boundFunction", name: "__sizeof", params: [], locals: [], returnType: intType, body: { kind: "boundBlock", statements: [{ kind: "expr", expr }] } }] });
}
