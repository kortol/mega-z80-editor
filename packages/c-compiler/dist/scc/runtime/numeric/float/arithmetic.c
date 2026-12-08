#include "internal.h"
int mz80_f32_wide(char *out, const char *in) {
    char mantissa[4];int shift;int i;
    mz80_f32_unpack(mantissa,in);
    shift=mz80_f32_exponent(in);
    if(shift) shift=shift-1;
    mz80_f32_zero(out,40);
    for(i=0;i<24;i++) if(mz80_f32_bit(mantissa,4,i)) mz80_f32_set(out,i+shift);
    return 0;
}
int mz80_f32_addsub(char *out, const char *left, const char *right, int subtract) {
    char a[40];char b[40];int sa;int sb;int order;
    if(mz80_f32_special(out,left,right,subtract)) return 0;
    sa=left[3]>>7;sb=(right[3]>>7)^subtract;
    mz80_f32_wide(a,left);mz80_f32_wide(b,right);
    if(sa==sb) {mz80_f32_sum(a,a,b,40);return mz80_f32_pack(out,a,40,-149,sa,0);}
    order=mz80_f32_order(a,b,40);
    if(order<0) {mz80_f32_difference(b,b,a,40);return mz80_f32_pack(out,b,40,-149,sb,0);}
    mz80_f32_difference(a,a,b,40);
    if(!order) sa=0;
    return mz80_f32_pack(out,a,40,-149,sa,0);
}
int mz80_f32_v1_add(char *out, const char *left, const char *right) {return mz80_f32_addsub(out,left,right,0);}
int mz80_f32_v1_sub(char *out, const char *left, const char *right) {return mz80_f32_addsub(out,left,right,1);}
int mz80_f32_v1_neg(char *out, const char *value) {
    mz80_f32_copy(out,value,4);out[3]=out[3]^128;return 0;
}
