/* ABI transports 16 bits; accepted count/width/total bytes remain <=32767. */
int mz80_search_valid(int count, int width) {
    int remaining;int factor;int total;
    if(count<=0 || width<=0) return 0;
    remaining=count;factor=width;total=0;
    while(remaining) {
        if(remaining&1) {if(factor>32767-total) return 0;total=total+factor;}
        remaining=remaining>>1;
        if(remaining) {if(factor>16383) return 0;factor=factor+factor;}
    }
    return 1;
}
char *mz80_search_at(char *base, int index, int width) {
    int remaining;int factor;int offset;
    remaining=index;factor=width;offset=0;
    while(remaining) {
        if(remaining&1) offset=offset+factor;
        remaining=remaining>>1;
        if(remaining) factor=factor+factor;
    }
    return base+offset;
}
void qsort(void *base, int count, int width, int (*compare)(const void *, const void *)) {
    int gap;int i;int position;int bytes;char temporary;char *left;char *right;
    if(count<=1 || width<=0) return;
    if(!mz80_search_valid(count,width)) return;
    gap=count>>1;
    while(gap) {
        i=gap;
        while(i<count) {
            position=i;
            while(position>=gap) {
                left=mz80_search_at(base,position-gap,width);
                right=mz80_search_at(base,position,width);
                if(compare(left,right)<=0) break;
                bytes=width;
                while(bytes) {
                    temporary=*left;*left=*right;*right=temporary;
                    left++;right++;bytes--;
                }
                position=position-gap;
            }
            i++;
        }
        gap=gap>>1;
    }
    return;
}
void *bsearch(const void *key, const void *base, int count, int width, int (*compare)(const void *, const void *)) {
    int low;int high;int middle;int order;char *item;
    if(count<=0 || width<=0) return 0;
    if(!mz80_search_valid(count,width)) return 0;
    low=0;high=count;
    while(low<high) {
        middle=low+((high-low)>>1);
        item=mz80_search_at(base,middle,width);
        order=compare(key,item);
        if(order<0) high=middle;
        else if(order>0) low=middle+1;
        else return item;
    }
    return 0;
}
