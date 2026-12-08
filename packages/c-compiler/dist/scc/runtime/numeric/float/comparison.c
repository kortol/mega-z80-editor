#include "internal.h"
int mz80_f32_v1_truth(const char *value) {
    return ((value[3]&127)|value[2]|value[1]|value[0])!=0;
}
int mz80_f32_v1_compare(const char *left, const char *right, int operation) {
    int order;int i;int sa;int sb;
    if(mz80_f32_kind(left)==3 || mz80_f32_kind(right)==3) return operation==1;
    order=0;sa=left[3]>>7;sb=right[3]>>7;
    if(!mz80_f32_v1_truth(left) && !mz80_f32_v1_truth(right)) order=0;
    else if(sa!=sb) {if(sa) order=-1;else order=1;}
    else {
        for(i=3;i>=0;i--) {
            if(left[i]<right[i]) {order=-1;break;}
            if(left[i]>right[i]) {order=1;break;}
        }
        if(sa) order= -order;
    }
    if(operation==0) return order==0;
    if(operation==1) return order!=0;
    if(operation==2) return order<0;
    if(operation==3) return order<=0;
    if(operation==4) return order>0;
    return order>=0;
}
