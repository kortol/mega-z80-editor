#include "internal.h"

int mz80_f32_zero(char *out, int count) {
    int i;
    for(i=0;i<count;i++) out[i]=0;
    return 0;
}
int mz80_f32_copy(char *out, const char *in, int count) {
    int i;
    for(i=0;i<count;i++) out[i]=in[i];
    return 0;
}
int mz80_f32_any(const char *in, int count) {
    int i;
    for(i=0;i<count;i++) if(in[i]) return 1;
    return 0;
}
int mz80_f32_bit(const char *in, int count, int bit) {
    if(bit<0 || bit>=(count<<3)) return 0;
    return (in[bit>>3]>>(bit&7))&1;
}
int mz80_f32_set(char *out, int bit) {
    out[bit>>3]=out[bit>>3]|(1<<(bit&7));
    return 0;
}
int mz80_f32_shift(char *value, int count) {
    int i;int carry;int next;
    carry=0;
    for(i=0;i<count;i++) {
        next=value[i]+value[i]+carry;
        value[i]=next&255;
        carry=next>>8;
    }
    return carry;
}
int mz80_f32_order(const char *left, const char *right, int count) {
    int i;
    for(i=count-1;i>=0;i--) {
        if(left[i]<right[i]) return -1;
        if(left[i]>right[i]) return 1;
    }
    return 0;
}
int mz80_f32_sum(char *out, const char *left, const char *right, int count) {
    int i;int carry;int next;
    carry=0;
    for(i=0;i<count;i++) {
        next=left[i]+right[i]+carry;
        out[i]=next&255;
        carry=next>>8;
    }
    return carry;
}
int mz80_f32_difference(char *out, const char *left, const char *right, int count) {
    int i;int borrow;int next;
    borrow=0;
    for(i=0;i<count;i++) {
        next=left[i]-right[i]-borrow;
        borrow=next<0;
        out[i]=next&255;
    }
    return borrow;
}
int mz80_f32_exponent(const char *in) {
    return ((in[3]&127)<<1)|(in[2]>>7);
}
/* zero=0, finite nonzero=1, infinity=2, NaN=3. */
int mz80_f32_kind(const char *in) {
    if(mz80_f32_exponent(in)==255) {
        if((in[2]&127)|in[1]|in[0]) return 3;
        return 2;
    }
    if((in[3]&127)|in[2]|in[1]|in[0]) return 1;
    return 0;
}
int mz80_f32_unpack(char *mantissa, const char *in) {
    int exponent;
    exponent=mz80_f32_exponent(in);
    mantissa[0]=in[0];mantissa[1]=in[1];mantissa[2]=in[2]&127;mantissa[3]=0;
    if(exponent) {mantissa[2]=mantissa[2]|128;return exponent-150;}
    return -149;
}
/* Exact integer * 2^scale, with optional positive remainder below bit zero. */
int mz80_f32_pack(char *out, const char *magnitude, int count, int scale, int negative, int sticky) {
    char rounded[4];
    int highest;int power;int shift;int i;int tail;int carry;int next;int exponent;
    highest=(count<<3)-1;
    while(highest>=0 && !mz80_f32_bit(magnitude,count,highest)) highest--;
    mz80_f32_zero(out,4);
    if(negative) out[3]=128;
    if(highest<0) return 0;
    power=highest+scale;
    shift=highest-23;
    if(power< -126) shift= -149-scale;
    mz80_f32_zero(rounded,4);
    for(i=0;i<24;i++) if(mz80_f32_bit(magnitude,count,i+shift)) mz80_f32_set(rounded,i);
    tail=sticky;
    for(i=0;i<shift-1;i++) if(mz80_f32_bit(magnitude,count,i)) tail=1;
    if(mz80_f32_bit(magnitude,count,shift-1) && (tail || (rounded[0]&1))) {
        carry=1;
        for(i=0;i<4;i++) {
            next=rounded[i]+carry;rounded[i]=next&255;carry=next>>8;
        }
    }
    if(rounded[3]) {
        rounded[0]=(rounded[0]>>1)|((rounded[1]&1)<<7);
        rounded[1]=(rounded[1]>>1)|((rounded[2]&1)<<7);
        rounded[2]=(rounded[2]>>1)|128;
        power++;
    }
    if(power>127) {out[2]=128;out[3]=out[3]|127;return 0;}
    exponent=0;
    if(rounded[2]&128) {
        if(power< -126) exponent=1;
        else exponent=power+127;
    }
    out[0]=rounded[0];out[1]=rounded[1];
    out[2]=(rounded[2]&127)|((exponent&1)<<7);
    out[3]=out[3]|(exponent>>1);
    return 0;
}
int mz80_f32_special(char *out, const char *left, const char *right, int operation) {
    int a;int b;int sa;int sb;int sign;int nan;int infinity;int zero;
    a=mz80_f32_kind(left);b=mz80_f32_kind(right);
    sa=(left[3]>>7);sb=(right[3]>>7);
    if(operation==1) sb=sb^1;
    sign=sa^sb;nan=(a==3 || b==3);infinity=0;zero=0;
    if(operation<2) {
        if(a==2 && b==2 && sa!=sb) nan=1;
        else if(a==2 || b==2) {infinity=1;if(a==2) sign=sa;else sign=sb;}
        if(!a && !b) {zero=1;sign=sa&&sb;}
    } else if(operation==2) {
        if((a==2 && !b) || (b==2 && !a)) nan=1;
        else if(a==2 || b==2) infinity=1;
        else if(!a || !b) zero=1;
    } else {
        if((a==2 && b==2) || (!a && !b)) nan=1;
        else if(a==2 || !b) infinity=1;
        else if(!a || b==2) zero=1;
    }
    if(!nan && !infinity && !zero) return 0;
    mz80_f32_zero(out,4);
    if(nan) {out[2]=192;out[3]=127;return 1;}
    if(sign) out[3]=128;
    if(infinity) {out[2]=128;out[3]=out[3]|127;}
    return 1;
}
