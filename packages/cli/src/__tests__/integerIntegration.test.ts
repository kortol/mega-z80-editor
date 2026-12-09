import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createLogger,Z80DebugCore} from '@mz80/core';
import {compileSccProgram,TsSccCompilerAdapter} from '@mz80/c-compiler';
import {buildProjectTarget,loadProjectConfig} from '../project';
import {compileSccProgramFromCli} from '../cli/mz80-cc';
test.each(['internal','static-frame'] as const)('C1 transport through API, CLI and project / %s',abi=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-integer-cli-'));
 try {
  const input=path.join(root,'main.c'),output=path.join(root,'main.com'),config=path.join(root,'mz80.yaml');
  fs.writeFileSync(input,'#include <stdio.h>\n#include <stddef.h>\n#include <string.h>\n#ifndef MZ80_INTEGER_C89_16\n#error integer model flag missing\n#endif\nsigned char byte=255;int result;signed char rows[1][2][2]={{{1,2},{128,255}}};signed char *leaf=&rows[0][1][1];int rowResult;int leafResult;int staticResult;unsigned int arithmeticResult;unsigned int updateResult;unsigned char counter=255;unsigned int word=0xffff;unsigned int copied;unsigned int length;size_t capacity=65535U;float floating;unsigned int converted;int sizeCheck;int main(){static signed char *saved=&rows[0][1][0];result=byte;leafResult=*leaf;staticResult=*saved;arithmeticResult=65535U/2U;updateResult=(counter+=2);rowResult=rows[0][1][0];copied=word;length=strlen("abc");floating=capacity;converted=floating;sizeCheck=sizeof(char)<-1;puts("C1");return 0;}');
  const runtime={platform:'cpm' as const,profile:'full' as const,features:['float' as const]};
  const run=()=>{
   const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(output),256);core.setEntry(256);
   expect(core.run(1000000).reason).toBe('BDOS 0: terminate');expect(core.getOutput()).toBe('C1\n');
   const map=fs.readFileSync(output.replace(/\.com$/,'.map'),'utf8');
   const read=(name:string)=>core.readMemory(parseInt(new RegExp(`^${name}\\s*= \\$([0-9a-f]+)`,'im').exec(map)![1],16),2);
   expect(read('result')).toEqual([255,255]);expect(read('copied')).toEqual([255,255]);expect(read('length')).toEqual([3,0]);
   expect(read('rowResult')).toEqual([128,255]);expect(read('leafResult')).toEqual([255,255]);expect(read('staticResult')).toEqual([128,255]);expect(read('arithmeticResult')).toEqual([255,127]);expect(read('updateResult')).toEqual([1,0]);
   expect(read('converted')).toEqual([255,255]);expect(read('sizeCheck')).toEqual([1,0]);
   expect(map).not.toMatch(/__TS_I16_V1_STRLEN/i);
  };
  compileSccProgram(createLogger('quiet'),{inputFile:input,outputFile:output,tempDir:root,runtime,com:true,map:true},{compilerAdapter:new TsSccCompilerAdapter({abi:abi==='internal'?'ts-internal':'ts-static-frame',integerModel:'c89-16'})});run();
  compileSccProgramFromCli(createLogger('quiet'),input,output,{compiler:'ts',tsAbi:abi,integerModel:'c89-16',runtime,map:true});run();
  fs.writeFileSync(config,JSON.stringify({cc:{compiler:'ts',tsAbi:abi,integerModel:'c89-16',runtime},link:{com:true,map:true,orgText:"100H"},targets:{demo:{output:'main.com',modules:['main.c']}}}));
  buildProjectTarget(config,loadProjectConfig(config),'demo',createLogger('quiet'));run();
  execFileSync(process.execPath,[path.resolve(__dirname,'../../dist/index.js'),'cc',input,output,'--compiler','ts','--ts-abi',abi,'--integer-model','c89-16','--runtime-platform','cpm','--runtime-profile','full','--runtime-feature','float','--map'],{stdio:'pipe'});run();
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('invalid models and non-TS selection are diagnosed',()=>{
 expect(()=>new TsSccCompilerAdapter({integerModel:'bad' as 'c89-16'})).toThrow(/Unknown integer model/);
 expect(()=>compileSccProgramFromCli(createLogger('quiet'),'missing.c','out.com',{compiler:'sccz80',integerModel:'c89-16'})).toThrow(/requires compiler: ts/);
});

test.each(['value<1U','value/2U','value>>1','value+1U'])('C1 CLI accepts integer operators: %s',expression=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-integer-reject-'));
 try{
  const input=path.join(root,'main.c');fs.writeFileSync(input,`unsigned int value;int main(){return ${expression};}`);
  expect(()=>compileSccProgramFromCli(createLogger('quiet'),input,path.join(root,'out.com'),{compiler:'ts',integerModel:'c89-16'})).not.toThrow();
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('project target can override the inherited model',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-integer-override-'));
 try{
  fs.writeFileSync(path.join(root,'main.c'),'#ifdef MZ80_INTEGER_C89_16\n#error expected legacy model\n#endif\nint main(){return 1+2;}');
  const config=path.join(root,'mz80.yaml');
  fs.writeFileSync(config,JSON.stringify({cc:{compiler:'ts',integerModel:'c89-16',runtime:{platform:'cpm',profile:'lite'}},link:{com:true,orgText:'100H'},targets:{demo:{cc:{integerModel:'legacy16'},output:'main.com',modules:['main.c']}}}));
  expect(()=>buildProjectTarget(config,loadProjectConfig(config),'demo',createLogger('quiet'))).not.toThrow();
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
