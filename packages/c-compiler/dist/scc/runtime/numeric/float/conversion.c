#include "internal.h"
int mz80_f32_v1_from_uint(char *out, int value) {
    char magnitude[2];
    magnitude[0]=value&255;magnitude[1]=(value>>8)&255;
    return mz80_f32_pack(out,magnitude,2,0,0,0);
}
int mz80_f32_v1_to_uint(const char *value) {
    char magnitude[4];int scale;int highest;int i;int result;
    if(mz80_f32_kind(value)>1) return -1;
    scale=mz80_f32_unpack(magnitude,value);highest=31;
    while(highest>=0 && !mz80_f32_bit(magnitude,4,highest)) highest--;
    if(highest+scale>15) return -1;
    result=0;
    for(i=0;i<16;i++) if(mz80_f32_bit(magnitude,4,i-scale)) result=result|(1<<i);
    if((value[3]>>7) && result) return -1;
    return result;
}
int mz80_f32_v1_from_int(char *out, int value) {
    char magnitude[2];int sign;int carry;int next;int i;
    sign=value<0;magnitude[0]=value&255;magnitude[1]=(value>>8)&255;
    if(sign) {
        carry=1;
        for(i=0;i<2;i++) {next=255-magnitude[i]+carry;magnitude[i]=next&255;carry=next>>8;}
    }
    return mz80_f32_pack(out,magnitude,2,0,sign,0);
}
int mz80_f32_v1_to_int(const char *value) {
    char magnitude[4];int scale;int highest;int i;int result;int negative;
    if(mz80_f32_kind(value)>1) return -32768;
    scale=mz80_f32_unpack(magnitude,value);negative=value[3]>>7;
    highest=31;
    while(highest>=0 && !mz80_f32_bit(magnitude,4,highest)) highest--;
    if(highest+scale>15) return -32768;
    result=0;
    for(i=0;i<15;i++) if(mz80_f32_bit(magnitude,4,i-scale)) result=result|(1<<i);
    if(mz80_f32_bit(magnitude,4,15-scale)) {
        if(negative && !result) return -32768;
        return -32768;
    }
    if(negative) return -result;
    return result;
}
