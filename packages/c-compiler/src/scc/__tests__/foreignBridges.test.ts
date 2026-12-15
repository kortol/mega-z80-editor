import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {assemble} from '@mz80/assembler';
import {createLogger,link,Z80DebugCore} from '@mz80/core';
import {TsSccCompilerAdapter} from '../tsCompilerAdapter';
import {FOREIGN_ABI_PROFILE,ForeignInterfaceSpec,prepareForeignSccAsm} from '../foreignAbi';
import {translateSccAsm} from '../translateAsm';
import {getBundledRuntimeArtifacts} from '../runtimeArtifacts';
import {validateTsAbiLinkInputs} from '../abiLinkCheck';

const logger=createLogger('quiet');
const fixture=path.join(__dirname,'fixtures/foreign/z80scc096');
const base=():ForeignInterfaceSpec=>({version:1,profile:FOREIGN_ABI_PROFILE,objects:[],imports:[],exports:[],data:[],effects:{callbacks:'declared',callbackLifetime:'call'}});
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-bridge-'));
function compile(root:string,source:string,spec:ForeignInterfaceSpec,integerModel:'legacy16'|'c89-16'='legacy16',abi:'ts-internal'|'ts-static-frame'='ts-internal'){
 const inputFile=path.join(root,'caller.c');fs.writeFileSync(inputFile,source);
 return new TsSccCompilerAdapter({integerModel,abi,foreignInterfaces:[spec]}).compileToRel(logger,{inputFile,tempDir:root});
}
function native(root:string,name:string,source:string){
 const a=path.join(root,name+'.asm'),r=path.join(root,name+'.rel');fs.writeFileSync(a,translateSccAsm(source,{moduleName:name}));
 expect(assemble(logger,a,r,{relVersion:2}).errors).toEqual([]);return r;
}
function execute(root:string,objects:string[],expected:Record<string,number>,origin=256){
 const output=path.join(root,'probe.com');const runtime=getBundledRuntimeArtifacts({platform:'cpm',profile:'full'});const inputs=[runtime.crtRelPath,...runtime.libraryPaths,...objects];
 validateTsAbiLinkInputs(inputs);link(inputs,output,{com:true,orgText:origin,map:true});
 const cpu=new Z80DebugCore(false);cpu.setCpm22Enabled(true);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(output),origin);cpu.setEntry(origin);
 expect(cpu.run(10000000).reason).toBe('BDOS 0: terminate');
 const map=fs.readFileSync(path.join(root,'probe.map'),'utf8');
 for(const [name,value] of Object.entries(expected)){
  const address=parseInt(new RegExp(`^${name}\\s*= \\$([0-9a-f]+)`,'im').exec(map)![1],16);
  expect({name,bytes:cpu.readMemory(address,2)}).toEqual({name,bytes:[value&255,value>>>8]});
 }
 return {cpu,map};
}

test('real-tool bridge fixture identity is content-bound',()=>{
 const directory=path.join(fixture,'../z80scc096-bridges');const identity=JSON.parse(fs.readFileSync(path.join(directory,'identity.json'),'utf8'));
 const hash=(name:string)=>createHash('sha256').update(fs.readFileSync(path.join(directory,name))).digest('hex');
 expect(identity.sourceSha256).toBe(hash('probe.c'));expect(identity.sccAsmSha256).toBe(hash('probe.scc.asm'));expect(identity.consumerSha256).toBe(hash('consumer.json'));
});

