#include "internal.h"
int mz80_f32_v1_mul(char *out, const char *left, const char *right) {
    char a[6];char b[4];char result[6];int ea;int eb;int i;
    if(mz80_f32_special(out,left,right,2)) return 0;
    mz80_f32_zero(a,6);ea=mz80_f32_unpack(a,left);eb=mz80_f32_unpack(b,right);
    mz80_f32_zero(result,6);
    for(i=0;i<24;i++) {
        if(mz80_f32_bit(b,4,i)) mz80_f32_sum(result,result,a,6);
        mz80_f32_shift(a,6);
    }
    return mz80_f32_pack(out,result,6,ea+eb,(left[3]^right[3])>>7,0);
}
