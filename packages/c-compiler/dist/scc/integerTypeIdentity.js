"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.integerArrayDecayType = integerArrayDecayType;
exports.integerTypeKey = integerTypeKey;
exports.integerSignatureKey = integerSignatureKey;
exports.integerPointerCompatible = integerPointerCompatible;
/** Structural C1 identity; layout width alone is not C type compatibility. */
function integerArrayDecayType(type) {
    const qualifiers = { ...type.elementValueType?.qualifiers, ...type.elementQualifiers, ...type.qualifiers };
    const qualified = qualifiers.isConst || qualifiers.isVolatile || qualifiers.isRestrict;
    let pointee = type.elementValueType ?? type.elementType;
    for (const length of [...(type.dimensions ?? [])].reverse()) {
        pointee = { kind: 'arrayPointer', length, elementType: type.elementType,
            ...(type.elementIntegerType ? { elementIntegerType: type.elementIntegerType } : {}),
            ...(qualified ? { elementQualifiers: qualifiers } : {}),
            ...(typeof pointee === 'string' ? {} : { elementValueType: pointee }) };
    }
    return { kind: 'pointer', pointee,
        ...(typeof pointee === 'string' && type.elementIntegerType ? { pointeeIntegerType: type.elementIntegerType } : {}),
        ...(qualified ? { pointeeQualifiers: qualifiers } : {}) };
}
function integerTypeKey(input, parameter = false) {
    const type = input?.type ?? input;
    if (typeof type === 'string')
        return type;
    if (!type)
        return '?';
    const element = () => type.elementValueType ? integerTypeKey(type.elementValueType) : type.elementIntegerType ?? type.elementType;
    switch (type.kind) {
        case 'scalar': return type.integerType ?? type.name;
        case 'void': return 'void';
        case 'aggregate': return `${type.aggregateKind}:${type.name}`;
        case 'pointer': {
            const q = type.pointeeQualifiers ?? type.pointee?.elementQualifiers ?? {};
            return `ptr(${q.isConst ? 'const ' : ''}${q.isVolatile ? 'volatile ' : ''}${type.pointeeIntegerType ?? integerTypeKey(type.pointee)})`;
        }
        case 'array': {
            return parameter ? integerTypeKey(integerArrayDecayType(type)) : `array(${type.length};${(type.dimensions ?? []).join(',')};${element()})`;
        }
        case 'arrayPointer': {
            const q = type.elementQualifiers ?? {};
            return `array(${type.length};;${q.isConst ? 'const ' : ''}${q.isVolatile ? 'volatile ' : ''}${element()})`;
        }
        case 'functionPointer': return integerSignatureKey(type);
        default: return '?';
    }
}
function integerSignatureKey(fn) {
    return `fn(${(fn.params ?? []).map((param) => integerTypeKey(param, true)).join(',')}${fn.isVariadic ? ',...' : ''})->${integerTypeKey(fn.returnType)}`;
}
function integerPointerCompatible(expected, actual) {
    const voidPointee = (type) => type.pointee?.kind === 'void';
    const aq = actual.pointeeQualifiers ?? actual.pointee?.elementQualifiers ?? {}, eq = expected.pointeeQualifiers ?? expected.pointee?.elementQualifiers ?? {};
    if ((aq.isConst && !eq.isConst) || (aq.isVolatile && !eq.isVolatile))
        return false;
    if (voidPointee(expected) || voidPointee(actual))
        return true;
    const arrays = (e, a) => {
        if (e?.kind !== 'arrayPointer' || a?.kind !== 'arrayPointer')
            return integerTypeKey(e) === integerTypeKey(a);
        const eq = e.elementQualifiers ?? {}, aq = a.elementQualifiers ?? {};
        return e.length === a.length && !(aq.isConst && !eq.isConst) && !(aq.isVolatile && !eq.isVolatile)
            && arrays(e.elementValueType ?? e.elementIntegerType ?? e.elementType, a.elementValueType ?? a.elementIntegerType ?? a.elementType);
    };
    if (expected.pointee?.kind === 'arrayPointer' || actual.pointee?.kind === 'arrayPointer')
        return arrays(expected.pointee, actual.pointee);
    return integerTypeKey({ ...expected, pointeeQualifiers: undefined }) === integerTypeKey({ ...actual, pointeeQualifiers: undefined });
}
