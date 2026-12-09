"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateIntegerInitializers = validateIntegerInitializers;
const integerTypeIdentity_1 = require("./integerTypeIdentity");
const integerStaticAddress_1 = require("./integerStaticAddress");
const integerModel_1 = require("./integerModel");
const c89Constants_1 = require("./c89Constants");
/** Validate static pointer types with the same address rules as relocation lowering. */
function validateIntegerInitializers(program, sizeofExpression) {
    const functions = new Map([...(program.functionDeclarations ?? []), ...program.functions].map(fn => [fn.name, fn]));
    const globals = new Map(program.globals.map(value => [value.name, { type: value.type }]));
    const fields = (type) => program.aggregates.find(def => def.name === type.name && def.aggregateKind === type.aggregateKind)?.fields ?? [];
    const bytes = (type) => {
        if (type.kind === 'scalar')
            return type.name === 'char' ? 1 : type.name === 'float' ? 4 : 2;
        if (type.kind === 'array')
            return (type.length ?? 0) * bytes((0, integerStaticAddress_1.integerArrayElementType)(type));
        if (type.kind === 'aggregate')
            return aggregateSize(type);
        return 2;
    };
    const aggregateSize = (type) => type.aggregateKind === 'union'
        ? Math.max(0, ...fields(type).map(field => bytes(field.type))) : fields(type).reduce((sum, item) => sum + bytes(item.type), 0);
    const field = (type, name) => {
        let offset = 0;
        for (const item of fields(type)) {
            if (item.name === name)
                return { offset, type: item.type };
            if (type.aggregateKind === 'struct')
                offset += bytes(item.type);
        }
        return null;
    };
    const constant = (expr) => {
        const folded = (0, c89Constants_1.evaluateC89Constant)(expr, sizeofConstant, value => {
            const type = value.kind === 'ref' ? globals.get(value.name)?.type : value.kind === 'call' ? functions.get(value.target)?.returnType : undefined;
            return type;
        });
        return folded && folded.type !== 'float' ? Number((0, integerModel_1.integerNumber)(folded)) : undefined;
    };
    const sizeofConstant = (expr) => {
        if (expr.kind === 'sizeofType')
            return bytes(expr.type);
        if (expr.kind === 'sizeofExpr') {
            if (sizeofExpression)
                return sizeofExpression(expr.expr);
            if (expr.expr.kind === 'const')
                return 2;
            if (expr.expr.kind === 'string')
                return expr.expr.value.length + 1;
            if (expr.expr.kind === 'cast')
                return bytes(expr.expr.type);
            if (expr.expr.kind === 'call') {
                const target = functions.get(expr.expr.target);
                if (target)
                    return bytes(target.returnType);
            }
            const address = (0, integerStaticAddress_1.resolveIntegerStaticAddress)(expr.expr, globals, field, aggregateSize, 'object');
            return address ? bytes(address.type) : undefined;
        }
        return undefined;
    };
    const check = (type, init) => {
        if (!init)
            return;
        if (type.kind === 'aggregate') {
            if (init.kind === 'list') {
                if (type.aggregateKind === 'union') {
                    const index = init.activeUnionField ?? 0;
                    const item = fields(type)[index];
                    if (item)
                        check(item.type, init.items[index]);
                }
                else
                    fields(type).forEach((item, i) => check(item.type, init.items[i]));
            }
            return;
        }
        if (type.kind === 'array') {
            if (init.kind === 'list')
                init.items.forEach((item) => check((0, integerStaticAddress_1.integerArrayElementType)(type), item));
            return;
        }
        if (type.kind === 'scalar') {
            if (init.kind === 'list') {
                if (init.items[0])
                    check(type, init.items[0]);
                return;
            }
            const value = (0, c89Constants_1.evaluateC89Constant)(init.expr, sizeofConstant, expr => expr.kind === 'ref' ? globals.get(expr.name)?.type : expr.kind === 'call' ? functions.get(expr.target)?.returnType : undefined);
            if (!value)
                throw new Error('C1 static scalar initializer requires an arithmetic constant');
            const converted = (0, c89Constants_1.convertC89Constant)(value, type.integerType ?? type.name);
            init.expr = converted.type === 'float' ? { kind: 'floatConst', bits: converted.bits } : { kind: 'const', value: converted.bits, integerType: converted.type };
            return;
        }
        if (type.kind !== 'pointer' && type.kind !== 'functionPointer')
            return;
        if (init.kind === 'list') {
            check(type, init.items[0]);
            return;
        }
        const expr = init.expr;
        if (!expr)
            return;
        if (expr.kind === 'cast' && expr.type.kind === 'pointer') {
            const value = constant(expr.expr);
            if (value !== undefined) {
                expr.expr = { kind: 'const', value };
                return;
            }
            if (expr.expr.kind === 'string' || (0, integerStaticAddress_1.resolveIntegerStaticAddress)(expr, globals, field, aggregateSize))
                return;
            throw new Error('C1 static pointer cast requires an address constant');
        }
        if (expr.kind === 'const') {
            if (expr.value !== 0)
                throw new Error('C1 pointer initializer requires null constant');
            return;
        }
        const folded = constant(expr);
        if (folded === 0) {
            init.expr = { kind: 'const', value: 0 };
            return;
        }
        const fn = (expr.kind === 'ref' || expr.kind === 'addressOf') ? functions.get(expr.name) : undefined;
        if (fn) {
            const actual = { kind: 'functionPointer', returnType: fn.returnType, params: fn.params.map(param => param.type), isVariadic: fn.isVariadic };
            if (type.kind === 'functionPointer' && (0, integerTypeIdentity_1.integerSignatureKey)(type) === (0, integerTypeIdentity_1.integerSignatureKey)(actual))
                return;
            throw new Error('C1 incompatible function-pointer initializer');
        }
        const address = (0, integerStaticAddress_1.resolveIntegerStaticAddress)(expr, globals, field, aggregateSize);
        if (address) {
            if (type.kind === 'pointer' && (0, integerTypeIdentity_1.integerPointerCompatible)(type, (0, integerStaticAddress_1.integerObjectPointerType)(address.type)))
                return;
            throw new Error('C1 incompatible subobject pointer initializer');
        }
        if (expr.kind === 'string') {
            if (type.kind === 'pointer' && (0, integerTypeIdentity_1.integerPointerCompatible)(type, { kind: 'pointer', pointee: 'char', pointeeIntegerType: 'char' }))
                return;
            throw new Error('C1 incompatible string pointer initializer');
        }
        throw new Error(`C1 pointer initializer must be an address constant, not a pointer object value: ${JSON.stringify(expr)}`);
    };
    program.globals.forEach(global => check(global.type, global.initializer));
}
