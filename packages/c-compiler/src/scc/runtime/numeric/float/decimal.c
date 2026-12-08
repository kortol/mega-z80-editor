#include "internal.h"

/* All callers use factor 5 or 10; the largest intermediate is 2559. */
int mz80_f32_decimal_mul(char *value, int factor, int add) {
    int i;int carry;int next;
    carry=add;
    for(i=0;i<F32_DECIMAL_BYTES;i++) {
        next=(value[i]<<2)+value[i];
        if(factor==10) next=next+next;
        next=next+carry;value[i]=next&255;carry=next>>8;
    }
    return carry;
}
int mz80_f32_decimal_high(const char *value) {
    int bit;
    bit=(F32_DECIMAL_BYTES<<3)-1;
    while(bit>=0 && !mz80_f32_bit(value,F32_DECIMAL_BYTES,bit)) bit--;
    return bit;
}
/* Destructive exact rational conversion. Keep 28 quotient bits and a sticky
 * remainder, so pack can perform a single binary nearest-even rounding. */
int mz80_f32_decimal_ratio(char *out, char *numerator, char *denominator, int scale, int negative, int sticky) {
    char quotient[4];
    int delta;int shifts;int i;
    delta=mz80_f32_decimal_high(numerator)-mz80_f32_decimal_high(denominator);
    shifts=delta;
    while(shifts>0) {mz80_f32_shift(denominator,F32_DECIMAL_BYTES);shifts--;}
    while(shifts<0) {mz80_f32_shift(numerator,F32_DECIMAL_BYTES);shifts++;}
    mz80_f32_zero(quotient,4);
    for(i=0;i<28;i++) {
        mz80_f32_shift(quotient,4);
        if(mz80_f32_order(numerator,denominator,F32_DECIMAL_BYTES)>=0) {
            mz80_f32_difference(numerator,numerator,denominator,F32_DECIMAL_BYTES);
            quotient[0]=quotient[0]|1;
        }
        if(i<27) mz80_f32_shift(numerator,F32_DECIMAL_BYTES);
    }
    return mz80_f32_pack(out,quotient,4,scale+delta-27,negative,sticky || mz80_f32_any(numerator,F32_DECIMAL_BYTES));
}
