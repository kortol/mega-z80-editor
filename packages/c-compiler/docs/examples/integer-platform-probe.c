/* C1 platform/pack consumer. Feature macros come from the selected runtime. */
#include <stdio.h>
#include <stddef.h>
#ifdef MZ80_RUNTIME_FULL
#include <stdlib.h>
#include <string.h>
#include <mz80.h>
char arena[256];
char text[8];
#endif
#ifdef MZ80_INTEGER_C89_16
volatile unsigned int maximum=65535U;
volatile unsigned int high=32768U;
volatile signed char negative=255;
unsigned int results[8];
unsigned int folded=65535U/2U;
struct Record{char tag;unsigned short word;signed char byte;};
struct Record record={65,65535U,255};
unsigned short rows[1][2][2]={{{1,2},{32768U,65535U}}};
unsigned short *leaf=&rows[0][1][1];
unsigned int *folded_address=&folded;
unsigned int identity(unsigned int value){return value;}
#else
volatile int maximum=-1;
volatile int high=-32768;
volatile int negative=-1;
int results[8];
int folded=32767/2;
struct Record{char tag;int word;char byte;};
struct Record record={65,-1,255};
int rows[1][2][2]={{{1,2},{-32768,-1}}};
int *leaf=&maximum;
int *folded_address=&folded;
int identity(int value){return value;}
#endif
int completed;
int calls;
size_t length;
#ifdef MZ80_FEATURE_FIXED
#include <mz80_fixed.h>
mz80_q16_16 fixed_value;
#endif
#ifdef MZ80_FEATURE_BCD
#include <mz80_bcd.h>
mz80_bcd bcd_value;
#endif
#ifdef MZ80_FEATURE_FLOAT
#include <mz80_float.h>
float floating;
float float_identity(float value){return value;}
#endif
int main(void){
    int integer;
#ifdef MZ80_RUNTIME_FULL
    char *block;
#endif
    if(completed || calls || record.tag!=65 || record.word!=maximum || *leaf!=maximum || rows[0][1][1]!=maximum) return 1;
    calls++;
#ifdef MZ80_INTEGER_C89_16
    results[0]=maximum/2;
    results[1]=high>>15;
#else
    /* The legacy profile keeps its original external shift/division helpers.
     * Baseline transport/addition must not acquire C1's private helpers. */
    results[0]=maximum+1;
    results[1]=high;
#endif
    results[2]=negative+1;
    results[3]=identity(maximum);
    results[4]=record.byte;
    results[5]=sizeof(struct Record);
    results[6]=*folded_address;
    results[7]=(rows[0][0][0]+=2);
#ifdef MZ80_INTEGER_C89_16
    if(results[0]!=32767U || results[1]!=1U || results[2]!=0U || results[3]!=65535U || results[4]!=65535U || results[5]!=4U || results[6]!=32767U || results[7]!=3U) return 2;
    if(!(sizeof(char)<-1) || negative<1U || folded!=32767U) return 3;
#else
    if(results[0]!=0 || results[1]!=-32768 || results[2]!=0 || results[3]!=-1 || results[4]!=255 || results[5]!=4 || results[6]!=16383 || results[7]!=3) return 2;
#endif
#ifdef MZ80_FEATURE_FLOAT
#ifdef MZ80_INTEGER_C89_16
    floating=float_identity(maximum);
    if(floating!=65535.0f || (unsigned int)floating!=maximum) return 4;
#else
    floating=float_identity(123);
    if(floating!=123.0f || (int)floating!=123) return 4;
#endif
#endif
#ifdef MZ80_FEATURE_FIXED
    if(mz80_q16_from_int(&fixed_value,123)) return 5;
    if(mz80_q16_to_int(&integer,&fixed_value) || integer!=123) return 5;
#endif
#ifdef MZ80_FEATURE_BCD
    if(mz80_bcd_from_int(&bcd_value,123)) return 6;
    if(mz80_bcd_to_int(&integer,&bcd_value) || integer!=123) return 6;
#endif
#ifdef MZ80_RUNTIME_FULL
#ifndef MZ80_C1_STARTUP_HEAP
    if(!mz80_heap_init(arena,sizeof arena)) return 7;
#endif
    block=calloc(2,4);
    if(!block || block[0]) return 7;
    block[0]=65;
    block=realloc(block,16);
    if(!block || block[0]!=65) return 7;
    free(block);
    if(!mz80_heap_check()) return 7;
    memcpy(text,"C1OK",5);
    length=strlen(text);
    if(length!=4 || memcmp(text,"C1OK",5)) return 8;
#else
    length=4;
#endif
    completed=1;
    puts("C1OK");
    return 0;
}
