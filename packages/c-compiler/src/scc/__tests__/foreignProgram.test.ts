import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {assemble} from '@mz80/assembler';
import {createArchive,createLogger,link,resolveLinkInputs,Z80DebugCore} from '@mz80/core';
import {compileSccProgram} from '../compileProgram';
import {TsSccCompilerAdapter} from '../tsCompilerAdapter';
import {FOREIGN_ABI_PROFILE,ForeignInterfaceSpec,prepareForeignSccAsm,verifyNativeForeignObject} from '../foreignAbi';
import {createSccArchive,loadForeignInterfaces,validateForeignLinkInputs} from '../foreignProgram';
import {validateTsAbiLinkInputs} from '../abiLinkCheck';
import {translateSccAsm} from '../translateAsm';
import {getBundledRuntimeArtifacts} from '../runtimeArtifacts';
import {ExternalSccCompilerAdapter} from '../compilerAdapter';
import {getForeignReferenceLock} from '../foreignAbi';

const logger=createLogger('quiet'),fixture=path.join(__dirname,'fixtures/foreign');
const corpus=JSON.parse(fs.readFileSync(path.join(fixture,'z80scc096-bridges/program.json'),'utf8'));
const base=JSON.parse(fs.readFileSync(path.join(fixture,'z80scc096-bridges/consumer.json'),'utf8')).interface;
const hash=(file:string)=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function native(root:string,name:string,source:string){const a=path.join(root,name+'.asm'),r=path.join(root,name+'.rel');fs.mkdirSync(path.dirname(a),{recursive:true});fs.writeFileSync(a,translateSccAsm(source,{moduleName:name}));expect(assemble(logger,a,r,{relVersion:2}).errors).toEqual([]);return r;}
function imported(root:string,directory:string){
 const prepared=prepareForeignSccAsm(fs.readFileSync(path.join(fixture,directory,'probe.scc.asm'),'utf8'),FOREIGN_ABI_PROFILE);
 const object=native(root,directory+'/probe',prepared.source);
 fs.writeFileSync(object+'.abi.json',JSON.stringify({version:1,profile:FOREIGN_ABI_PROFILE,objectSha256:hash(object),helperNamespace:prepared.namespace,helpers:prepared.helpers,compilerFlags:[]}));return object;
}
function setup(root:string,model:'legacy16'|'c89-16'){
 const archive=path.join(root,'foreign.lib');
 const foreign=[imported(root,'z80scc096'),imported(root,'z80scc096-bridges')];
 const unused=native(root,'unused','.globl unused,badcall\n.area _CODE\nunused: call badcall\nret');
 createSccArchive([...foreign,unused],archive);
 // An incompatible, unselected member must not participate in link preflight.
 const packed=JSON.parse(fs.readFileSync(archive,'utf8'));packed.members[2].scc={external:{version:1,profile:'unknown',objectSha256:hash(unused)}};fs.writeFileSync(archive,JSON.stringify(packed));
 const spec:ForeignInterfaceSpec=JSON.parse(JSON.stringify(base));spec.imports.push(...corpus.extraImports);
 if(model==='c89-16')spec.imports.find(fn=>fn.local==='zero')!.returns='unsigned short';
 spec.objects=[{file:archive,sha256:hash(archive)}];
 fs.writeFileSync(path.join(root,'foreign.h'),corpus.header);
 const units=Object.entries(corpus.units).map(([file,source])=>{const input=path.join(root,file);fs.mkdirSync(path.dirname(input),{recursive:true});fs.writeFileSync(input,source as string);return input;});
 const manifest=path.join(root,'interface.json');fs.writeFileSync(manifest,JSON.stringify({...spec,objects:[{...spec.objects[0],file:'foreign.lib'}]}));
 return {spec,manifest,archive,units};
}
function run(output:string,origin=256){
 const cpu=new Z80DebugCore(false);cpu.setCpm22Enabled(true);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(output),origin);cpu.setEntry(origin);expect(cpu.run(10000000).reason).toBe('BDOS 0: terminate');
 const map=fs.readFileSync(output.replace(/\.com$/,'.map'),'utf8');
 for(const [name,value] of Object.entries(corpus.expected) as Array<[string,number]>){const address=parseInt(new RegExp('^'+name+'\\s*= \\$([0-9a-f]+)','im').exec(map)![1],16);expect({name,bytes:cpu.readMemory(address,2)}).toEqual({name,bytes:[value&255,value>>>8]});}
 expect(map).not.toMatch(/^UNUSED\s*=/m);return map;
}
test('program corpus and both real-tool fixtures are content-bound',()=>{
 const identity=JSON.parse(fs.readFileSync(path.join(fixture,'z80scc096-bridges/program-identity.json'),'utf8'));
 expect(identity.programSha256).toBe(hash(path.join(fixture,'z80scc096-bridges/program.json')));
 expect(identity.referenceLockSha256).toBe(createHash('sha256').update(JSON.stringify(getForeignReferenceLock())).digest('hex'));
 for(const row of identity.foreignFixtures){expect(row.sourceSha256).toBe(hash(path.join(fixture,row.directory,'probe.c')));expect(row.sccAsmSha256).toBe(hash(path.join(fixture,row.directory,'probe.scc.asm')));}
});
test.each(['legacy16','c89-16'] as const)('program API, three TUs, two foreign CPU providers and lazy archive / %s',integerModel=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-program-'));try{
  const setupResult=setup(root,integerModel),{manifest,units}=setupResult;
  const output=path.join(root,'probe.com');
  for(const origin of [256,0x2100]){
   const result=compileSccProgram(logger,{compiler:'ts',integerModel,inputFile:units[0],inputFiles:units.slice(1),foreignInterfaces:[manifest],includeDirs:[root],tempDir:path.join(root,'stage'),outputFile:output,runtime:{platform:'cpm',profile:'full'},com:true,map:true,orgText:origin});
   expect(new Set(result.relFiles).size).toBe(3);const map=run(output,origin);expect(map.match(/_GCHAR\s*=/g)?.length).toBeGreaterThanOrEqual(3);
  }
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test.each(['legacy16','c89-16'] as const)('TS export/callback bridges extracted from a native archive / %s',integerModel=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-archive-'));try{
  const {spec,manifest,units}=setup(root,integerModel);
  const adapter=new TsSccCompilerAdapter({integerModel,foreignInterfaces:[spec],foreignMode:'program'});
  const objects=units.slice(1).map(inputFile=>adapter.compileToRel(logger,{inputFile,tempDir:path.join(root,'workers'),outputRelFile:path.join(path.dirname(inputFile),'worker.rel'),includeDirs:[root]}).relFile);
  const archive=path.join(root,'callbacks.lib');createSccArchive(objects,archive);
  const packed=JSON.parse(fs.readFileSync(archive,'utf8'));expect(new Set(packed.members.map((member:any)=>member.name)).size).toBe(2);expect(packed.members.every((member:any)=>member.scc.typed.kind==='ts-foreign')).toBe(true);
  const output=path.join(root,'probe.com');compileSccProgram(logger,{compiler:'ts',integerModel,inputFile:units[0],foreignInterfaces:[manifest],includeDirs:[root],libraries:[archive],tempDir:path.join(root,'main-stage'),outputFile:output,runtime:{platform:'cpm',profile:'full'},com:true,map:true});run(output);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each(['legacy16','c89-16'] as const)('static initializer relocates a callback defined in another TU / %s',integerModel=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-static-pointer-'));try{
  const {manifest,units}=setup(root,integerModel);
  fs.writeFileSync(units[0],fs.readFileSync(units[0],'utf8').replace('int main(){','int (*selected)(int)=&nested;int main(){').replace('twice(&nested,2)','twice(selected,2)'));
  const output=path.join(root,'probe.com');compileSccProgram(logger,{compiler:'ts',integerModel,inputFile:units[0],inputFiles:units.slice(1),foreignInterfaces:[manifest],includeDirs:[root],tempDir:path.join(root,'stage'),outputFile:output,runtime:{platform:'cpm',profile:'full'},com:true,map:true});run(output);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('archive format/hash and duplicate mapping gates',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-gates-'));try{
  const {spec,manifest,archive}=setup(root,'legacy16');expect(()=>verifyNativeForeignObject(archive,hash(archive))).not.toThrow();
  expect(()=>loadForeignInterfaces([manifest,manifest])).toThrow(/duplicate\/case-folded/);
  expect(()=>loadForeignInterfaces([{...spec,objects:[{file:archive,sha256:'0'.repeat(64)}]}])).toThrow(/hash mismatch/);
  const plain=path.join(root,'plain.lib');fs.writeFileSync(plain,'ASxxxx external object');expect(()=>verifyNativeForeignObject(plain,hash(plain))).toThrow();
  const object=imported(root,'z80scc096');const metadata=JSON.parse(fs.readFileSync(object+'.abi.json','utf8'));metadata.objectSha256='0'.repeat(64);fs.writeFileSync(object+'.abi.json',JSON.stringify(metadata));expect(()=>createSccArchive([object],path.join(root,'bad.lib'))).toThrow(/metadata object hash mismatch/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('backend changes remove stale companion metadata and failed imports leave no prior REL',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-stale-'));try{
  const inputFile=path.join(root,'main.c');fs.writeFileSync(inputFile,'int facade(int);int main(){return facade(3);}');
  const spec:ForeignInterfaceSpec={version:1,profile:FOREIGN_ABI_PROFILE,objects:[],imports:[{local:'facade',external:'raw',returns:'int',params:['int']}],exports:[],data:[],effects:{callbacks:'none'}};
  const adapter=new TsSccCompilerAdapter({foreignInterfaces:[spec]});const compiled=adapter.compileToRel(logger,{inputFile,tempDir:root});
  fs.writeFileSync(compiled.relFile+'.abi.json','stale external metadata');adapter.compileToRel(logger,{inputFile,tempDir:root});expect(fs.existsSync(compiled.relFile+'.abi.json')).toBe(false);
  expect(()=>createSccArchive([compiled.relFile],path.join(root,'typed.lib'))).not.toThrow();
  const external=new ExternalSccCompilerAdapter({foreignAbi:FOREIGN_ABI_PROFILE,runTool:()=>{throw new Error('required compiler missing');}});
  expect(()=>external.compileToRel(logger,{inputFile,tempDir:path.join(root,'external'),outputRelFile:compiled.relFile})).toThrow(/required compiler missing/);
  expect(fs.existsSync(compiled.relFile)).toBe(false);expect(fs.existsSync(compiled.relFile+'.foreign.json')).toBe(false);
  const original=fs.readFileSync(inputFile,'utf8');
  expect(()=>external.compileToRel(logger,{inputFile,tempDir:path.join(root,'protected'),outputRelFile:inputFile.toUpperCase()})).toThrow(/overwrite its input/);
  expect(fs.readFileSync(inputFile,'utf8')).toBe(original);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('losing managed bridge metadata while archiving is diagnosed',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-lost-metadata-'));try{
  const {spec,manifest,units}=setup(root,'legacy16');const adapter=new TsSccCompilerAdapter({foreignInterfaces:[spec],foreignMode:'program'});
  const workers=units.slice(1).map(inputFile=>adapter.compileToRel(logger,{inputFile,tempDir:root,includeDirs:[root]}).relFile);
  const archive=path.join(root,'unannotated.lib');createArchive(workers,archive);
  expect(()=>compileSccProgram(logger,{compiler:'ts',inputFile:units[0],foreignInterfaces:[manifest],includeDirs:[root],libraries:[archive],tempDir:path.join(root,'main-stage'),outputFile:path.join(root,'probe.com'),runtime:{platform:'cpm',profile:'full'},com:true})).toThrow(/missing typed metadata/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each(['profile','contract','model','duplicate','unresolved','shared-helper'] as const)('selected member diagnosis: %s',problem=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-diag-'));try{
  const {spec,units}=setup(root,'legacy16');
  const adapter=new TsSccCompilerAdapter({foreignInterfaces:[spec],foreignMode:'program'});
  const objects=units.map(inputFile=>adapter.compileToRel(logger,{inputFile,tempDir:path.join(root,'stage'),includeDirs:[root]}).relFile);
  const runtime=getBundledRuntimeArtifacts({platform:'cpm',profile:'full'});const files=[runtime.crtRelPath,...runtime.libraryPaths,...objects,spec.objects[0].file];
  if(problem==='profile'){
   const metadata=JSON.parse(fs.readFileSync(objects[0]+'.foreign.json','utf8'));metadata.profile='unknown';fs.writeFileSync(objects[0]+'.foreign.json',JSON.stringify(metadata));
  }else if(problem==='contract'){
   const metadata=JSON.parse(fs.readFileSync(objects[1]+'.foreign.json','utf8'));metadata.bindings[0].contract='mismatched';fs.writeFileSync(objects[1]+'.foreign.json',JSON.stringify(metadata));
  }else if(problem==='model'){
   const metadata=JSON.parse(fs.readFileSync(objects[1]+'.foreign.json','utf8'));metadata.integerModel='c89-16';fs.writeFileSync(objects[1]+'.foreign.json',JSON.stringify(metadata));
  }else if(problem==='duplicate')files.push(native(root,'duplicate','.globl other\n.area _CODE\nother: ret'));
  else if(problem==='unresolved')files.splice(files.indexOf(objects[1]),1);
  else{
   const raw=native(root,'wrong','.globl rogue,.gchar\n.area _CODE\nrogue: call .gchar\nret');spec.objects.push({file:raw,sha256:hash(raw)});files.push(raw);
  }
  expect(()=>validateForeignLinkInputs(files,[spec])).toThrow(/profile|contract|mixed integer|duplicate symbol|unresolved symbol|helpers must be private/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('ABI preflight ignores references in unused archive members but retains mismatch candidates',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-lazy-'));try{
  const unused=native(root,'unused','.globl unused,rawentry\n.area _CODE\nunused: call rawentry\nret');
  const definition=native(root,'definition','.globl __ts_static_frame_v1_rawentry\n.area _CODE\n__ts_static_frame_v1_rawentry: ret');
  const archive=path.join(root,'unused.lib');createSccArchive([unused,definition],archive);
  const main=native(root,'main','.globl main\n.area _CODE\nmain: ret');
  expect(resolveLinkInputs([main,archive])).toHaveLength(1);expect(()=>validateTsAbiLinkInputs([main,archive])).not.toThrow();
  const caller=native(root,'caller','.globl rawentry\n.area _CODE\ncall rawentry\nret');expect(()=>validateTsAbiLinkInputs([caller,archive])).toThrow(/ABI mismatch/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each((['legacy16','c89-16'] as const).flatMap(integerModel=>(['ts-internal','ts-static-frame'] as const).map(abi=>({integerModel,abi}))))('independent register destruction and SP/argument sentinel / %o',({integerModel,abi})=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-registers-'));try{
  const raw=native(root,'hostile','.globl hostile\n.area _CODE\nhostile: ld hl,#2\nadd hl,sp\nld a,(hl)\ninc hl\nld h,(hl)\nld l,a\nld bc,#4660\nld de,#22136\nld ix,#43690\nld iy,#48059\nxor a\nret');
  const spec:ForeignInterfaceSpec={version:1,profile:FOREIGN_ABI_PROFILE,objects:[{file:raw,sha256:hash(raw)}],imports:[{local:'take_word',external:'hostile',returns:'int',params:['int']}],exports:[],data:[],effects:{callbacks:'none'}};
  const inputFile=path.join(root,'main.c');fs.writeFileSync(inputFile,'int take_word(int);int value;int main(){int keep;keep=4321;value=take_word(1234)+keep;return 0;}');
  const output=path.join(root,'program.com');const compiled=compileSccProgram(logger,{compiler:'ts',integerModel,tsAbi:abi,foreignInterfaces:[spec],inputFile,outputFile:output,tempDir:root,runtime:{platform:'cpm',profile:'lite'},com:true,map:true});
  const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(output),256);core.setEntry(256);expect(core.run(1000000).reason).toBe('BDOS 0: terminate');
  const map=fs.readFileSync(output.replace(/\.com$/,'.map'),'utf8'),address=parseInt(/^VALUE\s*= \$([0-9a-f]+)/im.exec(map)![1],16);expect(core.readMemory(address,2)).toEqual([179,21]);
  const metadata=JSON.parse(fs.readFileSync(compiled.relFile+'.foreign.json','utf8'));const entry=metadata.bindings.find((binding:any)=>binding.local==='take_word').entry;
  const caller=native(root,'sentinel',`.globl ${entry},result\n.area _CODE\nld sp,#61440\nld hl,#4951\npush hl\nld hl,#1234\npush hl\ncall ${entry}\npop bc\npop de\nld (result),hl\nhalt\n.area _DATA\nresult: .ds 2`);
  const bare=path.join(root,'bare.com');const runtime=getBundledRuntimeArtifacts({platform:'cpm',profile:'lite'});link([caller,compiled.relFile,raw,runtime.crtRelPath],bare,{com:true,orgText:'100H'});
  const cpu=new Z80DebugCore(false);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(bare),256);cpu.setEntry(256);expect(cpu.run(1000000).reason).toMatch(/halt/i);
  const r=cpu.getRegisters();expect([r.sp,r.h*256+r.l,r.d*256+r.e,r.ix,r.iy,r.a,r.f&65]).toEqual([61440,1234,4951,43690,48059,0,64]);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
