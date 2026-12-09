import {executeNumeric,NumericAbi} from './support/numericExecution';
import {float32FromUint,float32ToUint} from '../float32';
import {parseProgram} from '../tsFrontendParser';
import {analyzeProgram} from '../tsFrontendSemantic';
import {lowerSourceProgram} from '../tsFrontendLowering';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createLogger,link,Z80DebugCore} from '@mz80/core';
import {TsSccCompilerAdapter} from '../tsCompilerAdapter';
import {getBundledRuntimeArtifacts} from '../runtimeArtifacts';
import {validateTsAbiLinkInputs} from '../abiLinkCheck';

const abis:NumericAbi[]=['ts-internal','ts-static-frame'];
const run=(source:string,abi:NumericAbi,float=false)=>executeNumeric(source,abi,{platform:'cpm',profile:'full',features:float?['float']:[]},false,undefined,'c89-16');
const word=(result:ReturnType<typeof run>,name:string,value:number)=>expect(result.bytes(name,2)).toEqual([value&255,(value>>>8)&255]);
const floatBits=(value:number)=>{const data=new DataView(new ArrayBuffer(4));data.setFloat32(0,value,true);return data.getUint32(0,true);};

test('uint16 binary32 host conversion agrees with the independent IEEE oracle exhaustively',()=>{
 for(let value=0;value<65536;value++){
  if(float32FromUint(value)!==floatBits(value)||float32ToUint(floatBits(value))!==value)throw new Error(`uint16 conversion ${value}`);
 }
 for(const value of [NaN,Infinity,-Infinity,-1,-32768,65536,1e20])expect(float32ToUint(floatBits(value))).toBe(65535);
 for(const value of [-0.75,0.75,32768.75,65535.75])expect(float32ToUint(floatBits(value))).toBe(Math.trunc(value)&65535);
});

test.each(abis)('unsigned float transport, folding and mixed arithmetic / %s',abi=>{
 const values=[0,1,127,128,255,256,32767,32768,65534,65535];
 const source=values.map((v,i)=>`unsigned int input${i}=${v}U;float float${i};unsigned int result${i};float folded${i}=${v}U;`).join('')+`
 signed char negative=-1;float signedFloat;float mixed;float conditional;float update=1.0f;
 unsigned int quotient;unsigned int calls;unsigned int target=65535U;unsigned int old;unsigned int next;
 unsigned int *address(){calls++;return &target;}float identity(float value){return value;}
 unsigned int take(float value){return value;}int comparison;int sizeofComparison;
 int main(){`+values.map((_,i)=>`float${i}=input${i};result${i}=float${i};`).join('')+`
 signedFloat=negative;mixed=input9+1.0f;conditional=1?input9:0.0f;update+=input9;
 quotient=take(identity(input9));comparison=input9>32768.0f;sizeofComparison=sizeof(char)<-1;
 old=(*address()+=0.75f);next=target;return 0;}`;
 const result=run(source,abi,true);
 values.forEach((value,i)=>{word(result,`result${i}`,value);const bytes=Array.from({length:4},(_,n)=>(floatBits(value)>>>n*8)&255);expect(result.bytes(`float${i}`,4)).toEqual(bytes);expect(result.bytes(`folded${i}`,4)).toEqual(bytes);});
 for(const [name,value] of [['mixed',65536],['conditional',65535],['update',65536],['signedFloat',-1]] as const)expect(result.bytes(name,4)).toEqual(Array.from({length:4},(_,i)=>(floatBits(value)>>>i*8)&255));
 for(const [name,value] of [['quotient',65535],['comparison',1],['sizeofComparison',1],['calls',1],['old',65535],['next',65535]] as const)word(result,name,value);
});

test.each(abis)('float narrowing, all seven integer types, runtime and static storage / %s',abi=>{
 const types=['char','signed char','unsigned char','short','unsigned short','int','unsigned int'];
 const inputs=[-1.75,127.75,128.75,255.75,256.75,32767.75,32768.75,65535.75,65536];
 const expected=(type:string,value:number)=>{const unsigned=type==='char'||type.startsWith('unsigned');const truncated=Math.trunc(value);const converted=unsigned?(truncated<0||truncated>65535?65535:truncated):(truncated < -32768||truncated>32767?-32768:truncated);return type==='signed char'?((converted&255)^128)-128:type.includes('char')?converted&255:converted;};
 const result=run(inputs.map((v,i)=>`float input${i}=${v.toFixed(2)}f;`).join('')+types.flatMap((type,t)=>inputs.map((v,i)=>`${type} folded${t}_${i}=(${type})${v.toFixed(2)}f;unsigned int actual${t}_${i};`)).join('')+'int main(){'+types.flatMap((type,t)=>inputs.map((_,i)=>`actual${t}_${i}=(${type})input${i};`)).join('')+'return 0;}',abi,true);
 types.forEach((type,t)=>inputs.forEach((v,i)=>{const value=expected(type,v);word(result,`actual${t}_${i}`,value);expect(result.bytes(`folded${t}_${i}`,type.includes('char')?1:2)).toEqual(type.includes('char')?[value&255]:[value&255,(value>>>8)&255]);}));
});

