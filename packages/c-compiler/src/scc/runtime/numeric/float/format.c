#include "internal.h"

/* Exact rational decimal digit extraction, followed by one decimal
 * nearest-even rounding to nine significant digits. No shared workspace. */
int mz80_f32_v1_format(char *out, int capacity, const char *value) {
    char numerator[F32_DECIMAL_BYTES];char denominator[F32_DECIMAL_BYTES];
    char digits[10];char result[16];
    int kind;int negative;int size;int scale;int exponent;int i;int digit;int tail;int tens;
    if(!out || !value || capacity<0) return MZ80_NUM_INVALID;
    kind=mz80_f32_kind(value);negative=value[3]>>7;size=0;
    if(negative && kind!=3) {result[size]=45;size++;}
    if(!kind) {result[size]=48;size++;}
    else if(kind==2) {result[size]=105;result[size+1]=110;result[size+2]=102;size=size+3;}
    else if(kind==3) {result[size]=110;result[size+1]=97;result[size+2]=110;size=size+3;}
    else {
        mz80_f32_zero(numerator,F32_DECIMAL_BYTES);
        mz80_f32_zero(denominator,F32_DECIMAL_BYTES);denominator[0]=1;
        scale=mz80_f32_unpack(numerator,value);
        while(scale>0) {mz80_f32_shift(numerator,F32_DECIMAL_BYTES);scale--;}
        while(scale<0) {mz80_f32_shift(denominator,F32_DECIMAL_BYTES);scale++;}
        exponent=0;
        while(mz80_f32_order(numerator,denominator,F32_DECIMAL_BYTES)<0) {
            mz80_f32_decimal_mul(numerator,10,0);exponent--;
        }
        /* Normalize by growing the denominator until the next decimal power
         * exceeds the numerator, then undo that step via digit extraction. */
        while(1) {
            digit=0;
            /* Compare numerator against ten times denominator without a third
             * large buffer: count quotient up to ten, then restore it. */
            while(digit<10 && mz80_f32_order(numerator,denominator,F32_DECIMAL_BYTES)>=0) {
                mz80_f32_difference(numerator,numerator,denominator,F32_DECIMAL_BYTES);digit++;
            }
            for(i=0;i<digit;i++) mz80_f32_sum(numerator,numerator,denominator,F32_DECIMAL_BYTES);
            if(digit<10) break;
            mz80_f32_decimal_mul(denominator,10,0);exponent++;
        }
        for(i=0;i<10;i++) {
            digit=0;
            while(mz80_f32_order(numerator,denominator,F32_DECIMAL_BYTES)>=0) {
                mz80_f32_difference(numerator,numerator,denominator,F32_DECIMAL_BYTES);digit++;
            }
            digits[i]=digit;
            if(i<9) mz80_f32_decimal_mul(numerator,10,0);
        }
        tail=mz80_f32_any(numerator,F32_DECIMAL_BYTES);
        if(digits[9]>5 || (digits[9]==5 && (tail || (digits[8]&1)))) {
            i=8;
            while(i>=0 && digits[i]==9) {digits[i]=0;i--;}
            if(i<0) {digits[0]=1;exponent++;}
            else digits[i]=digits[i]+1;
        }
        result[size]=digits[0]+48;result[size+1]=46;size=size+2;
        for(i=1;i<9;i++) {result[size]=digits[i]+48;size++;}
        result[size]=101;size++;
        if(exponent<0) {result[size]=45;exponent= -exponent;}
        else result[size]=43;
        size++;tens=0;
        while(exponent>=10) {exponent=exponent-10;tens++;}
        result[size]=tens+48;result[size+1]=exponent+48;size=size+2;
    }
    if(capacity<=size) return MZ80_NUM_BUFFER;
    result[size]=0;mz80_f32_copy(out,result,size+1);return MZ80_NUM_OK;
}
