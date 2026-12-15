import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {assemble} from '@mz80/assembler';
import {createLogger,Z80DebugCore} from '@mz80/core';
import {FOREIGN_ABI_PROFILE,prepareForeignSccAsm,translateSccAsm,createSccArchive} from '@mz80/c-compiler';
import {compileSccProgramFromCli} from '../cli/mz80-cc';
import {buildProjectTarget,loadProjectConfig,resolveProjectTarget} from '../project';

const logger=createLogger('quiet'),fixture=path.resolve(__dirname,'../../../c-compiler/src/scc/__tests__/fixtures/foreign');
const corpus=JSON.parse(fs.readFileSync(path.join(fixture,'z80scc096-bridges/program.json'),'utf8'));
const cli=path.resolve(__dirname,'../../dist/index.js');
const hash=(file:string)=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function setup(root:string,model:'legacy16'|'c89-16'){
 const objects=['z80scc096','z80scc096-bridges'].map((directory,index)=>{
  const prepared=prepareForeignSccAsm(fs.readFileSync(path.join(fixture,directory,'probe.scc.asm'),'utf8'),FOREIGN_ABI_PROFILE);
  const a=path.join(root,'foreign'+index+'.asm'),r=path.join(root,'foreign'+index+'.rel');fs.writeFileSync(a,translateSccAsm(prepared.source));expect(assemble(logger,a,r,{relVersion:2}).errors).toEqual([]);
  fs.writeFileSync(r+'.abi.json',JSON.stringify({version:1,profile:FOREIGN_ABI_PROFILE,objectSha256:hash(r),helperNamespace:prepared.namespace,helpers:prepared.helpers,compilerFlags:[]}));return r;
 });
 fs.mkdirSync(path.join(root,'lib'));const archive=path.join(root,'lib/foreign.lib');createSccArchive(objects,archive);
 const spec=JSON.parse(fs.readFileSync(path.join(fixture,'z80scc096-bridges/consumer.json'),'utf8')).interface;
 spec.imports.push(...corpus.extraImports);if(model==='c89-16')spec.imports.find((fn:any)=>fn.local==='zero').returns='unsigned short';
 spec.objects=[{file:'../lib/foreign.lib',sha256:hash(archive)}];
 fs.mkdirSync(path.join(root,'manifests'));const manifest=path.join(root,'manifests/interface.json');fs.writeFileSync(manifest,JSON.stringify(spec));
 fs.writeFileSync(path.join(root,'foreign.h'),corpus.header);
 const units=Object.entries(corpus.units).map(([file,source])=>{const input=path.join(root,file);fs.mkdirSync(path.dirname(input),{recursive:true});fs.writeFileSync(input,source as string);return input;});
 return {manifest,units,archive,spec};
}
function run(output:string,origin=256){
 const cpu=new Z80DebugCore(false);cpu.setCpm22Enabled(true);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(output),origin);cpu.setEntry(origin);expect(cpu.run(10000000).reason).toBe('BDOS 0: terminate');
 const map=fs.readFileSync(output.replace(/\.com$/,'.map'),'utf8');for(const [name,value] of Object.entries(corpus.expected) as Array<[string,number]>){const address=parseInt(new RegExp('^'+name+'\\s*= \\$([0-9a-f]+)','im').exec(map)![1],16);expect({name,bytes:cpu.readMemory(address,2)}).toEqual({name,bytes:[value&255,value>>>8]});}
}

