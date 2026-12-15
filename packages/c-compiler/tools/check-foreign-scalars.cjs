const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process'),core=require('@mz80/core'),{assemble}=require('@mz80/assembler'),api=require('../dist');
const {createSuite}=require('./foreign-platform-cases.cjs');
const root=path.resolve(__dirname,'..'),fixtures=path.join(root,'src/scc/__tests__/fixtures/foreign'),fixture=path.join(fixtures,'z80scc096-scalars');
const reference=path.resolve(process.env.MZ80_SCC096_ROOT||path.resolve(root,'../../../mega-z80-examples/Z80SCC'));
const mode=process.env.MZ80_SCC096_MODE||(process.platform==='win32'?'wsl':'host');assert.ok(['host','wsl'].includes(mode));
const lock=api.verifyForeignReferenceToolchain(reference),temporary=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-scalars-'));
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');let compilerRoot=reference;
const run=(command,args,cwd)=>{const result=spawnSync(command,args,{cwd,encoding:'utf8'});if(result.error)throw result.error;assert.equal(result.status,0,result.stderr||result.stdout);};
const executable=name=>{const file=path.join(compilerRoot,'bin',name);return mode==='wsl'?'/mnt/'+file[0].toLowerCase()+file.slice(2).replace(/\\/g,'/'):file;};
try{
 if(process.argv.includes('--rebuild')){
  compilerRoot=path.join(temporary,'rebuilt');fs.mkdirSync(path.join(compilerRoot,'bin'),{recursive:true});
  for(const [sub,name] of [['SCC','sccz80'],['PP','dcpp']]){
   const directory=path.join(compilerRoot,sub.toLowerCase());fs.mkdirSync(directory);const sources=[];
   for(const file of Object.keys(lock.hashes).filter(file=>file.startsWith(sub+'/')&&/\.(c|h)$/i.test(file))){const target=path.basename(file).toLowerCase();fs.copyFileSync(path.join(reference,file),path.join(directory,target));if(target.endsWith('.c'))sources.push(target);}
   const args=[...lock.sourceBuild.flags,'-o','../bin/'+name,...sources];if(mode==='wsl')run('wsl',['--cd',directory,'--exec',lock.sourceBuild.compiler,...args],directory);else run(lock.sourceBuild.compiler,args,directory);
  }
 }
 const inputFile=path.join(temporary,'probe.c');fs.copyFileSync(path.join(fixture,'probe.c'),inputFile);
 const compiled=new api.ExternalSccCompilerAdapter({foreignAbi:api.FOREIGN_ABI_PROFILE,toolMode:mode,dcppPath:executable('dcpp'),sccz80Path:executable('sccz80')}).compileToRel(core.createLogger('quiet'),{inputFile,tempDir:path.join(temporary,'external')});
 const generated=fs.readFileSync(compiled.sccAsmFile),identity={version:1,profile:api.FOREIGN_ABI_PROFILE,sourceSha256:hash(fs.readFileSync(inputFile)),sccAsmSha256:hash(generated),referenceLockSha256:hash(JSON.stringify(lock))};
 if(process.argv.includes('--update')){fs.writeFileSync(path.join(fixture,'probe.scc.asm'),generated);fs.writeFileSync(path.join(fixture,'identity.json'),JSON.stringify(identity,null,2)+'\n');}
 else {assert.deepEqual(identity,JSON.parse(fs.readFileSync(path.join(fixture,'identity.json'),'utf8')));assert.equal(generated.toString(),fs.readFileSync(path.join(fixture,'probe.scc.asm'),'utf8'));}
 const suite=createSuite({api,core,assemble,fixtureRoot:fixtures});let passed=0;
 for(const integerModel of ['legacy16','c89-16'])for(const profile of ['lite','full']){
  const probe=suite.buildCase({directory:path.join(temporary,integerModel+'-'+profile),integerModel,abi:'ts-static-frame',profile});suite.executeHost(probe);passed++;
 }
 console.log(`[foreign-scalars] ${process.argv.includes('--rebuild')?'rebuilt':'locked'} reference, identical scalar ASM and ${passed} CP/M executions passed`);
}finally{assert.equal(path.dirname(temporary),path.resolve(os.tmpdir()));if(process.env.MZ80_FOREIGN_KEEP_TEMPS==='1')console.log('[foreign-scalars] retained '+temporary);else fs.rmSync(temporary,{recursive:true,force:true});}
