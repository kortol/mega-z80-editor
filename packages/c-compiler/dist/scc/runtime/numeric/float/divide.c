#include "internal.h"
int mz80_f32_v1_div(char *out, const char *left, const char *right) {
    char a[4];char b[4];char quotient[4];int ea;int eb;int i;
    if(mz80_f32_special(out,left,right,3)) return 0;
    ea=mz80_f32_unpack(a,left);eb=mz80_f32_unpack(b,right);
    while(!(a[2]&128)) {mz80_f32_shift(a,4);ea--;}
    while(!(b[2]&128)) {mz80_f32_shift(b,4);eb--;}
    mz80_f32_zero(quotient,4);
    for(i=27;i>=0;i--) {
        if(mz80_f32_order(a,b,4)>=0) {mz80_f32_difference(a,a,b,4);mz80_f32_set(quotient,i);}
        if(i) mz80_f32_shift(a,4);
    }
    return mz80_f32_pack(out,quotient,4,ea-eb-27,(left[3]^right[3])>>7,mz80_f32_any(a,4));
}
