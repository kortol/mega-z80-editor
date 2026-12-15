import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';
import {assemble} from '@mz80/assembler';import {createLogger,link,Z80DebugCore} from '@mz80/core';
import {FOREIGN_ABI_PROFILE,FOREIGN_HELPERS,getForeignReferenceLock,prepareForeignSccAsm,validateForeignInterface,readForeignInterface,verifyNativeForeignObject,verifyForeignReferenceToolchain,validateForeignSource} from '../foreignAbi';
import {ExternalSccCompilerAdapter} from '../compilerAdapter';import {TsSccCompilerAdapter} from '../tsCompilerAdapter';
import {getBundledRuntimeArtifacts} from '../runtimeArtifacts';import {translateSccAsm} from '../translateAsm';

const fixture=path.join(__dirname,'fixtures/foreign/z80scc096');
const golden=fs.readFileSync(path.join(fixture,'probe.scc.asm'),'utf8');
const banner=getForeignReferenceLock().banner.map(line=>'; '+line).join('\n')+'\n';
const prepared=prepareForeignSccAsm(golden,FOREIGN_ABI_PROFILE);
const hash=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
function native(root:string,name:string,source:string){const a=path.join(root,name+'.asm'),r=path.join(root,name+'.rel');fs.writeFileSync(a,translateSccAsm(source,{moduleName:name}));expect(assemble(createLogger('quiet'),a,r,{relVersion:2}).errors).toEqual([]);return r;}
const temporary=()=>fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-tests-'));
const valid=()=>({version:1,profile:FOREIGN_ABI_PROFILE,objects:[],imports:[{local:'local_byte',external:'extbyte',returns:'int',params:['signed char']}],exports:[],data:[],effects:{callbacks:'none'}});

test('reference lock and exact generated fixture identity',()=>{
 const identity=JSON.parse(fs.readFileSync(path.join(fixture,'identity.json'),'utf8'));
 expect(identity.sourceSha256).toBe(hash(fs.readFileSync(path.join(fixture,'probe.c'))));expect(identity.sccAsmSha256).toBe(hash(golden));expect(identity.referenceLockSha256).toBe(hash(JSON.stringify(getForeignReferenceLock())));
 expect(FOREIGN_HELPERS).toHaveLength(28);expect(prepared.helpers).toContain('gchar');expect(prepared.helpers).toContain('case');expect(prepared.source).not.toMatch(/\.globl[^\n]*\.gchar/);
 expect(prepared.source).not.toMatch(/\.globl[^\n]*\b(?:etext|edata|brkend)\b/i);
 const literal=prepareForeignSccAsm(banner+'.area _DATA\nstrdata: .ascii ".gchar;.1 $+5 #42" ; .gchar stays in comments',FOREIGN_ABI_PROFILE);
 expect(literal.source).toContain('".gchar;.1 $+5 #42" ; .gchar stays in comments');expect(literal.helpers).toEqual([]);expect(prepared.source).not.toMatch(/brkend:|edata:|etext:|ld\s+sp,/);
 expect(()=>verifyForeignReferenceToolchain(path.join(fixture,'missing-tools'))).toThrow(/missing/);
});

test.each(['.gchar: ret','.evil: ret','.area _STACK','.=.+12','org 100','longsymbol: ret','call .foreign','ld hl,#edata'])('unsupported foreign boundary is diagnosed: %s',body=>expect(()=>prepareForeignSccAsm(banner+body,FOREIGN_ABI_PROFILE)).toThrow(/Foreign ABI/));
test('unknown profile, unverified banner, flags and long source identifiers are diagnosed',()=>{
 expect(()=>new ExternalSccCompilerAdapter({foreignAbi:'other' as typeof FOREIGN_ABI_PROFILE})).toThrow(/profile/);
 expect(()=>prepareForeignSccAsm('f: ret',FOREIGN_ABI_PROFILE)).toThrow(/banner/);
 expect(()=>validateForeignSource('longsymbol(x) int x; {return x;}')).toThrow(/8 characters/);
 expect(()=>validateForeignSource('/* longcomment */ f(){return "longliteral";}')).not.toThrow();
});

