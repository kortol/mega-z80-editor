; 16 KiB plain MSX cartridge. No RAM injection or replacement of the BIOS.
        ORG 0x4000
        DB "AB"
        DW START
        DW 0,0,0
        DS 6

START:
        DI
        LD A,40
        LD (0xF3AE),A
        LD A,15
        LD (0xF3E9),A     ; FORCLR: white
        LD A,4
        LD (0xF3EA),A     ; BAKCLR: blue
        LD (0xF3EB),A     ; BDRCLR: blue
        CALL 0x006C       ; INITXT: SCREEN 0
        XOR A
        CALL 0x00C3       ; CLS
        CALL 0x0044       ; ENASCR: cartridge init starts with the display off
        LD HL,MESSAGE
PRINT:
        LD A,(HL)
        OR A
        JR Z,DONE
        CALL 0x00A2       ; CHPUT
        INC HL
        JR PRINT
DONE:
        LD A,1
        LD (0xC000),A     ; Debug completion marker in RAM
        EI
WAIT:
        HALT
        JR WAIT
MESSAGE:
        DB "Hello from MZ80 ROM!",13,10
        DB "openMSX ROM debug demo",13,10,0
        END
