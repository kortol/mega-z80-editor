#include "internal.h"

/* A binary32 midpoint has at most 113 significant decimal digits (an odd
 * 25-bit integer times 5^150). Retaining 128 digits plus a nonzero-tail flag
 * therefore distinguishes every midpoint, including subnormal half ties.
 * Limit input to 4096 bytes, excluding NUL, to bound counters and work. */
int mz80_f32_v1_parse(char *out, const char *input) {
    char numerator[F32_DECIMAL_BYTES];char denominator[F32_DECIMAL_BYTES];char result[4];
    const char *text;
    int length;int negative;int fraction;int point;int digits;int kept;int dropped;
    int sticky;int exponent;int exponentNegative;int digit;int scale;int order;
    if(!out || !input) return MZ80_NUM_INVALID;
    text=input;length=0;
    while(*text) {if(length==4096) return MZ80_NUM_INVALID;length++;text++;}
    text=input;negative=0;
    if(*text==45 || *text==43) {negative=*text==45;text++;}
    mz80_f32_zero(result,4);
    if(negative) result[3]=128;
    if(text[0]==105 && text[1]==110 && text[2]==102 && !text[3]) {
        /* The special spellings are exact: +inf is not accepted. */
        if(*input==43) return MZ80_NUM_INVALID;
        result[2]=128;result[3]=result[3]|127;
        mz80_f32_copy(out,result,4);return MZ80_NUM_OK;
    }
    if(text[0]==110 && text[1]==97 && text[2]==110 && !text[3]) {
        if(*input==43 || *input==45) return MZ80_NUM_INVALID;
        result[2]=192;result[3]=127;
        mz80_f32_copy(out,result,4);return MZ80_NUM_OK;
    }
    if(*text<48 || *text>57) return MZ80_NUM_INVALID;
    mz80_f32_zero(numerator,F32_DECIMAL_BYTES);
    mz80_f32_zero(denominator,F32_DECIMAL_BYTES);denominator[0]=1;
    fraction=0;point=0;digits=0;kept=0;dropped=0;sticky=0;
    while(1) {
        if(*text==46 && !point) {
            point=1;text++;
            if(*text<48 || *text>57) return MZ80_NUM_INVALID;
        }
        if(*text<48 || *text>57) break;
        digit=*text-48;
        if(point) fraction++;
        if(digit || digits) {
            digits++;
            if(kept<128) {mz80_f32_decimal_mul(numerator,10,digit);kept++;}
            else {dropped++;if(digit) sticky=1;}
        }
        text++;
    }
    exponent=0;exponentNegative=0;
    if(*text==101 || *text==69) {
        text++;
        if(*text==45 || *text==43) {exponentNegative=*text==45;text++;}
        if(*text<48 || *text>57) return MZ80_NUM_INVALID;
        while(*text>=48 && *text<=57) {
            if(exponent<10000) {
                if(exponent>=1000) exponent=10000;
                else exponent=(exponent<<3)+(exponent<<1)+*text-48;
            }
            text++;
        }
    }
    if(*text) return MZ80_NUM_INVALID;
    if(exponentNegative) exponent= -exponent;
    if(!digits) {mz80_f32_copy(out,result,4);return MZ80_NUM_OK;}
    scale=exponent-fraction+dropped;
    order=kept+scale-1;
    if(order>38) return MZ80_NUM_OVERFLOW;
    if(order< -46) {mz80_f32_copy(out,result,4);return MZ80_NUM_OK;}
    exponent=scale;
    while(exponent>0) {mz80_f32_decimal_mul(numerator,5,0);exponent--;}
    while(exponent<0) {mz80_f32_decimal_mul(denominator,5,0);exponent++;}
    mz80_f32_decimal_ratio(result,numerator,denominator,scale,negative,sticky);
    if(mz80_f32_exponent(result)==255) return MZ80_NUM_OVERFLOW;
    mz80_f32_copy(out,result,4);return MZ80_NUM_OK;
}
