/* Copied into an isolated consumer so require() resolves installed tarballs. */
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createLogger,Z80DebugCore,loadArchiveFile}=require('@mz80/core');
const api=require('@mz80/c-compiler');
const requested=process.argv[2]==='none'?[]:process.argv[2].split(',');
assert.deepEqual(api.availableNumericFeatures(),requested);
const source=fs.readFileSync(path.join(__dirname,'numeric-probe.c'),'utf8');
const selections=[[],...requested.map(name=>[name]),...(requested.length>=2?[requested]:[])];
const measurements=[];
for(const features of selections)for(const abi of ['ts-internal','ts-static-frame'])for(const profile of ['lite','full']){
  const name=[features.join('+')||'none',abi,profile].join('-');
  const directory=path.join(__dirname,'execution',name);fs.mkdirSync(directory,{recursive:true});
  const inputFile=path.join(directory,'probe.c'),outputFile=path.join(directory,'probe.com');
  fs.writeFileSync(inputFile,source);
  api.compileSccProgram(createLogger('quiet'),{inputFile,outputFile,tempDir:path.join(directory,'stage'),runtime:{platform:'cpm',profile,features},com:true,map:true},{compilerAdapter:new api.TsSccCompilerAdapter({abi})});
  const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(outputFile),0x100);core.setEntry(0x100);
  assert.equal(core.run(100000000).reason,'BDOS 0: terminate');
  assert.equal(core.getOutput(),(features.includes('float')?'1.25000000e+00\n':'')+(features.includes('fixed')?'1.25\n':'')+(features.includes('bcd')?'1.2500\n':'')+'CORE\n');
  const map=fs.readFileSync(outputFile.replace(/\.com$/,'.map'),'utf8');
  assert.equal(map.includes('MZ80_Q16_V1_DIV'),features.includes('fixed'));
  assert.equal(map.includes('MZ80_BCD_V1_DIV'),features.includes('bcd'));
  if(features.includes('float')){
    const address=parseInt(/^FLOAT_RESULT\s*= \$([0-9a-f]+)/im.exec(map)[1],16);
    assert.deepEqual(core.readMemory(address,4),[0,0,160,63]);
  }
  assert.equal(map.includes('MZ80_F32_V1_TRANSPORT'),false);
  if(abi==='ts-internal'&&profile==='lite')measurements.push({features,imageBytes:fs.statSync(outputFile).size});
}
for(const feature of ['fixed','bcd','float'])if(!requested.includes(feature)){
  assert.throws(()=>api.getBundledRuntimeArtifacts({platform:'cpm',profile:'lite',features:[feature]}),/not included/);
  assert.throws(()=>api.getBundledSccRuntime({platform:'cpm',profile:'lite',features:[feature]}),/not included/);
  const directory=path.join(__dirname,'rejected-'+feature);fs.mkdirSync(directory,{recursive:true});
  assert.throws(()=>api.compileCSource(createLogger('quiet'),{source:`#include <mz80_${feature}.h>\nint main(){return 0;}`,tempDir:directory}),/include/i);
}
const mutable=[];
for(const feature of requested){
  const archive=api.getBundledRuntimeArtifacts({platform:'cpm',profile:'lite',features:[feature]}).libraryPaths[0];
  for(const member of loadArchiveFile(archive).members)for(const section of member.module.sections||[])if(['DATA','BSS'].includes(section.kind))assert.equal(section.size,0);
  mutable.push({feature,dataBytes:0,bssBytes:0});
}
console.log('[numeric-consumer] '+JSON.stringify({modules:requested,measurements,mutable}));
const examples=path.resolve(path.dirname(require.resolve('@mz80/c-compiler')),'../docs/examples');
const target=JSON.parse(fs.readFileSync(path.join(examples,'cpm-target.json'),'utf8'));
const startupSource=fs.readFileSync(path.join(examples,'startup-probe.c'),'utf8');
for(const abi of ['ts-internal','ts-static-frame']){
  const directory=path.join(__dirname,'startup-'+abi);fs.mkdirSync(directory);
  const inputFile=path.join(directory,'probe.c'),outputFile=path.join(directory,'probe.com');fs.writeFileSync(inputFile,startupSource);
  api.compileSccProgram(createLogger('quiet'),{inputFile,outputFile,tempDir:path.join(directory,'stage'),runtime:{platform:'cpm',profile:'full',features:requested},...target,com:true,map:true},{compilerAdapter:new api.TsSccCompilerAdapter({abi})});
  const report=JSON.parse(fs.readFileSync(path.join(directory,'probe.memory.json'),'utf8'));
  const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);
  core.writeMemory(report.ram.start,new Uint8Array(report.ram.size).fill(0xA5));core.loadImage(fs.readFileSync(outputFile),0x100);core.setEntry(0x100);
  assert.equal(core.run(3000000).reason,'BDOS 0: terminate');
  assert.equal(core.getOutput(),'AB\nCDE READY\n'+(requested.includes('fixed')?'1.25\n':'')+(requested.includes('bcd')?'1.2500\n':''));
  assert.equal(report.heap.start,0xD000);assert.equal(report.stack.top,0xEF00);
}
console.log('[startup-consumer] poisoned BSS, initialized DATA/pointers, heap and configured entry passed both ABIs');
{
  const directory=path.join(__dirname,'search');fs.mkdirSync(directory);
  const inputFile=path.join(directory,'probe.c'),outputFile=path.join(directory,'probe.com');
  fs.writeFileSync(inputFile,'#include <stdlib.h>\n#include <stdio.h>\nint values[3]={3,1,2};int key=2;int *found;int cmp(const void *a,const void *b){return *(int *)a-*(int *)b;}int main(){qsort(values,3,2,&cmp);found=bsearch(&key,values,3,2,&cmp);putchar(values[0]+48);putchar(*found+48);putchar(values[2]+48);return 0;}');
  api.compileSccProgram(createLogger('quiet'),{inputFile,outputFile,tempDir:directory,runtime:{platform:'cpm',profile:'full'},com:true},{compilerAdapter:new api.TsSccCompilerAdapter()});
  const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(outputFile),256);core.setEntry(256);
  assert.equal(core.run(100000000).reason,'BDOS 0: terminate');assert.equal(core.getOutput(),'123');
  console.log('[search-consumer] qsort / bsearch callback passed');
}