test.each(abis)('float compound assignments convert all seven destination types / %s',abi=>{
 const types=['char','signed char','unsigned char','short','unsigned short','int','unsigned int'];
 const result=run(types.map((type,i)=>`${type} value${i}=65535U;unsigned int result${i};`).join('')+'int main(){'+types.map((_,i)=>`result${i}=(value${i}/=2.0f);`).join('')+'return 0;}',abi,true);
 [127,0,127,0,32767,0,32767].forEach((value,i)=>word(result,`result${i}`,value));
});

test.each(abis)('size_t, string and heap native bridges / %s',abi=>{
 const result=run(`#include <stddef.h>
 #include <string.h>
 #include <stdlib.h>
 #include <mz80.h>
 char buffer[24];char arena[256];size_t size=65535U;size_t length;int compare;int high;int zero;int failed;int retained;
 int main(){memset(buffer,65,4U);memcpy(buffer+4,"BC",3U);memmove(buffer+1,buffer,4U);length=strlen(buffer);compare=strncmp("A","B",size)<0;high=size>32767;zero=sizeof(size_t)==2U;
 mz80_heap_init(arena,sizeof arena);failed=malloc(32768U)==0&&calloc(65535U,2U)==0;retained=strxfrm(buffer,"ok",65535U)==2U;return 0;}`,abi);
 word(result,'length',6);for(const name of ['compare','high','zero','failed','retained'])word(result,name,1);
 expect(result.bytes('buffer',3)).toEqual([111,107,0]);
});

test.each(abis)('full unsigned size counts and byte comparison order / %s',abi=>{
 const result=run(`#include <string.h>
 char storage[32770];char high[2]={255,0};char low[2]={1,0};int filled;int moved;int order;int length;
 int main(){memset(storage,65,32768U);filled=storage[32767]==65;storage[32768U]=0;length=strlen(storage)==32768U;
 memmove(storage+1,storage,32768U);moved=storage[32768U]==65;
 order=strcmp(high,low)>0&&strcmp(low,high)<0&&strncmp(high,low,65535U)>0&&memcmp(high,low,1U)>0&&memcmp(low,high,65535U)<0;return 0;}`,abi);
 for(const name of ['filled','moved','order','length'])word(result,name,1);
});

test.each(abis)('IEEE special values and float updates evaluate their lvalue once / %s',abi=>{
 const result=run(`union Bits{float value;unsigned char bytes[4];};union Bits infinity;union Bits nan;
 float cells[1]={1.0f};unsigned int calls;unsigned int index(){calls++;return 0U;}float old;float next;unsigned int inf;unsigned int invalid;int signedInvalid;int zero;unsigned char narrow;int count;
 int main(){infinity.bytes[2]=128;infinity.bytes[3]=127;nan.bytes[2]=192;nan.bytes[3]=127;
 inf=infinity.value;invalid=nan.value;signedInvalid=infinity.value;zero=(unsigned int)-0.75f;narrow=(unsigned char)nan.value;
 old=cells[index()]++;next=++cells[index()];cells[index()]+=65535U;count=cells[0]==65538.0f;return 0;}`,abi,true);
 for(const [name,value] of [['calls',3],['inf',65535],['invalid',65535],['signedInvalid',32768],['zero',0],['count',1]] as const)word(result,name,value);
 expect(result.bytes('narrow',1)).toEqual([255]);expect(result.bytes('old',4)).toEqual([0,0,128,63]);expect(result.bytes('next',4)).toEqual([0,0,64,64]);
});

