;	Small C z80;
;	Coder (2.4,86/11/14)
;	Front End (2.7,84/11/28)
	.globl	.gchar,.gint,.pchar,.pint,.bool
	.globl	.sxt
	.globl	.or,.and,.xor
	.globl	.eq,.ne,.gt,.le,.ge,.lt,.uge,.ult,.ugt,.ule
	.globl	.asr,.asl
	.globl	.sub,.neg,.com,.lneg,.mul,.div
	.globl	.case
	.module	probe.i
	.area	_CODE
extpair:
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#8	;6(ix)
	add	hl,sp
	call	.gint
	pop	de
	add	hl,de
	push	hl
	ld	hl,#8	;6(ix)
	add	hl,sp
	call	.gint
	pop	de
	add	hl,de
	push	hl
	ld	hl,#8	;6(ix)
	add	hl,sp
	call	.gint
	pop	de
	add	hl,de
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	add	hl,de
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	add	hl,de
	push	hl
	ld	hl,#4	;2(ix)
	add	hl,sp
	call	.gint
	pop	de
	add	hl,de
	j	.1
.1:
	ret
extbyte:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gchar
	j	.2
.2:
	ret
extword:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	j	.3
.3:
	ret
extread:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	call	.gint
	j	.4
.4:
	ret
extwrite:
	ld	hl,#4	;4(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#4	;2(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.pint
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	j	.5
.5:
	ret
extcall:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	a,#1
	call	ts_cb
	pop	bc
	j	.6
.6:
	ret
extind:
	ld	hl,#4	;4(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#4	;2(ix)
	add	hl,sp
	call	.gint
	ex	(sp),hl
	push	hl
	ld	a,#1
	ld	hl,#$+5
	ex	(sp),hl
	jp	(hl)
	pop	bc
	j	.7
.7:
	ret
extarith:
	ld	hl,#.9
	push	hl
	ld	hl,#4	;2(ix)
	add	hl,sp
	call	.gint
	jp	.case
.11:
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	add	hl,de
	j	.8
.12:
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.sub
	j	.8
.13:
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.mul
	j	.8
.14:
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.div
	j	.8
.15:
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.div
	ex	de,hl
	j	.8
.16:
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.and
	j	.8
.17:
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.or
	j	.8
.18:
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.xor
	j	.8
.19:
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.asl
	j	.8
.20:
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.asr
	j	.8
	j	.10
	.area	_DATA
.9:
	.dw	0,.11,1,.12,2,.13,3,.14
	.dw	4,.15,5,.16,6,.17,7,.18
	.dw	8,.19,9,.20
	.dw	.10,0
	.area	_CODE
.10:
	ld	hl,#99
	j	.8
.8:
	ret
extcmp:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#0
	pop	de
	call	.eq
	ld	a,h
	or	l
	j	z,.22
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.eq
	j	.21
.22:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#1
	pop	de
	call	.eq
	ld	a,h
	or	l
	j	z,.23
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.ne
	j	.21
.23:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#2
	pop	de
	call	.eq
	ld	a,h
	or	l
	j	z,.24
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.lt
	j	.21
.24:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#3
	pop	de
	call	.eq
	ld	a,h
	or	l
	j	z,.25
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.le
	j	.21
.25:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#4
	pop	de
	call	.eq
	ld	a,h
	or	l
	j	z,.26
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.gt
	j	.21
.26:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#5
	pop	de
	call	.eq
	ld	a,h
	or	l
	j	z,.27
	ld	hl,#6	;6(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#6	;4(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.ge
	j	.21
.27:
	ld	hl,#99
	j	.21
.21:
	ret
extunary:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#0
	pop	de
	call	.eq
	ld	a,h
	or	l
	j	z,.29
	ld	hl,#4	;4(ix)
	add	hl,sp
	call	.gint
	call	.neg
	j	.28
.29:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#1
	pop	de
	call	.eq
	ld	a,h
	or	l
	j	z,.30
	ld	hl,#4	;4(ix)
	add	hl,sp
	call	.gint
	call	.com
	j	.28
.30:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#2
	pop	de
	call	.eq
	ld	a,h
	or	l
	j	z,.31
	ld	hl,#4	;4(ix)
	add	hl,sp
	call	.gint
	call	.lneg
	j	.28
.31:
	ld	hl,#4	;4(ix)
	add	hl,sp
	call	.gint
	call	.lneg
	call	.lneg
	j	.28
.28:
	ret
exttext:
	ld	hl,#.0+0
	j	.32
.32:
	ret
	.area	_DATA
.0:	.db	46,103,99,104,97,114,59,46
	.db	49,32,36,43,53,32,35,52
	.db	50,0
	.area	_BSS
	.globl	etext
	.globl	edata
	.globl	extpair
	.globl	extbyte
	.globl	extword
	.globl	extread
	.globl	extwrite
	.globl	extcall
	.globl	ts_cb
	.globl	extind
	.globl	extarith
	.globl	extcmp
	.globl	extunary
	.globl	exttext

;0 error(s) in compilation
;	literal pool:18
;	global pool:196
;	Macro pool:36
