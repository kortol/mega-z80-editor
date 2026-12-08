import { executeNumeric } from './support/numericExecution';

const smash=`.globl smash
.area _CODE
smash:
ld bc,#4660
ld de,#22136
ld ix,#43690
ld iy,#21845
ld a,#255
ld hl,#0
ret`;
const compare=`int calls;int cmp(const void *a,const void *b){int result;result=*(int *)a-*(int *)b;calls=calls+1;smash();return result;}`;
test.each(['cpm','raw'] as const)('sort/search execute with caller-clobbered registers / %s',platform=>{
 const result=executeNumeric(`#include <stdlib.h>
int values[8]={5,-2,5,0,3,-8,9,1};int key=3;int missing=7;int *found;int *absent;
${compare}
int main(){qsort(values,8,2,&cmp);found=bsearch(&key,values,8,2,&cmp);absent=bsearch(&missing,values,8,2,&cmp);return 0;}`,'ts-internal',{platform,profile:'full'},false,smash);
 expect(result.bytes('values',16)).toEqual([-8,-2,0,1,3,5,5,9].flatMap(v=>[v&255,(v>>8)&255]));
 expect(result.integer('absent')).toBe(0);expect(result.integer('found')).not.toBe(0);expect(result.integer('calls')).toBeGreaterThan(0);
 expect(result.map).not.toMatch(/MALLOC|MZ80_HEAP_INIT/);
});
test('empty and zero-width do not access null base/comparator',()=>{
 const result=executeNumeric(`#include <stdlib.h>
void *first;void *second;int main(){qsort(0,0,2,0);qsort(0,8,0,0);first=bsearch(0,0,0,2,0);second=bsearch(0,0,8,0,0);return 0;}`,'ts-internal',{platform:'cpm',profile:'full'});
 expect(result.integer('first')).toBe(0);expect(result.integer('second')).toBe(0);
});
test('comparator may return any negative/positive int16 value',()=>{
 const result=executeNumeric(`#include <stdlib.h>
int values[3]={3,1,2};int cmp(const void *a,const void *b){int delta;delta=*(int *)a-*(int *)b;if(delta&32768)return -32768;if(delta)return 32767;return 0;}
int key=2;int *found;int value;int main(){qsort(values,3,2,&cmp);found=bsearch(&key,values,3,2,&cmp);value=*found;return 0;}`,'ts-internal',{platform:'cpm',profile:'full'});
 expect(result.bytes('values',6)).toEqual([1,0,2,0,3,0]);expect(result.integer('value')).toBe(2);
});
test('independent source-runtime search',()=>{
 const result=executeNumeric(`#include <stdlib.h>
int values[3]={3,1,2};int cmp(const void *a,const void *b){return *(int *)a-*(int *)b;}int main(){qsort(values,3,2,&cmp);return 0;}`,'ts-internal',{platform:'cpm',profile:'full'},true);
 expect(result.bytes('values',6)).toEqual([1,0,2,0,3,0]);
});
test('static-frame callback library is rejected',()=>{
 expect(()=>executeNumeric('int main(){qsort(0,0,0,0);return 0;}','ts-static-frame',{platform:'cpm',profile:'full'})).toThrow(/ts-static-frame/);
});
test('packed unaligned records retain every payload byte',()=>{
 const result=executeNumeric(`#include <stdlib.h>
struct Record{char tag;int key;};struct Record rows[3]={{65,3},{66,-2},{67,1}};int key=1;struct Record *found;
int cmp(const void *a,const void *b){struct Record *left;struct Record *right;left=a;right=b;return left->key-right->key;}
int lookup(const void *a,const void *b){struct Record *row;row=b;return *(int *)a-row->key;}
int main(){qsort(rows,3,sizeof(struct Record),&cmp);found=bsearch(&key,rows,3,sizeof(struct Record),&lookup);return 0;}`,'ts-internal',{platform:'cpm',profile:'full'});
 expect(result.bytes('rows',9)).toEqual([66,254,255,67,1,0,65,3,0]);expect(result.integer('found')).not.toBe(0);
});
test('comparator can reenter qsort on another array',()=>{
 const result=executeNumeric(`#include <stdlib.h>
int values[4]={4,1,3,2};int nested[3]={8,6,7};int active;
int simple(const void *a,const void *b){return *(int *)a-*(int *)b;}
int cmp(const void *a,const void *b){if(active) return simple(a,b);active=1;qsort(nested,3,2,&simple);active=0;return simple(a,b);}
int main(){qsort(values,4,2,&cmp);return 0;}`,'ts-internal',{platform:'cpm',profile:'full'});
 expect(result.bytes('values',8)).toEqual([1,0,2,0,3,0,4,0]);expect(result.bytes('nested',6)).toEqual([6,0,7,0,8,0]);
});
test('bsearch first/last/duplicate and missing boundaries',()=>{
 const keys=[-10,-3,0,2,9,10];
 const result=executeNumeric(`#include <stdlib.h>
int values[6]={-3,0,2,2,2,9};int keys[6]={${keys.join(',')}};int results[6];int *found;
int cmp(const void *a,const void *b){return *(int *)a-*(int *)b;}
int main(){${keys.map((_,i)=>`found=bsearch(&keys[${i}],values,6,2,&cmp);if(found)results[${i}]=*found;else results[${i}]=999;`).join('')}return 0;}`,'ts-internal',{platform:'cpm',profile:'full'});
 expect(result.bytes('results',12)).toEqual([999,-3,0,2,9,999].flatMap(v=>[v&255,(v>>8)&255]));
});
test.each([[],[7],[1,1,1,1],[1,2,3,4],[9,8,7,6],Array.from({length:48},(_,i)=>(i*37+11)%101)].map(values=>({values})))('sort corpus %j',({values})=>{
 const actual=values.length?values:[0];
 const result=executeNumeric(`#include <stdlib.h>
int values[${actual.length}]={${actual.join(',')}};int cmp(const void *a,const void *b){return *(int *)a-*(int *)b;}
int main(){qsort(values,${values.length},2,&cmp);return 0;}`,'ts-internal',{platform:'cpm',profile:'full'});
 expect(result.bytes('values',actual.length*2)).toEqual([...actual].sort((a,b)=>a-b).flatMap(v=>[v,0]));
});