test('internal variadic integer promotions, formatted output and indirect calls',()=>{
 const result=run(`#include <stdarg.h>
 #include <stdio.h>
 #include <string.h>
 unsigned int a;unsigned int b;unsigned int c;unsigned int d;unsigned int e;unsigned int f;char buffer[64];int length;
 int collect(int marker,...){va_list ap;va_start(ap,marker);a=va_arg(ap,int);b=va_arg(ap,int);c=va_arg(ap,int);d=va_arg(ap,int);e=va_arg(ap,unsigned int);f=va_arg(ap,unsigned int);va_end(ap);return marker;}
 int (*callback)(int,...)=&collect;
 int main(){callback(0,(char)255,(signed char)255,(unsigned char)255,(short)65535U,(unsigned short)65535U,65535U);sprintf(buffer,"%d %u %x %c",(signed char)255,65535U,32768U,(char)65);puts(buffer);length=strlen(buffer);return 0;}`,'ts-internal');
 [255,65535,255,65535,65535,65535].forEach((value,i)=>word(result,String.fromCharCode(97+i),value));
 expect(result.output).toContain('-1 65535 8000 A');word(result,'length',15);
});

test('search count/width/product capacity and unsigned callback data',()=>{
 const result=run(`#include <stdlib.h>
 unsigned int data[3]={65535U,1U,32768U};unsigned int key=32768U;int found;int calls;int refused;
 int compare(const void *a,const void *b){unsigned int left=*(const unsigned int *)a;unsigned int right=*(const unsigned int *)b;calls++;return (left>right)-(left<right);}
 int main(){qsort(data,3U,sizeof(unsigned int),compare);found=bsearch(&key,data,3U,sizeof(unsigned int),compare)!=0;calls=0;
 qsort(data,32767U,2U,compare);qsort(data,32768U,1U,compare);qsort(data,65535U,1U,compare);
 refused=bsearch(&key,data,32767U,2U,compare)==0&&bsearch(&key,data,1U,32768U,compare)==0;return 0;}`,'ts-internal');
 expect(result.bytes('data',6)).toEqual([1,0,0,128,255,255]);word(result,'found',1);word(result,'calls',0);word(result,'refused',1);
});

const compile=(source:string,abi:NumericAbi='ts-internal')=>lowerSourceProgram(analyzeProgram(parseProgram(source,undefined,{integerModel:'c89-16',floatEnabled:true}),source),'probe',source,undefined,abi);
test.each(['char','signed char','unsigned char','short','unsigned short'])('va_arg rejects an unpromoted %s',type=>expect(()=>compile(`int f(int last,...){char *ap;return va_arg(ap,${type});}int main(){return 0;}`)).toThrow(/promoted/));
test('static frame retains its variadic restriction',()=>expect(()=>compile('int f(int last,...){return 0;}int main(){return f(0,255);}','ts-static-frame')).toThrow(/ts-static-frame.*variadic/));
test.each(['int value;int main(){value%=1.0f;return 0;}','float value;int main(){value&=1;return 0;}','int *value;int main(){value+=1.0f;return 0;}'])('invalid float compound assignment is diagnosed: %s',source=>expect(()=>compile(source)).toThrow(/float|integer/));
test.each(['int f(int marker,...){return 0;}int main(){return f(0,1.0f);}','int f(int marker,...){char *ap;return va_arg(ap,float);}int main(){return 0;}'])('float default promotion remains unsupported: %s',source=>expect(()=>compile(source)).toThrow(/double/));

test('float and unsigned signatures link across translation units and through callbacks',()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-c1-float-tu-'));
 try{
  const sources=['float convert(unsigned int value){return value;}unsigned int restore(float value){return value;}',
   'float convert(unsigned int);unsigned int restore(float);float (*callback)(unsigned int)=&convert;unsigned int result;int main(){result=restore(callback(65535U));return 0;}'];
  const objects=sources.map((source,index)=>{const inputFile=path.join(directory,`part${index}.c`),tempDir=path.join(directory,`part${index}`);fs.writeFileSync(inputFile,source);fs.mkdirSync(tempDir);return new TsSccCompilerAdapter({integerModel:'c89-16'}).compileToRel(createLogger('quiet'),{inputFile,tempDir,runtimeFeatures:['float']}).relFile;});
  const runtime=getBundledRuntimeArtifacts({platform:'cpm',profile:'full',features:['float']});const output=path.join(directory,'probe.com');
  validateTsAbiLinkInputs([runtime.crtRelPath,...objects,...runtime.libraryPaths]);
  link([runtime.crtRelPath,...objects,...runtime.libraryPaths],output,{com:true,orgText:'100H',map:true});
  const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(output),256);core.setEntry(256);expect(core.run(100000000).reason).toBe('BDOS 0: terminate');
  const map=fs.readFileSync(path.join(directory,'probe.map'),'utf8');expect(core.readMemory(parseInt(/^RESULT\s*= \$([0-9a-f]+)/im.exec(map)![1],16),2)).toEqual([255,255]);
  expect(map).toMatch(/__TS_I16_F32_V1_CONVERT/i);expect(map).toMatch(/__TS_I16_F32_V1_RESTORE/i);
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
