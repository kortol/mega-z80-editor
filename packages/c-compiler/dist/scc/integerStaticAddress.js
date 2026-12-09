"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.integerArrayElementType = integerArrayElementType;
exports.integerObjectPointerType = integerObjectPointerType;
exports.resolveIntegerStaticAddress = resolveIntegerStaticAddress;
const integerTypeIdentity_1 = require("./integerTypeIdentity");
function integerArrayElementType(type) {
    const value = type.dimensions?.length
        ? { ...type, length: type.dimensions[0], dimensions: type.dimensions.slice(1) }
        : type.elementValueType ?? { kind: 'scalar', name: type.elementType, ...(type.elementIntegerType ? { integerType: type.elementIntegerType } : {}) };
    return { ...value, qualifiers: { ...value.qualifiers, ...type.elementQualifiers, ...type.qualifiers } };
}
function integerObjectPointerType(type) {
    if (type.kind === 'array')
        return (0, integerTypeIdentity_1.integerArrayDecayType)({ ...type, dimensions: [type.length, ...(type.dimensions ?? [])] });
    return { kind: 'pointer', pointee: type.kind === 'scalar' ? type.name : type,
        ...(type.kind === 'scalar' && type.integerType ? { pointeeIntegerType: type.integerType } : {}), pointeeQualifiers: type.qualifiers };
}
/** Resolve an address constant without reading a pointer object or evaluating a call. */
function resolveIntegerStaticAddress(expr, globals, field, aggregateSize, mode = 'pointer') {
    const size = (type) => {
        if (type.kind === 'scalar')
            return type.name === 'char' ? 1 : type.name === 'float' ? 4 : 2;
        if (type.kind === 'aggregate')
            return aggregateSize(type);
        if (type.kind === 'array')
            return (type.length ?? 0) * size(integerArrayElementType(type));
        return 2;
    };
    const index = (base, value) => {
        if (!base || value.kind !== 'const')
            return null;
        return { ...base, offset: base.offset + value.value * size(base.type) };
    };
    const member = (base, name) => {
        if (base?.type.kind !== 'aggregate')
            return null;
        const item = field(base.type, name);
        if (!item)
            return null;
        return { name: base.name, offset: base.offset + item.offset, type: { ...item.type, qualifiers: { ...item.type.qualifiers, ...base.type.qualifiers } } };
    };
    const decay = (base) => base?.type.kind === 'array' ? { ...base, type: integerArrayElementType(base.type) } : null;
    const object = (value) => {
        switch (value.kind) {
            case 'ref': {
                const symbol = globals.get(value.name);
                return symbol ? { name: value.name, offset: 0, type: symbol.type } : null;
            }
            case 'arrayIndex': return index(decay(object({ kind: 'ref', name: value.name })), value.index);
            case 'arrayPointerElement': return index(decay(value.pointer.kind === 'arrayPointerElement' ? object(value.pointer) : pointer(value.pointer)), value.index);
            case 'memberAccess': return member(object({ kind: 'ref', name: value.name }), value.field);
            case 'memberExprAccess': return member(object(value.target), value.field);
            case 'memberArrayIndex': return index(decay(member(object({ kind: 'ref', name: value.name }), value.field)), value.index);
            case 'memberExprArrayIndex': return index(decay(member(object(value.target), value.field)), value.index);
            case 'deref': return pointer(value.expr);
            default: return null;
        }
    };
    const pointer = (value) => {
        if (value.kind === 'compoundAddress') {
            const base = object({ kind: 'ref', name: value.name });
            return base?.type.kind === 'array' ? decay(base) : base;
        }
        if (value.kind === 'addressOf')
            return object({ kind: 'ref', name: value.name });
        if (value.kind === 'addressOfExpr')
            return object(value.expr);
        if (value.kind === 'cast' && value.type.kind === 'pointer')
            return pointer(value.expr);
        if (value.kind === 'binary' && value.isArrayIndexAddress && value.op === '+')
            return index(pointer(value.left), value.right);
        return decay(object(value));
    };
    return mode === 'object' ? object(expr) : pointer(expr);
}
