/* Sample-specific executed stack high-water, including caller temporaries. */
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {createLogger,Z80DebugCore}=require('@mz80/core');
const {compileSccProgram,TsSccCompilerAdapter}=require('../dist');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-float-size-'));
try {
 for(const abi of ['ts-internal','ts-static-frame'])for(const sample of ['integer','float-transport','float-equations','float-equations3']) {
  const dir=path.join(root,abi+'-'+sample);fs.mkdirSync(dir);
  const inputFile=path.join(dir,'probe.c'),outputFile=path.join(dir,'probe.com');
  if(sample==='integer')fs.writeFileSync(inputFile,'int main(){return 0;}');
  else fs.copyFileSync(path.join(__dirname,'../docs/examples',sample+'.c'),inputFile);
  compileSccProgram(createLogger('quiet'),{inputFile,outputFile,tempDir:dir,runtime:{platform:'cpm',profile:'lite',features:sample==='integer'?[]:['float']},com:true,map:true},{compilerAdapter:new TsSccCompilerAdapter({abi})});
  const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(outputFile),256);core.setEntry(256);
  const top=core.getRegisters().sp;let minimum=top,stopped=false;
  for(let steps=0;steps<100000000;steps++) {
   const result=core.step();minimum=Math.min(minimum,core.getRegisters().sp);
   if(result.stopped){assert.equal(result.reason,'BDOS 0: terminate');stopped=true;break;}
  }
  assert.ok(stopped,'step limit');
  const map=fs.readFileSync(outputFile.replace(/\.com$/,'.map'),'utf8');
  const sections=Object.fromEntries(['TEXT','DATA','BSS'].map(kind=>[kind,[...map.matchAll(new RegExp(`^__${kind}_size\\s*= \\$([0-9a-f]+)`,'gim'))].reduce((sum,m)=>sum+parseInt(m[1],16),0)]));
  console.log(JSON.stringify({abi,sample,imageBytes:fs.statSync(outputFile).size,sections,executedStackBytes:top-minimum}));
 }
}finally{fs.rmSync(root,{recursive:true,force:true});}
