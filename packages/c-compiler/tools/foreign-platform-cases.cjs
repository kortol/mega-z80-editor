/* Shared data-driven platform/installed-consumer harness. Dependencies are supplied
 * by the caller so VSIX checks cannot fall back to workspace packages. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const allSelections=[[],['fixed'],['bcd'],['float'],['fixed','bcd'],['fixed','float'],['bcd','float'],['fixed','bcd','float']];
const numericSource=`
#ifdef MZ80_FEATURE_FIXED
#include <mz80_fixed.h>
mz80_q16_16 numeric_fixed;
#endif
#ifdef MZ80_FEATURE_BCD
#include <mz80_bcd.h>
mz80_bcd numeric_bcd;
#endif
#ifdef MZ80_FEATURE_FLOAT
float numeric_float=1.5f;
#endif
int numeric_result;int numeric_integer;
int numeric_test(void){
#ifdef MZ80_FEATURE_FIXED
 if(mz80_q16_from_int(&numeric_fixed,6))return 1;
 if(mz80_q16_to_int(&numeric_integer,&numeric_fixed))return 2;
 numeric_result=numeric_result+numeric_integer;
#endif
#ifdef MZ80_FEATURE_BCD
 if(mz80_bcd_from_int(&numeric_bcd,7))return 3;
 if(mz80_bcd_to_int(&numeric_integer,&numeric_bcd))return 4;
 numeric_result=numeric_result+numeric_integer;
#endif
#ifdef MZ80_FEATURE_FLOAT
 numeric_float=numeric_float*2.0f;
 numeric_integer=(int)numeric_float;
 numeric_result=numeric_result+numeric_integer;
#endif
 return 0;
}
`;
const scalarSource=`int pair(int,int,int);int read_byte(char);char narrow(int);int get_word(int *);int put_word(int *,int);int set_value(int);extern int foreign_data;
int ts_value=40;int word=2345;int *saved=&word;char byte=255;int a;int b;int c;int d;int e;int f;int g;int h;int before;int native_byte;int caller;
int main(){int keep;keep=4321;a=pair(100,20,3);b=read_byte(255);c=narrow(511);d=get_word(saved);e=put_word(saved,2346);before=foreign_data;f=set_value(9);g=foreign_data;h=ts_value;native_byte=byte;caller=keep;return 0;}`;
function createSuite({api,core,assemble,fixtureRoot}){
 const logger=core.createLogger('quiet');
 const program=JSON.parse(fs.readFileSync(path.join(fixtureRoot,'z80scc096-bridges/program.json'),'utf8'));
 const base=JSON.parse(fs.readFileSync(path.join(fixtureRoot,'z80scc096-bridges/consumer.json'),'utf8')).interface;
 function native(directory,name,source){const a=path.join(directory,name+'.asm'),r=path.join(directory,name+'.rel');fs.writeFileSync(a,api.translateSccAsm(source));assert.deepEqual(assemble(logger,a,r,{relVersion:2}).errors,[]);return r;}
 function buildCase({directory,integerModel='legacy16',abi='ts-internal',features=[],platform='cpm',profile='lite',layout='ram',exit='halt',configured=true}){
  fs.mkdirSync(directory,{recursive:true});
  const internal=abi==='ts-internal',families=internal?['z80scc096','z80scc096-bridges']:['z80scc096-scalars'];
  const namespaces=[],providerRefs=[];
  const objects=families.map((family,index)=>{
   const prepared=api.prepareForeignSccAsm(fs.readFileSync(path.join(fixtureRoot,family,'probe.scc.asm'),'utf8'),api.FOREIGN_ABI_PROFILE);
   namespaces.push(prepared.namespace);
   assert.ok(prepared.helpers.length);providerRefs.push(prepared.namespace+prepared.helpers[0]);
   const object=native(directory,'foreign'+index,prepared.source);
   fs.writeFileSync(object+'.abi.json',JSON.stringify({version:1,profile:api.FOREIGN_ABI_PROFILE,objectSha256:hash(object),helperNamespace:prepared.namespace,helpers:prepared.helpers,compilerFlags:[]}));return object;
  });
  const archive=path.join(directory,'foreign.lib');api.createSccArchive(objects,archive);
  let spec,units,expected;
  if(internal){
   spec=JSON.parse(JSON.stringify(base));spec.imports.push(...program.extraImports);if(integerModel==='c89-16')spec.imports.find(fn=>fn.local==='zero').returns='unsigned short';
   units={...program.units};expected={...program.expected};fs.writeFileSync(path.join(directory,'foreign.h'),program.header);
  }else{
   spec={version:1,profile:api.FOREIGN_ABI_PROFILE,objects:[],imports:[
    {local:'pair',external:'scpair',returns:'int',params:['int','int','int']},{local:'read_byte',external:'scbyte',returns:'int',params:['char']},
    {local:'narrow',external:'scword',returns:'char',params:['int']},{local:'get_word',external:'scread',returns:'int',params:['int *']},
    {local:'put_word',external:'scwrite',returns:'int',params:['int *','int']},{local:'set_value',external:'scset',returns:'int',params:['int']}
   ],exports:[],data:[{local:'foreign_data',external:'scdata',direction:'import',type:'int',count:1,readonly:false},{local:'ts_value',external:'shared',direction:'export',type:'int',count:1,readonly:false}],effects:{callbacks:'none'}};
   units={'main.c':scalarSource};expected={a:443,b:65535,c:255,d:2345,e:2346,before:0,f:10,g:9,h:10,native_byte:255,caller:4321,word:2346,shared:10};
  }
  spec.imports.push({local:'destroy_regs',external:'destr',returns:'int',params:['int']});
  const hostile=native(directory,'hostile','.globl destr\n.area _CODE\ndestr: ld hl,#2\nadd hl,sp\nld a,(hl)\ninc hl\nld h,(hl)\nld l,a\nld bc,#4660\nld de,#22136\nld ix,#43690\nld iy,#48059\nxor a\nret');
  spec.objects=[{file:archive,sha256:hash(archive)},{file:hostile,sha256:hash(hostile)}];
  const manifest=path.join(directory,'interface.json');fs.writeFileSync(manifest,JSON.stringify(spec));
  const finish='if(numeric_test())return 91;puts("A4OK");destroyed=destroy_regs(1234);completed=1;return 0;}';
  units['main.c']='#include <stdio.h>\n'+numericSource+'\nint destroy_regs(int);int completed;int destroyed;\n'+units['main.c'].replace('return 0;}',finish);
  const inputs=Object.entries(units).map(([file,source])=>{const target=path.join(directory,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,source);return target;});
  Object.assign(expected,{completed:1,destroyed:1234,numeric_result:(features.includes('fixed')?6:0)+(features.includes('bcd')?7:0)+(features.includes('float')?3:0)});
  const libraries=[];
  if(platform==='raw')libraries.push(native(directory,'hooks','.globl __mz80_raw_putc,__mz80_raw_getc,__mz80_raw_exit,raw_status\n.area _CODE\n__mz80_raw_putc: ld hl,#2\nadd hl,sp\nld l,(hl)\nld h,#0\nret\n__mz80_raw_getc: ld hl,#0\nret\n__mz80_raw_exit: ld hl,#2\nadd hl,sp\nld a,(hl)\ninc hl\nld h,(hl)\nld l,a\nld (raw_status),hl\nhalt\nret\n.area _BSS\nraw_status: .ds 2'));
  const rom=layout!=='ram',start=platform==='msx-bios'?(rom?0x4000:0x4030):0x100;
  const memory={code:{start,size:platform==='msx-bios'?(layout==='rom16'?0x4000:rom?0x8000:0x7FD0):0xB000,kind:rom?'rom':'ram'},ram:{start:rom?0xC000:start,size:rom?0x3000:0xF000-start},stack:{top:0xEF00,size:0x400},...(profile==='full'?{heap:{start:0xD000,size:0x800}}:{})};
  const output=path.join(directory,rom?'probe.rom':platform==='cpm'?'probe.com':'probe.bin');
  const result=api.compileSccProgram(logger,{compiler:'ts',integerModel,tsAbi:abi,foreignInterfaces:[manifest],inputFile:inputs[0],inputFiles:inputs.slice(1),includeDirs:[directory],outputFile:output,tempDir:path.join(directory,'stage'),runtime:{platform,profile,features,...(platform==='msx-bios'?{exit}:{})},libraries,map:true,...(configured?{memory,startup:{initHeap:profile==='full',msxCartridge:platform==='msx-bios'&&rom},...(platform==='msx-bios'&&!rom?{orgData:0xC000}:{})}:{com:platform==='cpm',orgText:start})});
  const map=fs.readFileSync(output.replace(/\.[^.]+$/,'.map'),'utf8');
  const report=configured?JSON.parse(fs.readFileSync(output.replace(/\.[^.]+$/,'.memory.json'),'utf8')):null;
  const address=name=>{const match=new RegExp('^'+name+'\\s*= \\$([0-9a-f]+)','im').exec(map);assert.ok(match,'Missing '+name);return parseInt(match[1],16);};
  for(const [feature,symbol] of [['fixed','MZ80_Q16_V1_FROM_INT'],['bcd','MZ80_BCD_V1_FROM_INT'],['float','MZ80_F32_V1_MUL']])assert.equal(new RegExp('^'+symbol+'\\s*=','im').test(map),features.includes(feature),feature+' selection');
  if(!features.length)assert.doesNotMatch(map,/^MZ80_(?:Q16|BCD|F32)_V1_/im);
  assert.equal(new Set(namespaces).size,families.length);
  for(const reference of providerRefs)assert.ok(new RegExp(reference+'\\s*=','i').test(map),'Missing private foreign CPU provider '+reference);
  assert.match(map,/^__SCC_DOT_GCHAR\s*=/im,'TS byte helper');
  const sectionBytes=Object.fromEntries(['TEXT','DATA','BSS'].map(kind=>[kind,parseInt(new RegExp('^__'+kind+'_size\\s*= \\$([0-9a-f]+)','im').exec(map)[1],16)]));
  return {output,result,expected,map,report,address,start,features,integerModel,abi,platform,profile,layout,exit,measurements:{integerModel,abi,platform,profile,features:features.join('+')||'none',layout,exit,...sectionBytes,imageBytes:fs.statSync(output).size}};
 }
 function verifyMemory(probe,read){
  for(const [name,value] of Object.entries(probe.expected))assert.deepEqual(Array.from(read(probe.address(name),2)),[value&255,value>>>8],name);
  if(probe.features.includes('float'))assert.deepEqual(Array.from(read(probe.address('numeric_float'),4)),[0,0,64,64]);
 }
 function executeHost(probe,{measureStack=false}={}){
  const cpu=new core.Z80DebugCore(false);cpu.setCpm22Enabled(probe.platform==='cpm');cpu.setAllowOutOfImage(true);
  cpu.writeMemory(0x100,new Uint8Array(0xEE00).fill(0xA5));cpu.loadImage(fs.readFileSync(probe.output),probe.start);
  if(probe.report)cpu.writeMemory(probe.report.bss.start,new Uint8Array(probe.report.bss.size).fill(0xA5));
  cpu.setEntry(probe.start);const stackTop=probe.report?0xEF00:cpu.getRegisters().sp;let minimum=stackTop,entered=false,stop;
  if(measureStack){for(let steps=0;steps<10000000;steps++){
   const pc=cpu.getRegisters().pc;if(pc===probe.address('main'))entered=true;
   if(entered)minimum=Math.min(minimum,cpu.getRegisters().sp);
   stop=cpu.step();if(stop.stopped)break;
  }assert.ok(stop?.stopped,'stack measurement instruction limit');}
  else stop=cpu.run(100000000);
  if(probe.platform==='cpm'){assert.equal(stop.reason,'BDOS 0: terminate');assert.equal(cpu.getOutput(),'A4OK\n');}
  else {assert.match(stop.reason,/halt/i);assert.deepEqual(cpu.readMemory(probe.address('raw_status'),2),[0,0]);}
  verifyMemory(probe,(address,size)=>cpu.readMemory(address,size));
  return {cpu,executedStackBytes:measureStack?stackTop-minimum:undefined};
 }
 return {buildCase,verifyMemory,executeHost};
}
module.exports={createSuite,allSelections};
