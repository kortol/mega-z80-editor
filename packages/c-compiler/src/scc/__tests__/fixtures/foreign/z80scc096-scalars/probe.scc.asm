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
scpair:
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
scbyte:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gchar
	j	.2
.2:
	ret
scword:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	j	.3
.3:
	ret
scread:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	call	.gint
	j	.4
.4:
	ret
scwrite:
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
scset:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	ld	(scdata),hl	;static
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#1
	pop	de
	add	hl,de
	ld	(shared),hl	;static
	ld	hl,(shared)	;static
	j	.6
.6:
	ret
	.area	_DATA
	.area	_BSS
	.globl	etext
	.globl	edata
	.globl	shared
	.globl	scdata
scdata:	.ds	2
	.globl	scpair
	.globl	scbyte
	.globl	scword
	.globl	scread
	.globl	scwrite
	.globl	scset

;0 error(s) in compilation
;	literal pool:0
;	global pool:140
;	Macro pool:36
