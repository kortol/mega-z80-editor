"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.integerHelperCode = integerHelperCode;
/** Private DE=left, HL=right helpers. Clobber AF/BC/DE/HL; preserve IX/IY and SP. */
function integerHelperCode(needed) {
    const code = [];
    if (['udiv', 'umod', 'sdiv', 'smod'].some(name => needed.has(name)))
        code.push(`
.__ts_i16_udiv:
 ld bc,#0
 ld a,h
 or l
 jr nz,.__ts_i16_udiv_begin
 ld hl,#0
 ret
.__ts_i16_udiv_begin:
 ex de,hl
 ld a,#16
.__ts_i16_udiv_loop:
 add hl,hl
 rl c
 rl b
 jr c,.__ts_i16_udiv_sub
 push hl
 ld h,b
 ld l,c
 or a
 sbc hl,de
 jr c,.__ts_i16_udiv_small
 ld b,h
 ld c,l
 pop hl
 inc l
 jr .__ts_i16_udiv_next
.__ts_i16_udiv_small:
 pop hl
 jr .__ts_i16_udiv_next
.__ts_i16_udiv_sub:
 push hl
 ld h,b
 ld l,c
 or a
 sbc hl,de
 ld b,h
 ld c,l
 pop hl
 inc l
.__ts_i16_udiv_next:
 dec a
 jr nz,.__ts_i16_udiv_loop
 ret
`);
    if (needed.has('umod'))
        code.push(`
.__ts_i16_umod:
 call .__ts_i16_udiv
 ld h,b
 ld l,c
 ret
`);
    if (needed.has('sdiv') || needed.has('smod'))
        code.push(`
.__ts_i16_sdiv:
 ld a,d
 xor h
 and #128
 push af
 ld a,d
 and #128
 push af
 bit 7,d
 jr z,.__ts_i16_sdiv_right
 xor a
 sub e
 ld e,a
 sbc a,a
 sub d
 ld d,a
.__ts_i16_sdiv_right:
 bit 7,h
 jr z,.__ts_i16_sdiv_call
 xor a
 sub l
 ld l,a
 sbc a,a
 sub h
 ld h,a
.__ts_i16_sdiv_call:
 call .__ts_i16_udiv
 pop af
 or a
 jr z,.__ts_i16_sdiv_quotient
 xor a
 sub c
 ld c,a
 sbc a,a
 sub b
 ld b,a
.__ts_i16_sdiv_quotient:
 pop af
 or a
 ret z
 xor a
 sub l
 ld l,a
 sbc a,a
 sub h
 ld h,a
 ret
`);
    if (needed.has('smod'))
        code.push(`
.__ts_i16_smod:
 call .__ts_i16_sdiv
 ld h,b
 ld l,c
 ret
`);
    for (const shift of ['lshr', 'ashr', 'shl'])
        if (needed.has(shift))
            code.push(`
.__ts_i16_${shift}:
 ld a,l
 cp #16
 jr c,.__ts_i16_${shift}_begin
 ld hl,#0
 ret
.__ts_i16_${shift}_begin:
 ex de,hl
 or a
 ret z
.__ts_i16_${shift}_loop:
 ${shift === 'shl' ? 'add hl,hl' : `${shift === 'ashr' ? 'sra' : 'srl'} h\n rr l`}
 dec a
 jr nz,.__ts_i16_${shift}_loop
 ret
`);
    if (needed.has('mul'))
        code.push(`
.__ts_i16_mul:
 ld b,h
 ld c,l
 ld hl,#0
 ld a,#16
.__ts_i16_mul_loop:
 bit 0,c
 jr z,.__ts_i16_mul_skip
 add hl,de
.__ts_i16_mul_skip:
 sla e
 rl d
 srl b
 rr c
 dec a
 jr nz,.__ts_i16_mul_loop
 ret
`);
    for (const op of ['eq', 'ne', 'lt', 'le', 'gt', 'ge'])
        if (needed.has(op))
            code.push(`
.__ts_i16_${op}:
 ld a,d
 cp h
 jr nz,.__ts_i16_${op}_flags
 ld a,e
 cp l
.__ts_i16_${op}_flags:
 ld hl,#0
 ${op === 'eq' ? 'ret nz' : op === 'ne' ? 'ret z' : op === 'lt' ? 'ret nc' : op === 'ge' ? 'ret c' : op === 'gt' ? 'ret c\n ret z' : `jr c,.__ts_i16_${op}_true\n ret nz\n.__ts_i16_${op}_true:`}
 inc hl
 ret
`);
    return code;
}
