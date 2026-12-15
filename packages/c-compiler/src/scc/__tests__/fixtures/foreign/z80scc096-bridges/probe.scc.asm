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
extzero:
	ld	hl,#321
	j	.1
.1:
	ret
extshare:
	ld	hl,#extarr
	push	hl
	ld	hl,#0
	add	hl,hl
	pop	de
	add	hl,de
	push	hl
	ld	hl,#4	;2(ix)
	add	hl,sp
	call	.gint
	pop	de
	call	.pint
	ld	hl,#123
	ld	(extdata),hl	;static
	ld	hl,#extdata
	ld	(extptr),hl	;static
	ld	hl,(shared)	;static
	push	hl
	ld	hl,#4	;2(ix)
	add	hl,sp
	call	.gint
	pop	de
	add	hl,de
	ld	(shared),hl	;static
	ld	hl,#cells
	push	hl
	ld	hl,#1
	add	hl,hl
	pop	de
	add	hl,de
	push	hl
	ld	hl,#4	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#1
	pop	de
	add	hl,de
	pop	de
	call	.pint
	ld	hl,(shared)	;static
	push	hl
	ld	hl,#cells
	push	hl
	ld	hl,#1
	add	hl,hl
	pop	de
	add	hl,de
	call	.gint
	pop	de
	add	hl,de
	j	.2
.2:
	ret
exttw:
	push	bc
	push	bc
	ld	hl,#2	;-2(ix)
	add	hl,sp
	push	hl
	ld	hl,#10	;4(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#10	;2(ix)
	add	hl,sp
	call	.gint
	ex	(sp),hl
	push	hl
	ld	a,#1
	ld	hl,#$+5
	ex	(sp),hl
	jp	(hl)
	pop	bc
	pop	de
	call	.pint
	ld	hl,#0	;-4(ix)
	add	hl,sp
	push	hl
	ld	hl,#10	;4(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#10	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#1
	pop	de
	add	hl,de
	ex	(sp),hl
	push	hl
	ld	a,#1
	ld	hl,#$+5
	ex	(sp),hl
	jp	(hl)
	pop	bc
	pop	de
	call	.pint
	ld	hl,#2	;-2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#2	;-4(ix)
	add	hl,sp
	call	.gint
	pop	de
	add	hl,de
	j	.3
.3:
	pop	bc
	pop	bc
	ret
extplus:
	ld	hl,#2	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#3
	pop	de
	add	hl,de
	j	.4
.4:
	ret
extfin:
	ld	hl,#4	;4(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	hl,#4	;2(ix)
	add	hl,sp
	call	.gint
	push	hl
	ld	a,#2
	call	ts_fun
	pop	bc
	pop	bc
	j	.5
.5:
	ret
extpeek:
	ld	hl,#511
	push	hl
	ld	a,#1
	call	ts_cb
	pop	bc
	j	.6
.6:
	ret
	.area	_DATA
	.area	_BSS
	.globl	etext
	.globl	edata
	.globl	shared
	.globl	cells
	.globl	extdata
extdata:	.ds	2
	.globl	extarr
extarr:	.ds	6
	.globl	extptr
extptr:	.ds	2
	.globl	extzero
	.globl	extshare
	.globl	exttw
	.globl	extplus
	.globl	extfin
	.globl	ts_fun
	.globl	extpeek
	.globl	ts_cb

;0 error(s) in compilation
;	literal pool:0
;	global pool:210
;	Macro pool:36