test.each(['legacy16','c89-16'] as const)('foreign manifest, extra sources, archive metadata and public CLI execution / %s',integerModel=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-cli-'));try{
  const {manifest,units,archive}=setup(root,integerModel);const output=path.join(root,'probe.com');
  compileSccProgramFromCli(logger,units[0],output,{compiler:'ts',integerModel,foreignInterface:[manifest],source:units.slice(1),include:[root],runtime:{platform:'cpm',profile:'full'},map:true});run(output);
  for(const origin of ['100H','2100H']){
   execFileSync(process.execPath,[cli,'cc','main.c','probe.com','--compiler','ts','--integer-model',integerModel,'--foreign-interface','manifests/interface.json','--source','left/worker.c','--source','right/worker.c','-I','.', '--runtime-platform','cpm','--runtime-profile','full','--map','--org-text',origin],{cwd:root,stdio:'pipe'});run(output,origin==='100H'?256:0x2100);
  }
  // CLI ar preserves compiler-owned member records and can be used in another manifest.
  const copied=path.join(root,'lib/copied.lib');execFileSync(process.execPath,[cli,'ar',copied,path.join(root,'foreign0.rel'),path.join(root,'foreign1.rel')],{cwd:root,stdio:'pipe'});
  const packed=JSON.parse(fs.readFileSync(copied,'utf8'));expect(packed.members.every((member:any)=>member.scc.external.profile===FOREIGN_ABI_PROFILE)).toBe(true);
  expect(fs.existsSync(archive)).toBe(true);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test.each(['legacy16','c89-16'] as const)('project relative manifests, target/CLI override and same-basename TUs / %s',integerModel=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-project-'));try{
  const {manifest}=setup(root,integerModel);fs.mkdirSync(path.join(root,'project'));
  const config=path.join(root,'project/mz80.yaml'),output=path.join(root,'project.com');
  fs.writeFileSync(config,JSON.stringify({cc:{compiler:'ts',integerModel,foreignInterfaces:['missing.json'],runtime:{platform:'cpm',profile:'full'},includeDirs:['..']},link:{com:true,map:true,orgText:'100H'},targets:{demo:{output:'../project.com',modules:['../main.c','../left/worker.c','../right/worker.c'],cc:{foreignInterfaces:['../manifests/interface.json']}}}}));
  const cfg=loadProjectConfig(config);const target=buildProjectTarget(config,cfg,'demo',logger);expect(new Set(target.modules.map(mod=>mod.object)).size).toBe(3);run(output);
  cfg.targets!.demo.cc!.foreignInterfaces=[];expect(resolveProjectTarget(config,cfg,'demo').cc!.foreignInterfaces).toEqual([]);
  cfg.targets!.demo.cc!.foreignInterfaces=['another-missing.json'];buildProjectTarget(config,cfg,'demo',logger,{cc:{foreignInterfaces:[manifest]}});run(output);
  // The build override is relative to cwd, while config entries are relative to mz80.yaml.
  execFileSync(process.execPath,[cli,'--config',config,'build','demo','--foreign-interface','manifests/interface.json'],{cwd:root,stdio:'pipe'});run(output);
  cfg.targets!.demo.cc!.foreignInterfaces=[];fs.writeFileSync(config,JSON.stringify(cfg));
  execFileSync(process.execPath,[cli,'--config',config,'build','demo','--foreign-interface','manifests/interface.json'],{cwd:root,stdio:'pipe'});run(output);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('public CLI rejects invalid profile/backend, config shape and changed native input',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-cli-diag-'));try{
  const {manifest,units,archive}=setup(root,'legacy16');const output=path.join(root,'probe.com');
  expect(()=>compileSccProgramFromCli(logger,units[0],output,{compiler:'sccz80',foreignInterface:[manifest]})).toThrow(/require TS compiler/);
  expect(()=>compileSccProgramFromCli(logger,units[0],output,{compiler:'ts',foreignAbi:FOREIGN_ABI_PROFILE})).toThrow(/requires external compiler/);
  fs.appendFileSync(archive,' ');expect(()=>compileSccProgramFromCli(logger,units[0],output,{compiler:'ts',foreignInterface:[manifest]})).toThrow(/hash mismatch/);
  const config=path.join(root,'bad.yaml');fs.writeFileSync(config,JSON.stringify({cc:{compiler:'ts',foreignInterfaces:'bad'},targets:{demo:{output:'bad.com',modules:['main.c']}}}));
  let error='';try{execFileSync(process.execPath,[cli,'--config',config,'check-config'],{cwd:root,encoding:'utf8',stdio:'pipe'});}catch(caught:any){error=String(caught.stdout)+String(caught.stderr);}
  expect(error).toMatch(/foreignInterfaces must be an array/);
  error='';try{execFileSync(process.execPath,[cli,'scc-lib','bad.lib','main.c','--foreign-abi','unknown'],{cwd:root,encoding:'utf8',stdio:'pipe'});}catch(caught:any){error=String(caught.stdout)+String(caught.stderr);}
  expect(error).toMatch(/Unknown foreign ABI profile/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
