import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {assemble} from '@mz80/assembler';import {createLogger,link,Z80DebugCore} from '@mz80/core';
import {parseProgram} from '../tsFrontendParser';import {analyzeProgram} from '../tsFrontendSemantic';import {lowerSourceProgram} from '../tsFrontendLowering';import {emitProgram} from '../tsProgram';import {translateSccAsm} from '../translateAsm';import {getBundledRuntimeArtifacts} from '../runtimeArtifacts';
import {integerHelperCode} from '../integerHelpers';
export function executeInteger(source:string,abi:'ts-internal'|'ts-static-frame'){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-c1-arithmetic-'));
 try{
  const bound=analyzeProgram(parseProgram(source,undefined,{integerModel:'c89-16'}),source,undefined,{integerTransportOnly:true});
  const spec=lowerSourceProgram(bound,'integer-arithmetic',source,undefined,abi),assembly=path.join(root,'probe.asm'),object=path.join(root,'probe.rel'),output=path.join(root,'probe.com');
  fs.writeFileSync(assembly,translateSccAsm(emitProgram(spec)));expect(assemble(createLogger('quiet'),assembly,object,{relVersion:2}).errors).toEqual([]);
  const runtime=getBundledRuntimeArtifacts({platform:'cpm',profile:'lite'});link([runtime.crtRelPath,object],output,{com:true,orgText:'100H',map:true});
  const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(output),256);core.setEntry(256);
  expect(core.run(10000000).reason).toBe('BDOS 0: terminate');const map=fs.readFileSync(path.join(root,'probe.map'),'utf8');
  return {spec,bound,read:(name:string)=>core.readMemory(parseInt(new RegExp(`^${name}\\s*= \\$([0-9a-f]+)`,'im').exec(map)![1],16),2)};
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
test.each(['ts-internal','ts-static-frame'] as const)('integer arithmetic, promotion and host folding / %s',abi=>{
 const expressions=['negative<1U','maximum/2U','maximum%2U','high>>15','negative>>1','byte+1','maximum+1','~byte','(signed char)128<0','maximum>negative','maximum>=high','high<maximum','high<=maximum','+byte','-byte','maximum*2U'];
 const source='int negative=65535U;unsigned int maximum=65535U;unsigned int high=32768U;unsigned char byte=255;unsigned int folded=65535U/2U;int foldedCmp=-1<1U;int foldedShift=32768U>>15;'+expressions.map((_,i)=>`unsigned int result${i};`).join('')+'int main(){'+expressions.map((expr,i)=>`result${i}=${expr};`).join('')+'return 0;}';
 const {read}=executeInteger(source,abi);
 [0,32767,1,1,65535,256,0,65280,1,0,1,1,1,255,65281,65534].forEach((value,i)=>expect({i,bytes:read(`result${i}`)}).toEqual({i,bytes:[value&255,value>>8]}));
 expect(read('folded')).toEqual([255,127]);expect(read('foldedCmp')).toEqual([0,0]);expect(read('foldedShift')).toEqual([1,0]);
});
test.each(['ts-internal','ts-static-frame'] as const)('updates, narrowing and one evaluation / %s',abi=>{
 const source='unsigned int word=65535U;unsigned int quotient;unsigned int old;unsigned int next;unsigned int calls;unsigned char byte=255;int signedResult;signed char signedByte=127;unsigned int *address(){calls=calls+1;return &word;}int main(){quotient=(word/=2U);word=65535U;old=(*address())++;next=word;byte+=2;signedByte++;signedResult=signedByte;return 0;}';
 const {read}=executeInteger(source,abi);expect(read('quotient')).toEqual([255,127]);expect(read('old')).toEqual([255,255]);expect(read('next')).toEqual([0,0]);expect(read('calls')).toEqual([1,0]);expect(read('signedResult')).toEqual([128,255]);
});

const types=['char','signed char','unsigned char','short','unsigned short','int','unsigned int'];
const bits=(value:bigint)=>Number(BigInt.asUintN(16,value));
const mathematical=(type:string,value:number)=>type==='signed char'?BigInt.asIntN(8,BigInt(value)):type.includes('char')?BigInt.asUintN(8,BigInt(value)):type==='short'||type==='int'?BigInt.asIntN(16,BigInt(value)):BigInt.asUintN(16,BigInt(value));
const promotedUnsigned=(type:string)=>type==='unsigned short'||type==='unsigned int';
test.each(types.flatMap(left=>types.map(right=>({left,right}))))('independent BigInt matrix / $left / $right',({left,right})=>{
 const vectors=[[65535,1],[32768,32767],[255,128],[127,255],[65535,65535],[0,1],[256,7]];
 const expressions:string[]=[],expected:number[]=[];
 vectors.forEach(([l,r],i)=>{
  const commonUnsigned=promotedUnsigned(left)||promotedUnsigned(right);
  const a=commonUnsigned?BigInt.asUintN(16,mathematical(left,l)):mathematical(left,l);
  const b=commonUnsigned?BigInt.asUintN(16,mathematical(right,r)):mathematical(right,r);
  const add=(op:string,value:bigint|boolean)=>{expressions.push(`left${i}${op}right${i}`);expected.push(typeof value==='boolean'?Number(value):bits(value));};
  add('+',a+b);add('-',a-b);add('*',a*b);if(b!==0n){add('/',a/b);add('%',a%b);}
  add('&',a&b);add('|',a|b);add('^',a^b);add('<',a<b);add('<=',a<=b);add('>',a>b);add('>=',a>=b);add('==',a===b);add('!=',a!==b);
  const count=BigInt(r&15),shifted=mathematical(left,l);
  expressions.push(`left${i}>>(right${i}&15)`);expected.push(bits(shifted>>count));expressions.push(`left${i}<<(right${i}&15)`);expected.push(bits(shifted<<count));
 });
 const source=vectors.map(([l,r],i)=>`volatile ${left} left${i}=${l}U;volatile ${right} right${i}=${r}U;`).join('')+expressions.map((_,i)=>`unsigned int result${i};`).join('')+'int main(){'+expressions.map((expr,i)=>`result${i}=${expr};`).join('')+'return 0;}';
 for(const abi of ['ts-internal','ts-static-frame'] as const){const {read}=executeInteger(source,abi);expected.forEach((value,i)=>expect({abi,i,expr:expressions[i],bytes:read(`result${i}`)}).toEqual({abi,i,expr:expressions[i],bytes:[value&255,value>>8]}));}
});

test.each(['ts-internal','ts-static-frame'] as const)('short circuit, conditional UAC, returns and arguments / %s',abi=>{
 const {read}=executeInteger('unsigned int word=65535U;unsigned int calls;int a;int b;int c;int d;unsigned int narrowed;int folded=0&&(1/0);unsigned int choice=1?65535U:(1U/0U);int side(){calls++;return 1;}signed char take(signed char value){return value;}int main(){a=0&&side();b=1||side();c=(1?word:0)<1;d=0?side():7;narrowed=take(255);return 0;}',abi);
 for(const [name,value] of [['a',0],['b',1],['c',0],['d',7],['calls',0],['folded',0],['choice',65535],['narrowed',65535]] as const)expect(read(name)).toEqual([value&255,value>>8]);
});

test.each(['ts-internal','ts-static-frame'] as const)('compound lvalues and assignment values evaluate once / %s',abi=>{
 const source='unsigned int rows[2]={65535U,32768U};unsigned int calls;unsigned int visits;struct R{char tag;unsigned short word;signed char byte;};struct R record={65,65535U,127};unsigned int a;unsigned int b;unsigned int c;unsigned int d;unsigned int e;int f;int index(){calls++;return 0;}struct R *address(){visits++;return &record;}unsigned int parameter(unsigned int x){x/=2U;return x;}int main(){a=(rows[index()]/=2U);b=(rows[1]=65535U);c=++rows[0];d=(address()->word>>=15);e=parameter(65535U);f=address()->byte++;return 0;}';
 const {read}=executeInteger(source,abi);for(const [name,value] of [['a',32767],['b',65535],['c',32768],['d',1],['e',32767],['f',127],['calls',1],['visits',2]] as const)expect(read(name)).toEqual([value&255,value>>8]);
});

test.each(['ts-internal','ts-static-frame'] as const)('all compound operators and signed division use converted operand types / %s',abi=>{
 const source='unsigned int x=65535U;unsigned int a;unsigned int b;unsigned int c;unsigned int d;unsigned int e;unsigned int f;int negative=(signed char)249;int divisor=3;int q;int r;unsigned int nested;int main(){a=(x%=32768U);b=(x<<=1);c=(x>>=14);d=(x|=32768U);e=(x&=65535U);f=(x^=65535U);q=negative/divisor;r=negative%divisor;nested=(unsigned int)(signed char)255;return 0;}';
 const {read}=executeInteger(source,abi);for(const [name,value] of [['a',32767],['b',65534],['c',3],['d',32771],['e',32771],['f',32764],['q',65534],['r',65535],['nested',65535]] as const)expect(read(name)).toEqual([value&255,value>>8]);
});

test('CPU helpers preserve SP, IX and IY',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-c1-helper-registers-'));
 try{
  const cases=[['udiv',65535,32768,1],['umod',65535,32768,32767],['sdiv',65529,3,65534],['smod',65529,3,65535],['sdiv',32768,65535,32768],['mul',65535,65535,1],['lshr',32768,15,1],['ashr',32768,15,65535],['shl',1,15,32768],['lt',32767,32768,1],['ge',65535,32768,1],['eq',65535,65535,1],['ne',65535,65535,0],['gt',65535,65535,0],['le',65535,65535,1]] as const;
  for(const [name,left,right,expected] of cases){
   const assembly=path.join(root,'probe.asm'),object=path.join(root,'probe.rel'),output=path.join(root,'probe.com');
   fs.writeFileSync(assembly,translateSccAsm(`.module helpers\n.area _CODE\nld sp,#61440\nld ix,#4951\nld iy,#9320\nld de,#${left}\nld hl,#${right}\ncall .__ts_i16_${name}\nhalt\n`+integerHelperCode(new Set([name])).join('\n')));
   expect(assemble(createLogger('quiet'),assembly,object,{relVersion:2}).errors).toEqual([]);link([object],output,{com:true,orgText:'100H'});
   const core=new Z80DebugCore(false);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(output),256);core.setEntry(256);expect(core.run(1000000).reason).toMatch(/halt/i);
   const registers=core.getRegisters();expect({name,sp:registers.sp,ix:registers.ix,iy:registers.iy,result:registers.h*256+registers.l}).toEqual({name,sp:61440,ix:4951,iy:9320,result:expected});
  }
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each(['ts-internal','ts-static-frame'] as const)('pointer steps, difference, nested conversions and scalar assignments / %s',abi=>{
 const {read}=executeInteger('unsigned int values[3];unsigned int *pointer;unsigned int steps;unsigned int a;unsigned int b;unsigned int c;int main(){pointer=values;pointer++;pointer+=1;steps=pointer-values;a=(unsigned int)(signed char)255;b=(unsigned char)(signed char)255;c=(signed char)(unsigned int)65535U;return 0;}',abi);
 for(const [name,value] of [['steps',2],['a',65535],['b',255],['c',65535]] as const)expect(read(name)).toEqual([value&255,value>>8]);
});

test.each(['ts-internal','ts-static-frame'] as const)('unselected static conditional branch determines UAC without evaluation / %s',abi=>{
 const {read}=executeInteger('unsigned int side();int result=(1?-1:side())<1;int main(){return 0;}',abi);expect(read('result')).toEqual([0,0]);
});

test.each(['int value=1/0;int main(){return 0;}','int value=1<<16;int main(){return 0;}','int value=1?2:"bad";int main(){return 0;}','unsigned short *a;int *b;int main(){return a==b;}'])('invalid arithmetic is diagnosed: %s',source=>{
 expect(()=>analyzeProgram(parseProgram(source,undefined,{integerModel:'c89-16'}),source,undefined,{integerTransportOnly:true})).toThrow(/C1|constant/);
});

test.each(types)('compound conversion, prefix/postfix and target narrowing / %s',type=>{
 const expected:number[]=[],statements:string[]=[];
 types.forEach((rightType,i)=>{
  const commonUnsigned=promotedUnsigned(type)||promotedUnsigned(rightType);
  const a=commonUnsigned?BigInt.asUintN(16,mathematical(type,65535)):mathematical(type,65535),b=mathematical(rightType,3);
  const outputs:[string,bigint][]=[['/=',a/b],['%=',a%b],['+=',a+b],['-=',a-b],['*=',a*b],['&=',a&b],['|=',a|b],['^=',a^b],['>>=',mathematical(type,65535)>>3n],['<<=',mathematical(type,65535)<<3n]];
  for(const [op,result] of outputs){const index=expected.length;expected.push(bits(mathematical(type,bits(result))));statements.push(`value=65535U;result${index}=(value${op}right${i});`);}
 });
 const source=`${type} value;`+types.map((right,i)=>`${right} right${i}=3;`).join('')+expected.map((_,i)=>`unsigned int result${i};`).join('')+'unsigned int old;unsigned int after;unsigned int before;int main(){'+statements.join('')+'value=0;old=value--;after=value;before=++value;return 0;}';
 for(const abi of ['ts-internal','ts-static-frame'] as const){const {read}=executeInteger(source,abi);expected.forEach((value,i)=>expect({abi,i,bytes:read(`result${i}`)}).toEqual({abi,i,bytes:[value&255,value>>8]}));expect(read('old')).toEqual([0,0]);expect(read('before')).toEqual([0,0]);const minus=bits(mathematical(type,65535));expect(read('after')).toEqual([minus&255,minus>>8]);}
});

test('conditional callback signatures preserve an indirect call / internal',()=>{
 const {read}=executeInteger('signed char a(signed char x){return x;}signed char b(signed char x){return x;}signed char (*callback)(signed char);unsigned int result;int main(){callback=1?&a:&b;result=callback(255);return 0;}','ts-internal');expect(read('result')).toEqual([255,255]);
});

test.each(['int main(){return 1<<-1;}','int *pointer;int main(){return +pointer;}','int a(){return 0;}int b(){return 0;}int main(){return &a<&b;}'])('invalid runtime integer expressions are diagnosed: %s',source=>{
 expect(()=>analyzeProgram(parseProgram(source,undefined,{integerModel:'c89-16'}),source)).toThrow(/C1/);
});

test('recursive operands retain caller values and helper stack / internal',()=>{
 const source='unsigned int result;unsigned int factorial(unsigned int n){if(n<2U)return 1U;return n*factorial(n-1U);}int main(){result=factorial(7U);return 0;}';
 expect(executeInteger(source,'ts-internal').read('result')).toEqual([176,19]);expect(()=>executeInteger(source,'ts-static-frame')).toThrow(/ts-static-frame/);
});

test.each(types)('unary promotion, negation and complement / %s',type=>{
 const value=mathematical(type,65535),promoted=promotedUnsigned(type)?BigInt.asUintN(16,value):value;
 for(const abi of ['ts-internal','ts-static-frame'] as const){
  const {read}=executeInteger(`${type} value=65535U;unsigned int a;unsigned int b;unsigned int c;int d;int main(){a=+value;b=-value;c=~value;d=!value;return 0;}`,abi);
  for(const [name,result] of [['a',bits(promoted)],['b',bits(-promoted)],['c',bits(~promoted)],['d',0]] as const)expect(read(name)).toEqual([result&255,result>>8]);
 }
});

test.each(['ts-internal','ts-static-frame'] as const)('address-of comparisons and arithmetic null constants / %s',abi=>{
 const {read}=executeInteger('unsigned int value;unsigned int *pointer=(1-1);int a;int b;int c;int main(){pointer=&value;a=pointer==&value;pointer=2-2;b=pointer==(3-3);pointer=0?&value:(4-4);c=pointer==0;return 0;}',abi);
 for(const name of ['a','b','c'])expect(read(name)).toEqual([1,0]);
});

test.each(['ts-internal','ts-static-frame'] as const)('static sizeof queries promoted arithmetic without executing it / %s',abi=>{
 const {read}=executeInteger('signed char byte;unsigned int word;unsigned int *pointer;int a=sizeof(byte+word);int b=sizeof(pointer+1);int c=sizeof(1/0);int d=sizeof(1?(signed char)255:0U);int main(){return 0;}',abi);
 for(const name of ['a','b','c','d'])expect(read(name)).toEqual([2,0]);
});

test.each(['ts-internal','ts-static-frame'] as const)('fixed seed 0x16c189 arithmetic vectors / %s',abi=>{
 let seed=0x16c189;const next=()=>seed=(Math.imul(seed,1664525)+1013904223)>>>0;
 const declarations:string[]=[],expressions:string[]=[],expected:number[]=[];
 for(let i=0;i<32;i++){
  const leftType=types[i%7],rightType=types[(i*3+1)%7],left=next()&65535;let right=next()&65535;
  if(mathematical(rightType,right)===0n)right=1;
  declarations.push(`${leftType} left${i}=${left}U;${rightType} right${i}=${right}U;`);
  const unsigned=promotedUnsigned(leftType)||promotedUnsigned(rightType);
  const a=unsigned?BigInt.asUintN(16,mathematical(leftType,left)):mathematical(leftType,left),b=unsigned?BigInt.asUintN(16,mathematical(rightType,right)):mathematical(rightType,right);
  expressions.push(`left${i}/right${i}`,`left${i}%right${i}`,`left${i}>right${i}`,`left${i}>>(right${i}&15)`);
  expected.push(bits(a/b),bits(a%b),Number(a>b),bits(mathematical(leftType,left)>>BigInt(right&15)));
 }
 const source=declarations.join('')+expected.map((_,i)=>`unsigned int result${i};`).join('')+'int main(){'+expressions.map((expr,i)=>`result${i}=${expr};`).join('')+'return 0;}';
 const {read}=executeInteger(source,abi);expected.forEach((value,i)=>expect({i,expr:expressions[i],bytes:read(`result${i}`)}).toEqual({i,expr:expressions[i],bytes:[value&255,value>>8]}));
});
