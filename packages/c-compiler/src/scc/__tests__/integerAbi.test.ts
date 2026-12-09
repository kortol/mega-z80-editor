import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {assemble} from '@mz80/assembler';import {createLogger,link,Z80DebugCore} from '@mz80/core';

test('a user definition with a native provider name still receives C1 identity',()=>{
 expect(emitProgram(spec('unsigned int strlen(const char *text){return 3U;}int main(){return strlen("abc");}'))).toContain('__ts_i16_v1_strlen');
});
import {parseProgram} from '../tsFrontendParser';import {analyzeProgram} from '../tsFrontendSemantic';
import {lowerSourceProgram} from '../tsFrontendLowering';import {emitProgram,staticFrameEntry} from '../tsProgram';
import {translateSccAsm} from '../translateAsm';import {validateTsAbiLinkInputs} from '../abiLinkCheck';
import {getBundledRuntimeArtifacts} from '../runtimeArtifacts';
const bound=(source:string)=>analyzeProgram(parseProgram(source,undefined,{integerModel:'c89-16'}),source,undefined,{integerTransportOnly:true});
const spec=(source:string,abi:'ts-internal'|'ts-static-frame'='ts-internal')=>lowerSourceProgram(bound(source),'c1',source,undefined,abi);
test.each(['ts-internal','ts-static-frame'] as const)('C1 signatures receive versioned entry names / %s',abi=>{
 const program=spec('unsigned int copy(unsigned int value){return value;}int plain(int value){return value;}int main(){return 0;}',abi);
 expect(program.exports).toContain('__ts_i16_v1_copy');expect(program.exports).toContain('main');
 expect(emitProgram(program)).toContain(abi==='ts-internal'?'__ts_i16_v1_copy':'__ts_static_frame_i16_v1_copy');
 expect(emitProgram(program)).not.toContain('f32_v1_copy');
});
test('function-pointer relocation calls the C1 entry at runtime',()=>{
 const source='unsigned int copy(unsigned int value){return value;}unsigned int (*pointer)(unsigned int)=&copy;unsigned int result;int main(){result=pointer(65535U);return 0;}';
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-integer-abi-'));
 try {
  const assembly=path.join(root,'probe.asm'),object=path.join(root,'probe.rel'),output=path.join(root,'probe.com');
  fs.writeFileSync(assembly,translateSccAsm(emitProgram(spec(source))));expect(assemble(createLogger('quiet'),assembly,object,{relVersion:2}).errors).toEqual([]);
  const runtime=getBundledRuntimeArtifacts({platform:'cpm',profile:'lite'});validateTsAbiLinkInputs([runtime.crtRelPath,object]);
  link([runtime.crtRelPath,object],output,{com:true,orgText:'100H',map:true});
  const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(output),256);core.setEntry(256);
  expect(core.run(1000000).reason).toBe('BDOS 0: terminate');
  const map=fs.readFileSync(path.join(root,'probe.map'),'utf8');const address=parseInt(/^RESULT\s*= \$([0-9a-f]+)/im.exec(map)![1],16);
  expect(core.readMemory(address,2)).toEqual([255,255]);expect(map).toMatch(/__TS_I16_V1_COPY/i);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('matching C1 prototypes link across translation units',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-c1-multi-'));
 try {
  const sources=['unsigned short api(unsigned short value){return value;}int unused(){return 0;}','unsigned short api(unsigned short);struct Holder{unsigned short (*callback)(unsigned short);};struct Holder holder={&api};unsigned int result;unsigned int indirect;int main(){result=api(65535U);indirect=holder.callback(65535U);return 0;}'];
  const objects=sources.map((source,index)=>{
   const input=path.join(root,`part${index}.asm`),output=path.join(root,`part${index}.rel`);
   fs.writeFileSync(input,translateSccAsm(emitProgram(spec(source))));expect(assemble(createLogger('quiet'),input,output,{relVersion:2}).errors).toEqual([]);return output;
  });
  const runtime=getBundledRuntimeArtifacts({platform:'cpm',profile:'lite'}),output=path.join(root,'probe.com');
  expect(()=>validateTsAbiLinkInputs([runtime.crtRelPath,...objects])).not.toThrow();
  link([runtime.crtRelPath,...objects],output,{com:true,orgText:'100H',map:true});
  const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(output),256);core.setEntry(256);
  expect(core.run(1000000).reason).toBe('BDOS 0: terminate');
  const map=fs.readFileSync(path.join(root,'probe.map'),'utf8');expect(core.readMemory(parseInt(/^RESULT\s*= \$([0-9a-f]+)/im.exec(map)![1],16),2)).toEqual([255,255]);
  expect(core.readMemory(parseInt(/^INDIRECT\s*= \$([0-9a-f]+)/im.exec(map)![1],16),2)).toEqual([255,255]);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('all seven integer types relocate extern subobjects across translation units',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-c1-extern-storage-'));
 const types=['char','signed char','unsigned char','short','unsigned short','int','unsigned int'];
 try{
  const definitions=types.map((type,i)=>`${type} rows${i}[2][2]={{1,2},{3,${type.includes('char')?255:65535}U}};`).join('')+'int anchor(){return 0;}';
  const declarations=types.map((type,i)=>`extern ${type} rows${i}[2][2];${type} *pointer${i}=&rows${i}[1][1];unsigned int result${i};`).join('');
  const consumer=declarations+'int main(){'+types.map((_,i)=>`result${i}=*pointer${i};`).join('')+'return 0;}';
  const objects=[definitions,consumer].map((source,i)=>{
   const assembly=path.join(root,`part${i}.asm`),object=path.join(root,`part${i}.rel`);
   fs.writeFileSync(assembly,translateSccAsm(emitProgram(spec(source))));expect(assemble(createLogger('quiet'),assembly,object,{relVersion:2}).errors).toEqual([]);return object;
  });
  const runtime=getBundledRuntimeArtifacts({platform:'cpm',profile:'lite'}),output=path.join(root,'probe.com');
  validateTsAbiLinkInputs([runtime.crtRelPath,...objects]);link([runtime.crtRelPath,...objects],output,{com:true,orgText:'100H',map:true});
  const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(output),256);core.setEntry(256);
  expect(core.run(1000000).reason).toBe('BDOS 0: terminate');const map=fs.readFileSync(path.join(root,'probe.map'),'utf8');
  types.forEach((type,i)=>expect(core.readMemory(parseInt(new RegExp(`^RESULT${i}\\s*= \\$([0-9a-f]+)`,'im').exec(map)![1],16),2)).toEqual([255,type==='char'||type==='unsigned char'?0:255]));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('private functions and block statics do not collide between translation units',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-c1-private-storage-'));
 try{
  const sources=[
   'static int paddingA;static int paddingB;static unsigned short helper(){static unsigned short value=65535U;return value;}unsigned short left(){return helper();}',
   'unsigned short a;unsigned short b;unsigned short left(void);static unsigned short helper(){static unsigned short value=32768U;return value;}int main(){a=left();b=helper();return 0;}',
  ];
  const objects=sources.map((source,i)=>{
   const program=spec(source);expect(program.exports?.some(name=>name.startsWith('__scc_static_'))).toBe(false);
   const assembly=path.join(root,`part${i}.asm`),object=path.join(root,`part${i}.rel`);
   fs.writeFileSync(assembly,translateSccAsm(emitProgram(program)));expect(assemble(createLogger('quiet'),assembly,object,{relVersion:2}).errors).toEqual([]);return object;
  });
  const runtime=getBundledRuntimeArtifacts({platform:'cpm',profile:'lite'}),output=path.join(root,'probe.com');
  validateTsAbiLinkInputs([runtime.crtRelPath,...objects]);link([runtime.crtRelPath,...objects],output,{com:true,orgText:'100H',map:true});
  const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(output),256);core.setEntry(256);
  expect(core.run(1000000).reason).toBe('BDOS 0: terminate');const map=fs.readFileSync(path.join(root,'probe.map'),'utf8');
  for(const [name,bytes] of [['A',[255,255]],['B',[0,128]]] as const)expect(core.readMemory(parseInt(new RegExp(`^${name}\\s*= \\$([0-9a-f]+)`,'im').exec(map)![1],16),2)).toEqual(bytes);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test.each([
 'unsigned int f(unsigned int);int f(unsigned int x){return 0;}int main(){return 0;}',
 'int f(unsigned int);int f(int);int main(){return 0;}',
 'signed char *left;unsigned char *right;int main(){right=left;return 0;}',
 'short *left;int *right;int main(){right=left;return 0;}',
 'const unsigned int *left;unsigned int *right;int main(){right=left;return 0;}',
 'signed char value;unsigned char *pointer=&value;int main(){return 0;}',
 'signed char values[2];unsigned char *pointer=values;int main(){return 0;}',
 'signed char id(signed char value){return value;}unsigned char (*pointer)(unsigned char)=&id;int main(){return 0;}',
 'unsigned int *pointer;int main(){pointer=1;return 0;}',
 'unsigned int f(unsigned int value){return value;}void *pointer;int main(){pointer=&f;return 0;}',
 'unsigned int left(unsigned int value){return value;}signed char (*pointer)(signed char);int main(){pointer=&left;return 0;}',
 'signed char api(signed char);unsigned char (*pointer)(unsigned char)=&api;int main(){return 0;}',
 'signed char api(signed char);struct R{unsigned char (*pointer)(unsigned char);};struct R row={&api};int main(){return 0;}',
 'signed char api(signed char);unsigned char (*pointers[1])(unsigned char)={&api};int main(){return 0;}',
 'struct R{signed char value;};struct R row;unsigned char *pointer=&row.value;int main(){return 0;}',
 'signed char api(signed char);union U{int marker;unsigned char (*callback)(unsigned char);};union U holder={.callback=&api};int main(){return 0;}',
 'int api(){return 0;}int (*original)(void)=&api;int (*copy)(void)=original;int main(){return 0;}',
 'unsigned int *pointer;unsigned int bits;int main(){bits=pointer;return 0;}',
 'unsigned char *pointer;int main(){pointer="abc";return 0;}',
])('incompatible C1 declarations/conversions are diagnosed: %s',source=>expect(()=>bound(source)).toThrow(/C1/));
test('equivalent spellings and explicit pointer casts remain legal',()=>{
 expect(()=>bound('unsigned short f(unsigned int);unsigned short int f(unsigned int value){return 0;}signed char *left;unsigned char *right;int main(){right=(unsigned char *)left;return 0;}')).not.toThrow();
});
test('pointer qualifiers may be added and void pointers remain usable',()=>{
 expect(()=>bound('unsigned int *source;const unsigned int *qualified;void *generic;int main(){qualified=source;generic=source;source=generic;return 0;}')).not.toThrow();
});
test('string literals remain compatible with char and void pointers',()=>{
 expect(()=>bound('char *text;const char *qualified;void *generic;int main(){text="abc";qualified="abc";generic="abc";return 0;}')).not.toThrow();
 expect(()=>bound('unsigned int *pointer;unsigned int bits;int main(){bits=(unsigned int)pointer;return 0;}')).not.toThrow();
});
test('designated union callback initializers use the active member type',()=>{
 expect(()=>bound('unsigned short api(unsigned short);union U{int marker;unsigned short (*callback)(unsigned short);};union U holder={.callback=&api};int main(){return 0;}')).not.toThrow();
});
test('C1 static-frame and float composition has one prefix',()=>{
 expect(staticFrameEntry('__ts_i16_f32_v1_value')).toBe('__ts_static_frame_i16_f32_v1_value');
});
test.each(['__ts_i16_v1_f','__ts_static_frame_i16_v1_f','__ts_i16_f32_v1_f','__ts_static_frame_i16_f32_v1_f'])('legacy references cannot resolve %s',entry=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-integer-mismatch-'));
 try {
  const assembleText=(name:string,text:string)=>{const input=path.join(root,name+'.asm'),output=path.join(root,name+'.rel');fs.writeFileSync(input,translateSccAsm(text));expect(assemble(createLogger('quiet'),input,output,{relVersion:2}).errors).toEqual([]);return output;};
  const definition=assembleText('definition',`.globl ${entry}\n.area _CODE\n${entry}:\nret`);
  const reference=assembleText('reference','.globl f\n.area _CODE\ncall f');
  expect(()=>validateTsAbiLinkInputs([definition,reference])).toThrow(/TS ABI mismatch/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
