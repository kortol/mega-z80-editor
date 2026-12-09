"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.encodeFloat32Literal = encodeFloat32Literal;
exports.float32Bytes = float32Bytes;
exports.roundFloat32Ratio = roundFloat32Ratio;
exports.float32Binary = float32Binary;
exports.float32FromInt = float32FromInt;
exports.float32FromUint = float32FromUint;
exports.float32ToUint = float32ToUint;
exports.float32ToInt = float32ToInt;
exports.float32Truth = float32Truth;
exports.float32Compare = float32Compare;
/** Compile-time binary32 encoding. Decimal input is rounded once, using integers. */
function encodeFloat32Literal(text) {
    const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?[fF]$/.exec(text);
    if (!match || !/[.eE]/.test(text))
        throw new Error("float literal requires a decimal point or exponent and f/F suffix; double is unsupported");
    const negative = match[1] === "-";
    const fraction = match[3] ?? match[4] ?? "";
    const digits = ((match[2] ?? "") + fraction).replace(/^0+/, "");
    if (!digits)
        return negative ? 0x80000000 : 0;
    const exponent = Number(match[5] ?? "0") - fraction.length;
    const magnitude = exponent + digits.length;
    if (magnitude > 40)
        throw new Error("float literal overflow");
    if (magnitude < -46)
        return negative ? 0x80000000 : 0;
    // Bound resource use independently of exponent spelling.
    if (digits.length > 4096)
        throw new Error("float literal exceeds 4096 significant decimal digits");
    const numerator = BigInt(digits) * (exponent >= 0 ? 10n ** BigInt(exponent) : 1n);
    const denominator = exponent < 0 ? 10n ** BigInt(-exponent) : 1n;
    let power = numerator.toString(2).length - denominator.toString(2).length;
    if (power >= 0 ? numerator < (denominator << BigInt(power)) : (numerator << BigInt(-power)) < denominator)
        power--;
    const shift = Math.max(power, -126) - 23;
    const n = shift < 0 ? numerator << BigInt(-shift) : numerator;
    const d = shift > 0 ? denominator << BigInt(shift) : denominator;
    let significand = n / d;
    const remainder = n % d;
    if (remainder * 2n > d || (remainder * 2n === d && (significand & 1n)))
        significand++;
    if (significand >= 0x1000000n) {
        significand >>= 1n;
        power++;
    }
    if (power > 127)
        throw new Error("float literal overflow");
    const exponentBits = significand < 0x800000n ? 0 : Math.max(power, -126) + 127;
    return ((negative ? 0x80000000 : 0) + exponentBits * 0x800000 + Number(significand & 0x7fffffn)) >>> 0;
}
function float32Bytes(bits) {
    return [bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, bits >>> 24];
}
/** Exact binary rational rounding for folding; never uses host floating arithmetic. */
function roundFloat32Ratio(value, denominator = 1n, scale = 0, negativeZero = false) {
    const sign = value < 0n || (value === 0n && negativeZero) ? 0x80000000 : 0;
    if (value === 0n)
        return sign;
    let n = value < 0n ? -value : value;
    let d = denominator;
    if (scale >= 0)
        n <<= BigInt(scale);
    else
        d <<= BigInt(-scale);
    let power = n.toString(2).length - d.toString(2).length;
    if (power >= 0 ? n < (d << BigInt(power)) : (n << BigInt(-power)) < d)
        power--;
    const spacing = Math.max(power, -126) - 23;
    if (spacing < 0)
        n <<= BigInt(-spacing);
    else
        d <<= BigInt(spacing);
    let q = n / d;
    const r = n % d;
    if (r * 2n > d || (r * 2n === d && (q & 1n)))
        q++;
    if (q >= 0x1000000n) {
        q >>= 1n;
        power++;
    }
    if (power > 127)
        return (sign + 0x7f800000) >>> 0;
    const exponent = q < 0x800000n ? 0 : Math.max(power, -126) + 127;
    return (sign + exponent * 0x800000 + Number(q & 0x7fffffn)) >>> 0;
}
function decode(bits) {
    const exponent = (bits >>> 23) & 255, fraction = bits & 0x7fffff;
    return { sign: !!(bits >>> 31), nan: exponent === 255 && fraction !== 0, infinity: exponent === 255 && fraction === 0,
        zero: (bits & 0x7fffffff) === 0, mantissa: BigInt(fraction + (exponent && exponent !== 255 ? 0x800000 : 0)), scale: exponent ? exponent - 150 : -149 };
}
function float32Binary(op, left, right) {
    if (op === "-")
        return float32Binary("+", left, (right ^ 0x80000000) >>> 0);
    const a = decode(left), b = decode(right), sign = a.sign !== b.sign;
    const zero = sign ? 0x80000000 : 0, infinity = zero + 0x7f800000;
    if (a.nan || b.nan)
        return 0x7fc00000;
    if (op === "+") {
        if (a.infinity && b.infinity && a.sign !== b.sign)
            return 0x7fc00000;
        if (a.infinity)
            return left;
        if (b.infinity)
            return right;
        if (a.zero && b.zero)
            return a.sign && b.sign ? 0x80000000 : 0;
        const scale = Math.min(a.scale, b.scale);
        const x = a.mantissa << BigInt(a.scale - scale), y = b.mantissa << BigInt(b.scale - scale);
        return roundFloat32Ratio((a.sign ? -x : x) + (b.sign ? -y : y), 1n, scale);
    }
    if (op === "*") {
        if ((a.infinity && b.zero) || (b.infinity && a.zero))
            return 0x7fc00000;
        if (a.infinity || b.infinity)
            return infinity;
        return roundFloat32Ratio((sign ? -1n : 1n) * a.mantissa * b.mantissa, 1n, a.scale + b.scale, sign);
    }
    if ((a.infinity && b.infinity) || (a.zero && b.zero))
        return 0x7fc00000;
    if (a.infinity || b.zero)
        return infinity;
    if (b.infinity || a.zero)
        return zero;
    return roundFloat32Ratio((sign ? -1n : 1n) * a.mantissa, b.mantissa, a.scale - b.scale);
}
function float32FromInt(value) { return roundFloat32Ratio(BigInt((value << 16) >> 16)); }
function float32FromUint(value) { return roundFloat32Ratio(BigInt(value & 65535)); }
function float32ToUint(bits) {
    const value = decode(bits);
    if (value.nan || value.infinity)
        return 65535;
    const magnitude = value.scale >= 0 ? value.mantissa << BigInt(value.scale) : value.mantissa >> BigInt(-value.scale);
    const result = value.sign ? -magnitude : magnitude;
    return result < 0n || result > 65535n ? 65535 : Number(result);
}
function float32ToInt(bits) {
    const value = decode(bits);
    if (value.nan || value.infinity)
        return -32768;
    const magnitude = value.scale >= 0 ? value.mantissa << BigInt(value.scale) : value.mantissa >> BigInt(-value.scale);
    const result = value.sign ? -magnitude : magnitude;
    return result < -32768n || result > 32767n ? -32768 : Number(result);
}
function float32Truth(bits) { return (bits & 0x7fffffff) === 0 ? 0 : 1; }
function float32Compare(op, left, right) {
    const a = decode(left), b = decode(right);
    if (a.nan || b.nan)
        return op === "!=" ? 1 : 0;
    let order = 0;
    if (a.infinity || b.infinity) {
        if (a.infinity && b.infinity)
            order = a.sign === b.sign ? 0 : a.sign ? -1 : 1;
        else
            order = a.infinity ? a.sign ? -1 : 1 : b.sign ? 1 : -1;
    }
    else {
        const scale = Math.min(a.scale, b.scale);
        const x = (a.sign ? -a.mantissa : a.mantissa) << BigInt(a.scale - scale);
        const y = (b.sign ? -b.mantissa : b.mantissa) << BigInt(b.scale - scale);
        order = x < y ? -1 : x > y ? 1 : 0;
    }
    return Number(op === "==" ? order === 0 : op === "!=" ? order !== 0 : op === "<" ? order < 0 : op === "<=" ? order <= 0 : op === ">" ? order > 0 : order >= 0);
}