test.each(['legacy16','c89-16'] as const)('real generated fixture, signed char, direct/indirect callback and foreign arithmetic / %s',integerModel=>{
 const root=temporary();try{
 const external=native(root,'foreign',prepared.source);
 const vectors:Array<[number,number,number,number]>=[[123,7,0,130],[123,7,1,116],[123,7,2,861],[123,7,3,17],[123,7,4,4],[0xF0,0x5A,5,0x50],[0xF0,0x5A,6,0xFA],[0xF0,0x5A,7,0xAA],[3,4,8,48],[-16,2,9,65532],[1,2,99,99]];
 const comparisons:Array<[number,number,number,number]>=[[7,7,0,1],[7,8,0,0],[7,8,1,1],[-1,1,2,1],[7,7,3,1],[8,7,4,1],[8,7,5,1]];
 const byteValues=[0,1,127,128,255],literal=(value:number)=>value>32767?`(int)${value}U`:String(value);
 const expressions=[...vectors.map(([a,b,op])=>`extarith(${literal(a)},${literal(b)},${op})`),...comparisons.map(([a,b,op])=>`extcmp(${a},${b},${op})`),...byteValues.map(value=>`extbyte(${value})`),'extpair(100,20,3)','extread(&word)','extwrite(&word,2346)','extcall(40)','extind(&ts_cb,40)','extunary(7,0)','extunary(7,1)','extunary(0,2)','extunary(7,3)'];
 const expected=[...vectors.map(row=>row[3]),...comparisons.map(row=>row[3]),...byteValues.map(value=>value<128?value:value+65280),443,2345,2346,47,47,65529,65528,1,1];
 // Raw word transport declarations: typed signed-byte facades arrive in Slice 2.
 const source=['int extarith(int,int,int);int extcmp(int,int,int);int extbyte(int);int extpair(int,int,int);int extread(int *);int extwrite(int *,int);int extcall(int);int extind(int (*cb)(int),int);int extunary(int,int);char *exttext();','int word=2345;int nativebyte;char byte=255;char *message;',...expected.map((_,i)=>`int r${i};`),'int ts_cb(int x){return x+7;}','int main(){'+expressions.map((expr,i)=>`r${i}=${expr};`).join('')+'nativebyte=byte;message=exttext();return 0;}'].join('\n');
 const inputFile=path.join(root,'caller.c');fs.writeFileSync(inputFile,source);
 const compiled=new TsSccCompilerAdapter({integerModel}).compileToRel(createLogger('quiet'),{inputFile,tempDir:root});
 for(const origin of [0x100,0x2100]){
 const output=path.join(root,'probe.com');link([getBundledRuntimeArtifacts({platform:'cpm',profile:'lite'}).crtRelPath,compiled.relFile,external],output,{com:true,orgText:origin,map:true});
 const cpu=new Z80DebugCore(false);cpu.setCpm22Enabled(true);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(output),origin);cpu.setEntry(origin);expect(cpu.run(10000000).reason).toBe('BDOS 0: terminate');
 const map=fs.readFileSync(path.join(root,'probe.map'),'utf8'),address=(name:string)=>parseInt(new RegExp(`^${name}\\s*= \\$([0-9a-f]+)`,'im').exec(map)![1],16),word=(name:string)=>{const bytes=cpu.readMemory(address(name),2);return bytes[0]+256*bytes[1];};
 expected.forEach((value,i)=>expect({origin,i,expr:expressions[i],actual:word('r'+i)}).toEqual({origin,i,expr:expressions[i],actual:value}));expect(word('nativebyte')).toBe(255);expect(word('word')).toBe(2346);
 expect(cpu.readMemory(word('message'),18)).toEqual([...Buffer.from('.gchar;.1 $+5 #42\0')]);
 }
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('all 256 signed bytes, private helper SP/IX/IY preservation and memory access',()=>{
 const root=temporary();try{
 const imported=prepareForeignSccAsm(banner+'.globl f,.gchar\n.area _CODE\nf: call .gchar\nret',FOREIGN_ABI_PROFILE);
 const calls=Array.from({length:256},(_,i)=>`ld hl,#data+${i}\ncall ${imported.namespace}gchar\nld (results+${i*2}),hl`).join('\n');
 const source='.globl results\n.area _CODE\nld sp,#61440\nld ix,#4951\nld iy,#9320\n'+calls+'\nhalt\n'+imported.source+'\n.area _DATA\ndata: .db '+Array.from({length:256},(_,i)=>i).join(',')+'\nresults: .ds 512';
 const object=native(root,'byte_cpu',source),out=path.join(root,'byte_cpu.com');link([object],out,{com:true,orgText:'100H',map:true});const cpu=new Z80DebugCore(false);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(out),256);cpu.setEntry(256);expect(cpu.run(1000000).reason).toMatch(/halt/i);
 const map=fs.readFileSync(path.join(root,'byte_cpu.map'),'utf8'),address=parseInt(/^RESULTS\s*= \$([0-9a-f]+)/im.exec(map)![1],16);expect(cpu.readMemory(address,512)).toEqual(Array.from({length:256},(_,i)=>[i,i<128?0:255]).flat());
 const registers=cpu.getRegisters();expect([registers.sp,registers.ix,registers.iy]).toEqual([61440,4951,9320]);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

const helperCases:Array<{name:string;de:number;hl:number;expected:number;remainder?:number;carry?:number;memory?:number[];a?:number}>=[
 {name:'gchar',de:0,hl:0xF100,expected:52},{name:'gint',de:0,hl:0xF100,expected:0x1234},
 {name:'pchar',de:0xF100,hl:0xABCD,expected:0xABCD,memory:[0xCD,0x12]},
 {name:'pint',de:0xF100,hl:0xABCD,expected:0xABCD,memory:[0xCD,0xAB]},
 {name:'sxt',de:0,hl:0,expected:65535,a:255},
 {name:'and',de:0xF0F0,hl:0x5A5A,expected:0x5050},{name:'or',de:0xF0F0,hl:0x5A5A,expected:0xFAFA},{name:'xor',de:0xF0F0,hl:0x5A5A,expected:0xAAAA},
 {name:'sub',de:7,hl:10,expected:65533},{name:'neg',de:0,hl:7,expected:65529},{name:'com',de:0,hl:7,expected:65528},
 {name:'lneg',de:0,hl:0,expected:1},{name:'lneg',de:0,hl:65535,expected:0},{name:'bool',de:0,hl:0,expected:0},{name:'bool',de:0,hl:65535,expected:1},
 {name:'asl',de:3,hl:4,expected:48},{name:'asr',de:0x8000,hl:15,expected:65535},{name:'asr',de:0x8000,hl:0,expected:32768},
 {name:'mul',de:65535,hl:3,expected:65533},
 {name:'div',de:7,hl:3,expected:2,remainder:1},{name:'div',de:65529,hl:3,expected:65534,remainder:65535},
 // This reference signs remainder with quotient; preserve the historical ABI.
 {name:'div',de:7,hl:65533,expected:65534,remainder:65535},{name:'div',de:65529,hl:65533,expected:2,remainder:1},
 ...(['eq','ne','lt','le','gt','ge','ult','ule','ugt','uge'] as const).flatMap(name=>[[0,0],[1,2],[65535,1],[32768,32767]].map(([de,hl])=>{
  const unsigned=name.startsWith('u'),op=unsigned?name.slice(1):name;
  // Reference .cmp tests wrapped subtraction's sign, without overflow repair.
  const difference=((de-hl)&65535),less=unsigned?de<hl:!!(difference&32768),greater=unsigned?de>hl:!!(((hl-de)&65535)&32768),equal=de===hl;
  const expected=Number(op==='eq'?equal:op==='ne'?!equal:op==='lt'?less:op==='le'?equal||less:op==='gt'?greater:!less);
  return {name,de,hl,expected,...(op==='lt'||op==='ge'||op==='le'?{carry:Number(less)}:{})};
 })),
];
test.each(helperCases)('CPU ABI $name DE=$de HL=$hl',({name,de,hl,expected,remainder,carry,memory,a})=>{
 const root=temporary();try{
 const imported=prepareForeignSccAsm(banner+'.globl f,.gint\n.area _CODE\nf: call .gint\nret',FOREIGN_ABI_PROFILE);
 const object=native(root,'helper_cpu',`.area _CODE\nld sp,#61440\nld ix,#4951\nld iy,#9320\nld de,#${de}\nld hl,#${hl}\nld a,#${a??0}\ncall ${imported.namespace+name}\nhalt\n`+imported.source),out=path.join(root,'helper.com');link([object],out,{com:true,orgText:'100H'});
 const cpu=new Z80DebugCore(false);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(out),256);cpu.writeMemory(0xF100,[0x34,0x12]);cpu.setEntry(256);expect(cpu.run(1000000).reason).toMatch(/halt/i);
 const r=cpu.getRegisters();expect(r.h*256+r.l).toBe(expected);expect([r.sp,r.ix,r.iy]).toEqual([61440,4951,9320]);
 if(remainder!==undefined)expect(r.d*256+r.e).toBe(remainder);if(carry!==undefined)expect(r.f&1).toBe(carry);if(memory)expect(cpu.readMemory(0xF100,2)).toEqual(memory);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('two foreign objects own disjoint private helpers',()=>{
 const root=temporary();try{
 const objects=['left','right'].map(name=>{const directory=path.join(root,name);fs.mkdirSync(directory);return native(directory,'probe',prepareForeignSccAsm(banner+`.module probe.i\n.globl ${name},.gchar\n.area _CODE\n${name}: ld hl,#2\nadd hl,sp\ncall .gchar\nj .1\n.1: ret\nunused: ld hl,#$+5\nex (sp),hl\njp (hl)`,FOREIGN_ABI_PROFILE).source);});
 const inputFile=path.join(root,'caller.c');fs.writeFileSync(inputFile,'int left(int);\nint right(int);\nint a;int b;\nint main(){a=left(128);b=right(255);return 0;}');const compiled=new TsSccCompilerAdapter().compileToRel(createLogger('quiet'),{inputFile,tempDir:root});const out=path.join(root,'probe.com');link([getBundledRuntimeArtifacts({platform:'cpm',profile:'lite'}).crtRelPath,compiled.relFile,...objects],out,{com:true,orgText:'100H',map:true});
 const cpu=new Z80DebugCore(false);cpu.setCpm22Enabled(true);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(out),256);cpu.setEntry(256);expect(cpu.run(1000000).reason).toBe('BDOS 0: terminate');const map=fs.readFileSync(path.join(root,'probe.map'),'utf8');for(const [name,value] of [['A',65408],['B',65535]] as const){const address=parseInt(new RegExp('^'+name+'\\s*= \\$([0-9a-f]+)','im').exec(map)![1],16);expect(cpu.readMemory(address,2)).toEqual([value&255,value>>>8]);}
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('current location, quoted SCC tokens and literals survive conversion and relocation',()=>{
 const text=translateSccAsm('.area _CODE\nf: ld hl,#$+5\nex (sp),hl\njp (hl)\n.area _DATA\nmessage: .ascii ".gchar;.1 $+5 #42"\n.db $ff\nld a,#\'x\'');
 expect(text).toMatch(/__scc_pc_0:\nf: ld hl,__scc_pc_0\+5/);expect(text).toContain('DB ".gchar;.1 $+5 #42"');expect(text).toContain('DB $ff');expect(text).toContain("ld a,'x'");
});

test('strict interface schema and content-bound native format gate',()=>{
 expect(validateForeignInterface(valid())).toEqual(valid());
 expect(()=>validateForeignInterface({...valid(),data:[{local:'local_buffer',external:'buffer',direction:'import',type:'unsigned char',count:16,readonly:false}]})).not.toThrow();
 const root=temporary();try{
 const object=native(root,'object','.globl f\n.area _CODE\nf: ret');const spec={...valid(),objects:[{file:'object.rel',sha256:hash(fs.readFileSync(object))}]};const file=path.join(root,'interface.json');fs.writeFileSync(file,JSON.stringify(spec));expect(readForeignInterface(file)).toEqual({...spec,objects:[{...spec.objects[0],file:object}]});
 expect(()=>verifyNativeForeignObject(object,'0'.repeat(64))).toThrow(/hash mismatch/);
 const foreign=path.join(root,'asxxxx.rel');fs.writeFileSync(foreign,'XL2\nH 1 areas 1 global symbols\n');expect(()=>verifyNativeForeignObject(foreign,hash(fs.readFileSync(foreign)))).toThrow(/native MZ8R/);
 const empty=path.join(root,'empty.rel');fs.writeFileSync(empty,Buffer.from('4d5a385202','hex'));expect(()=>verifyNativeForeignObject(empty,hash(fs.readFileSync(empty)))).toThrow(/module/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each([
 {...valid(),version:2},{...valid(),profile:'other'},{...valid(),extra:true},
 {...valid(),effects:{}},{...valid(),objects:[{file:'x',sha256:'bad'}]},
 {...valid(),imports:[{local:'x',external:'toolongname',returns:'int',params:[]}]},
 {...valid(),imports:[{local:'x',external:'f',returns:'float',params:[]}]},
 {...valid(),imports:[{local:'x',external:'f',returns:'int',params:['void']}]},
 {...valid(),imports:[{local:'x',external:'f',returns:'int',params:[],isVariadic:true}]},
 {...valid(),imports:[{local:'x',external:'f',returns:'int',params:[]},{local:'y',external:'F',returns:'int',params:[]}]},
 {...valid(),exports:[{local:'cb',external:'ts_cb',returns:'int',params:['int']}]},
 {...valid(),imports:[{local:'x',external:'main',returns:'int',params:[]}]},
 {...valid(),data:[{local:'buf',external:'buffer',direction:'import',type:'int',count:32768,readonly:false}]},
 {...valid(),data:[{local:'buf',external:'buffer',direction:'import',type:'void',count:1,readonly:false}]},
 {...valid(),data:[{local:'buf',external:'EXTBYTE',direction:'import',type:'char',count:1,readonly:false}]},
])('invalid foreign interface rejected: %o',spec=>expect(()=>validateForeignInterface(spec)).toThrow(/Foreign|foreign/));

test('profile compile clears stale REL even on preprocessor/translator/assembly failures',()=>{
 const root=temporary();try{
 const inputFile=path.join(root,'probe.c');fs.writeFileSync(inputFile,'f(){return 0;}');const rel=path.join(root,'probe/probe.rel');fs.mkdirSync(path.dirname(rel));
 for(const failure of ['preprocess','compiler','banner','assemble']){
  fs.writeFileSync(rel,'stale');fs.writeFileSync(rel+'.abi.json','stale');
  const adapter=new ExternalSccCompilerAdapter({foreignAbi:FOREIGN_ABI_PROFILE,runTool:(command,args,cwd)=>{
   if(command==='dcpp'){if(failure==='preprocess')throw new Error('cpp failed');fs.writeFileSync(args[args.length-1],'f(){return 0;}');}
   else{if(failure==='compiler')throw new Error('compiler failed');fs.writeFileSync(path.join(cwd,'probe.asm'),failure==='banner'?'invalid':banner+'.area _CODE\nf: ret');}
  },assembleFile:()=>{throw new Error('assembler failed');}});
  expect(()=>adapter.compileToRel(createLogger('quiet'),{inputFile,tempDir:root})).toThrow();expect(fs.existsSync(rel)).toBe(false);expect(fs.existsSync(rel+'.abi.json')).toBe(false);
 }
 fs.writeFileSync(rel,'stale');fs.writeFileSync(rel+'.abi.json','stale');
 expect(()=>new ExternalSccCompilerAdapter({foreignAbi:FOREIGN_ABI_PROFILE}).compileToRel(createLogger('quiet'),{inputFile,tempDir:root,sccArgs:['-x']})).toThrow(/SP compiler flags/);expect(fs.existsSync(rel)).toBe(false);expect(fs.existsSync(rel+'.abi.json')).toBe(false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