test.each(['legacy16','c89-16'] as const)('typed import/export, pointer, bytes and callback from real golden / %s',integerModel=>{
 const root=temp();try{
  const foreign=native(root,'foreign',prepareForeignSccAsm(fs.readFileSync(path.join(fixture,'probe.scc.asm'),'utf8'),FOREIGN_ABI_PROFILE).source);
  const spec=base();spec.imports=[
   {local:'weighted',external:'extpair',returns:'int',params:['int','int','int']},
   {local:'read_byte',external:'extbyte',returns:'int',params:['char']},
   {local:'narrow',external:'extword',returns:'char',params:['int']},
   {local:'pointer_read',external:'extread',returns:'int',params:['int *']},
   {local:'pointer_write',external:'extwrite',returns:'int',params:['int *','int']},
   {local:'direct_back',external:'extcall',returns:'int',params:['int']},
   {local:'apply',external:'extind',returns:'int',params:[{kind:'callback',returns:'char',params:['char']},'int']},
  ];spec.exports=[{local:'typed_callback',external:'ts_cb',returns:'int',params:['int']}];
  const compiled=compile(root,`int weighted(int,int,int);int read_byte(char);char narrow(int);int pointer_read(int *);int pointer_write(int *,int);int direct_back(int);int apply(char (*p)(char),int);
   int a;int b;int c;int d;int e;int f;int g;int guard=1234;int word=2345;
   int typed_callback(int x){int keep;keep=x+7;return keep;}
   char cb(char x){return x+7;}
   int main(){int keep;keep=4321;a=weighted(100,20,3);b=read_byte(255);c=narrow(511);d=pointer_read(&word);e=pointer_write(&word,2346);f=direct_back(40);g=apply(&cb,511);guard=guard+keep;return 0;}`,spec,integerModel);
  for(const origin of [256,0x2100])execute(root,[compiled.relFile,foreign],{a:443,b:65535,c:255,d:2345,e:2346,f:47,g:6,guard:5555,word:2346},origin);
  const asm=fs.readFileSync(compiled.sccAsmFile,'utf8');expect(asm).toContain('__ts_foreign_v1_weighted:');expect(asm).toContain('ts_cb:');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each(['legacy16','c89-16'] as const)('real-tool shared data and nested bidirectional callback corpus / %s',integerModel=>{
 const root=temp();try{
  const directory=path.join(fixture,'../z80scc096-bridges');
  const consumer=JSON.parse(fs.readFileSync(path.join(directory,'consumer.json'),'utf8'));
  const foreign=native(root,'foreign',prepareForeignSccAsm(fs.readFileSync(path.join(directory,'probe.scc.asm'),'utf8'),FOREIGN_ABI_PROFILE).source);
  const compiled=compile(root,consumer.source,consumer.interface,integerModel);
  for(const origin of [256,0x2100])execute(root,[compiled.relFile,foreign],consumer.expected,origin);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each(['legacy16','c89-16'] as const)('static-frame callback-free outbound / %s',integerModel=>{
 const root=temp();try{
  const spec=base();spec.effects={callbacks:'none'};spec.imports=[{local:'outbound',external:'sum3',returns:'int',params:['int','int','int']}];
  const compiled=compile(root,'int outbound(int,int,int);int result;int main(){int keep;keep=444;result=outbound(100,20,3)+keep;return 0;}',spec,integerModel,'ts-static-frame');
  const foreign=native(root,'native','.globl sum3\n.area _CODE\nsum3: ld hl,#2\nadd hl,sp\nld e,(hl)\ninc hl\nld d,(hl)\ninc hl\nld c,(hl)\ninc hl\nld b,(hl)\ninc hl\nld a,(hl)\ninc hl\nld h,(hl)\nld l,a\nadd hl,bc\nadd hl,de\nret');
  execute(root,[compiled.relFile,foreign],{result:567});
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('C1 signed/unsigned byte normalization and versioned entries',()=>{
 const root=temp();try{
  const spec=base();spec.effects={callbacks:'none'};spec.imports=[{local:'signed_echo',external:'secho',returns:'signed char',params:['signed char']},{local:'unsigned_echo',external:'uecho',returns:'unsigned char',params:['unsigned char']}];
  const compiled=compile(root,'signed char signed_echo(signed char);unsigned char unsigned_echo(unsigned char);int s;int u;int main(){s=signed_echo(255);u=unsigned_echo(511);return 0;}',spec,'c89-16');
  const foreign=native(root,'echo','.globl secho,uecho\n.area _CODE\nsecho: ld hl,#2\nadd hl,sp\nld l,(hl)\nld h,#99\nret\nuecho: ld hl,#2\nadd hl,sp\nld l,(hl)\nld h,#99\nret');
  execute(root,[compiled.relFile,foreign],{s:65535,u:255});
  expect(fs.readFileSync(compiled.sccAsmFile,'utf8')).toContain('__ts_i16_v1___ts_foreign_v1_signed_echo:');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each((['legacy16','c89-16'] as const).flatMap(integerModel=>(['ts-internal','ts-static-frame'] as const).map(abi=>({integerModel,abi}))))('shared DATA/BSS, array, pointer and static address initializer / %o',({integerModel,abi})=>{
 const root=temp();try{
  const spec=base();spec.effects={callbacks:'none'};spec.imports=[{local:'touch',external:'touch',returns:'int',params:[]}];spec.imports[0].local='touch_data';
  spec.data=[{local:'imported',external:'fword',direction:'import',type:'int',count:1,readonly:false},{local:'array',external:'farray',direction:'import',type:'int',count:3,readonly:false},{local:'shared',external:'sword',direction:'export',type:'int',count:1,readonly:false},{local:'cells',external:'scells',direction:'export',type:'int',count:3,readonly:false},{local:'pointer',external:'sptr',direction:'export',type:'int *',count:1,readonly:false}];
  const compiled=compile(root,'extern int imported;extern int array[3];int shared=40;int cells[3];int *pointer=&imported;int *own=&shared;int touch_data(void);int a;int b;int c;int d;int main(){array[2]=5;cells[0]=6;a=touch_data();b=imported;c=*pointer;d=*own;return 0;}',spec,integerModel,abi);
  const foreign=native(root,'data','.globl touch,fword,farray,sword,scells,sptr\n.area _CODE\ntouch: ld hl,(sword)\ninc hl\nld (sword),hl\nld hl,(farray+4)\nld (scells+2),hl\nld hl,#321\nld (fword),hl\nld hl,(sptr)\nld de,#2\nadd hl,de\nld de,#456\nld (hl),e\ninc hl\nld (hl),d\nld hl,#99\nret\n.area _DATA\nfword: .dw 123\n.area _BSS\nfarray: .ds 6');
  for(const origin of [256,0x2100])execute(root,[compiled.relFile,foreign],{a:99,b:321,c:321,d:41,sword:41},origin);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each([
 ['wrong signature','int facade(int *);', {returns:'int',params:['int']}],
 ['variadic','int facade(int,...);', {returns:'int',params:['int']}],
 ['definition','int facade(int x){return x;}', {returns:'int',params:['int']}],
 ['pointer const','int facade(char *);', {returns:'int',params:['const char *']}],
] as const)('reject %s',(name,source,signature)=>{
 const root=temp();try{const spec=base();spec.imports=[{local:'facade',external:'raw',returns:signature.returns,params:[...signature.params]}];expect(()=>compile(root,source+'int main(){return 0;}',spec)).toThrow(/Foreign bridge/);}finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each(['declared','unknown'] as const)('static-frame rejects %s effects',callbacks=>{
 const root=temp();try{const spec=base();spec.effects={callbacks};spec.imports=[{local:'facade',external:'raw',returns:'int',params:[]}];expect(()=>compile(root,'int facade(void);int main(){return facade();}',spec,'legacy16','ts-static-frame')).toThrow(/callback-free outbound/);}finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('callback lifetime and unsupported nested/returned callback diagnostics',()=>{
 const root=temp();try{
  const spec=base();delete spec.effects.callbackLifetime;spec.imports=[{local:'apply',external:'raw',returns:'int',params:[{kind:'callback',returns:'int',params:['int']}]}];
  expect(()=>compile(root,'int apply(int (*p)(int));int main(){return 0;}',spec)).toThrow(/callbackLifetime:call/);
  spec.effects.callbackLifetime='call';
  spec.imports[0].returns={kind:'callback',returns:'int',params:[]};spec.imports[0].params=[];
  expect(()=>compile(root,'int apply(void);int main(){return 0;}',spec)).toThrow(/callback return values/);
  spec.imports[0].returns='int';spec.imports[0].params=[{kind:'callback',returns:'int',params:[{kind:'callback',returns:'int',params:['int']}]}];
  expect(()=>compile(root,'int apply(int);int main(){return 0;}',spec)).toThrow(/nested callback signatures/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each(['legacy16','c89-16'] as const)('word boundary values survive typed transport / %s',integerModel=>{
 const root=temp();try{
  const spec=base();spec.effects={callbacks:'none'};spec.imports=[{local:'echo_word',external:'rawword',returns:'int',params:['int']}];
  const values=[0,1,127,128,255,256,32767,32768,65535];
  const source='int echo_word(int);int results[9];int main(){'+values.map((value,i)=>`results[${i}]=echo_word(${value>32767&&integerModel==='c89-16'?`(int)${value}U`:value});`).join('')+'return 0;}';
  const compiled=compile(root,source,spec,integerModel);
  const foreign=native(root,'word','.globl rawword\n.area _CODE\nrawword: ld hl,#2\nadd hl,sp\nld a,(hl)\ninc hl\nld h,(hl)\nld l,a\nret');
  const result=execute(root,[compiled.relFile,foreign],{});const address=parseInt(/^RESULTS\s*= \$([0-9a-f]+)/im.exec(result.map)![1],16);
  expect(result.cpu.readMemory(address,18)).toEqual(values.flatMap(value=>[value&255,value>>>8]));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('versioned callback through a global function pointer preserves signed-byte signature',()=>{
 const root=temp();try{
  const spec=base();spec.imports=[{local:'apply',external:'rawapply',returns:'int',params:[{kind:'callback',returns:'signed char',params:['signed char']},'int']}];
  const compiled=compile(root,'int apply(signed char (*p)(signed char),int);signed char cb(signed char x){return x+2;}signed char (*selected)(signed char)=&cb;int result;int main(){result=apply(selected,128);return 0;}',spec,'c89-16');
  const foreign=native(root,'callback','.globl rawapply\n.area _CODE\nrawapply: ld hl,#4\nadd hl,sp\nld e,(hl)\ninc hl\nld d,(hl)\nld hl,#2\nadd hl,sp\nld a,(hl)\ninc hl\nld h,(hl)\nld l,a\npush hl\nex de,hl\nld de,#returned\npush de\njp (hl)\nreturned: pop bc\nret');
  execute(root,[compiled.relFile,foreign],{result:65410});
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each(['legacy16','c89-16'] as const)('byte boundary corpus and exact stack/register contract / %s',integerModel=>{
 const root=temp();try{
  const spec=base();spec.effects={callbacks:'none'};spec.imports=[{local:'echo_byte',external:'rawbyte',returns:'char',params:['char']}];
  const source='char echo_byte(char);int main(){return 0;}';
  const compiled=compile(root,source,spec,integerModel);
  const foreign=native(root,'byte','.globl rawbyte\n.area _CODE\nrawbyte: ld hl,#2\nadd hl,sp\nld l,(hl)\nld h,#171\nld bc,#4660\nld de,#22136\nxor a\nret');
  // Independent ASM caller supplies stack and register sentinels.
  const caller=native(root,'sentinel','.globl __ts_foreign_v1_echo_byte,checked\n.area _CODE\nld sp,#61440\nld ix,#4951\nld iy,#9320\nld hl,#511\npush hl\ncall __ts_foreign_v1_echo_byte\npop bc\nld (checked),hl\nhalt\n.area _DATA\nchecked: .ds 2');
  const output=path.join(root,'bare.com');link([caller,compiled.relFile,foreign],output,{com:true,orgText:'100H',map:true});
  const cpu=new Z80DebugCore(false);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(output),256);cpu.setEntry(256);expect(cpu.run(1000000).reason).toMatch(/halt/i);
  const r=cpu.getRegisters();expect([r.sp,r.ix,r.iy,r.h*256+r.l]).toEqual([61440,4951,9320,255]);
  // Unroll the corpus so legacy16 needs no separate comparison helper fixture.
  const unrolled=compile(root,'char echo_byte(char);int results[256];int main(){'+Array.from({length:256},(_,i)=>`results[${i}]=echo_byte(${i});`).join('')+'return 0;}',spec,integerModel);
  const result=execute(root,[unrolled.relFile,foreign],{});const address=parseInt(/^RESULTS\s*= \$([0-9a-f]+)/im.exec(result.map)![1],16);
  expect(result.cpu.readMemory(address,512)).toEqual(Array.from({length:256},(_,i)=>[i,0]).flat());
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('all canonical C1 scalar types retain typed import/export entries',()=>{
 const root=temp();try{
  const types=['char','signed char','unsigned char','short','unsigned short','int','unsigned int'];
  const spec=base();spec.imports=types.map((type,i)=>({local:'input'+i,external:'raw'+i,returns:type,params:[type]}));spec.exports=types.map((type,i)=>({local:'output'+i,external:'back'+i,returns:type,params:[type]}));
  const source=types.map((type,i)=>`${type} input${i}(${type});${type} output${i}(${type} x){return x;}int r${i};int b${i};`).join('')+'int main(){'+types.map((_,i)=>`r${i}=input${i}((unsigned int)65535U);`).join('')+'return 0;}';
  const compiled=compile(root,source,spec,'c89-16');
  const foreign=native(root,'scalars',types.map((_,i)=>`.globl raw${i},back${i},b${i}\n.area _CODE\nraw${i}: ld hl,#2\nadd hl,sp\nld a,(hl)\ninc hl\nld h,(hl)\nld l,a\npush hl\ncall back${i}\npop bc\nld (b${i}),hl\nret`).join('\n'));
  const values=[255,65535,255,65535,65535,65535,65535];execute(root,[compiled.relFile,foreign],Object.fromEntries(values.flatMap((value,i)=>[['r'+i,value],['b'+i,value]])));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each([
 ['type','extern char item;', {type:'int',count:1,readonly:false}],
 ['count','extern int item[2];', {type:'int',count:3,readonly:false}],
 ['readonly','extern const int item;', {type:'int',count:1,readonly:false}],
 ['direction','int item;', {type:'int',count:1,readonly:false}],
 ['pointee','extern char *item;', {type:'int *',count:1,readonly:false}],
] as const)('data %s mismatch is rejected',(name,source,entry)=>{
 const root=temp();try{const spec=base();spec.data=[{local:'item',external:'rawdata',direction:'import',...entry}];expect(()=>compile(root,source+'int main(){return 0;}',spec)).toThrow(/Foreign bridge/);}finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('readonly data and const pointer contracts are accepted',()=>{
 const root=temp();try{
  const spec=base();spec.imports=[{local:'read_only',external:'reader',returns:'int',params:['const int *']}];spec.data=[{local:'item',external:'rawdata',direction:'import',type:'int',count:1,readonly:true}];
  const compiled=compile(root,'extern const int item;int read_only(const int *);int result;int main(){result=read_only(&item);return 0;}',spec);
  const foreign=native(root,'constant','.globl reader,rawdata\n.area _CODE\nreader: ld hl,#2\nadd hl,sp\nld e,(hl)\ninc hl\nld d,(hl)\nex de,hl\nld a,(hl)\ninc hl\nld h,(hl)\nld l,a\nret\n.area _DATA\nrawdata: .dw 2345');
  execute(root,[compiled.relFile,foreign],{result:2345});
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each(['legacy16','c89-16'] as const)('static-frame rejects imported function addresses and keeps ABI mismatch detection / %s',integerModel=>{
 const root=temp();try{
  const spec=base();spec.effects={callbacks:'none'};spec.imports=[{local:'facade',external:'raw',returns:'int',params:['int']}];
  expect(()=>compile(root,'int facade(int);int main(){int (*p)(int);p=&facade;return p(3);}',spec,integerModel,'ts-static-frame')).toThrow(/ts-static-frame/);
  const inputFile=path.join(root,'static.c');fs.writeFileSync(inputFile,'int internal(int x){return x;}int main(){return internal(1);}');
  const stat=new TsSccCompilerAdapter({abi:'ts-static-frame',integerModel}).compileToRel(logger,{inputFile,tempDir:root});
  const raw=native(root,'raw','.globl internal\n.area _CODE\ncall internal\nret');
  expect(fs.readFileSync(stat.sccAsmFile,'utf8')).toContain('__ts_static_frame_v1_internal:');
  expect(()=>validateTsAbiLinkInputs([stat.relFile,raw])).toThrow(/TS ABI mismatch/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('typed interface object hashes, conflicting prototypes and stale output are checked',()=>{
 const root=temp();try{
  const spec=base();spec.imports=[{local:'facade',external:'raw',returns:'int',params:['int']}];
  const stale=path.join(root,'caller','caller.rel');fs.mkdirSync(path.dirname(stale));fs.writeFileSync(stale,'old');
  expect(()=>compile(root,'char facade(char);int facade(int);int main(){return 0;}',spec)).toThrow(/conflicting prototypes/);expect(fs.existsSync(stale)).toBe(false);
  fs.writeFileSync(stale,'old');
  expect(()=>new TsSccCompilerAdapter({foreignInterfaces:[spec]}).compileToRel(logger,{inputFile:path.join(root,'missing.c'),tempDir:root,outputRelFile:stale})).toThrow(/ENOENT/);
  expect(fs.existsSync(stale)).toBe(false);
  const object=native(root,'object','.globl raw\n.area _CODE\nraw: ret');spec.objects=[{file:object,sha256:'0'.repeat(64)}];
  expect(()=>compile(root,'int facade(int);int main(){return 0;}',spec)).toThrow(/hash mismatch/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
