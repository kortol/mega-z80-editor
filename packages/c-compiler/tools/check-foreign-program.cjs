/* Required real-tool Slice 3 check: source -> public CLI archive -> mixed builds -> CP/M. */
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {createLogger,Z80DebugCore}=require('@mz80/core');
const api=require('../dist');
const root=path.resolve(__dirname,'..'),fixture=path.join(root,'src/scc/__tests__/fixtures/foreign');
const cli=path.resolve(root,'../cli/dist/index.js');
const reference=path.resolve(process.env.MZ80_SCC096_ROOT||path.resolve(root,'../../../mega-z80-examples/Z80SCC'));
const mode=process.env.MZ80_SCC096_MODE||(process.platform==='win32'?'wsl':'host');
assert.ok(['wsl','host'].includes(mode),'MZ80_SCC096_MODE must be host or wsl');
const lock=api.verifyForeignReferenceToolchain(reference);
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-program-reference-'));
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const run=(command,args,cwd)=>{const result=spawnSync(command,args,{cwd,encoding:'utf8'});if(result.error)throw result.error;assert.equal(result.status,0,result.stderr||result.stdout);return result;};
const command=(args,cwd=temporary)=>run(process.execPath,[cli,...args],cwd);
let compilerRoot=reference;
const executable=name=>{const value=path.join(compilerRoot,'bin',name);return mode==='wsl'?'/mnt/'+value[0].toLowerCase()+value.slice(2).replace(/\\/g,'/'):value;};
function check(output,origin,expected){
 const cpu=new Z80DebugCore(false);cpu.setCpm22Enabled(true);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(output),origin);cpu.setEntry(origin);assert.equal(cpu.run(10000000).reason,'BDOS 0: terminate');
 const map=fs.readFileSync(output.replace(/\.com$/,'.map'),'utf8');
 for(const [name,value] of Object.entries(expected)){const address=parseInt(new RegExp('^'+name+'\\s*= \\$([0-9a-f]+)','im').exec(map)[1],16);assert.deepEqual(cpu.readMemory(address,2),[value&255,value>>>8],name);}
 assert.ok((map.match(/_GCHAR\s*=/g)||[]).length>=3,'Two private foreign providers plus the TS byte helper');
}
try{
 if(process.argv.includes('--rebuild')){
  compilerRoot=path.join(temporary,'rebuilt');fs.mkdirSync(path.join(compilerRoot,'bin'),{recursive:true});
  for(const [sub,name] of [['SCC','sccz80'],['PP','dcpp']]){
   const directory=path.join(compilerRoot,sub.toLowerCase());fs.mkdirSync(directory);const sources=[];
   for(const file of Object.keys(lock.hashes).filter(file=>file.startsWith(sub+'/')&&/\.(c|h)$/i.test(file))){const target=path.basename(file).toLowerCase();fs.copyFileSync(path.join(reference,file),path.join(directory,target));if(target.endsWith('.c'))sources.push(target);}
   const args=[...lock.sourceBuild.flags,'-o','../bin/'+name,...sources];
   if(mode==='wsl')run('wsl',['--cd',directory,'--exec',lock.sourceBuild.compiler,...args],directory);else run(lock.sourceBuild.compiler,args,directory);
  }
  console.log('[foreign-program-reference] rebuilt locked dcpp/sccz80 using '+lock.sourceBuild.compiler+' '+lock.sourceBuild.flags.join(' '));
 }
 const corpusFile=path.join(fixture,'z80scc096-bridges/program.json'),corpus=JSON.parse(fs.readFileSync(corpusFile,'utf8'));
 const sources=['z80scc096','z80scc096-bridges'].map(directory=>{const target=path.join(temporary,directory,'probe.c');fs.mkdirSync(path.dirname(target));fs.copyFileSync(path.join(fixture,directory,'probe.c'),target);return target;});
 const archive=path.join(temporary,'foreign.lib'),stage=path.join(temporary,'foreign-stage');
 command(['scc-lib',archive,...sources,'--foreign-abi',api.FOREIGN_ABI_PROFILE,'--dcpp',executable('dcpp'),'--sccz80',executable('sccz80'),...(mode==='wsl'?['--wsl']:[]),'--temp-dir',stage,'--keep-temps']);
 const identities=[];
 for(const [index,directory] of ['z80scc096','z80scc096-bridges'].entries()){
  const generated=fs.readFileSync(path.join(stage,'unit-'+index,'probe/probe.scc.asm'));
  const identity=JSON.parse(fs.readFileSync(path.join(fixture,directory,'identity.json'),'utf8'));
  assert.equal(hash(fs.readFileSync(sources[index])),identity.sourceSha256);assert.equal(hash(generated),identity.sccAsmSha256);
  assert.equal(identity.referenceLockSha256,hash(JSON.stringify(lock)));assert.equal(generated.toString(),fs.readFileSync(path.join(fixture,directory,'probe.scc.asm'),'utf8'));
  identities.push({directory,sourceSha256:identity.sourceSha256,sccAsmSha256:identity.sccAsmSha256});
 }
 const packed=JSON.parse(fs.readFileSync(archive,'utf8'));assert.equal(new Set(packed.members.map(member=>member.name)).size,2);
 assert.equal(new Set(packed.members.map(member=>member.scc.external.helperNamespace)).size,2);api.verifyNativeForeignObject(archive,hash(fs.readFileSync(archive)));
 const identity={version:1,profile:api.FOREIGN_ABI_PROFILE,referenceLockSha256:hash(JSON.stringify(lock)),programSha256:hash(fs.readFileSync(corpusFile)),foreignFixtures:identities};
 const identityFile=path.join(fixture,'z80scc096-bridges/program-identity.json');
 if(process.argv.includes('--update'))fs.writeFileSync(identityFile,JSON.stringify(identity,null,2)+'\n');
 else assert.deepEqual(identity,JSON.parse(fs.readFileSync(identityFile,'utf8')));
 let executions=0;
 for(const integerModel of ['legacy16','c89-16']){
  const directory=path.join(temporary,integerModel);fs.mkdirSync(directory);fs.writeFileSync(path.join(directory,'foreign.h'),corpus.header);
  for(const [file,source] of Object.entries(corpus.units)){const target=path.join(directory,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,source);}
  const spec=JSON.parse(fs.readFileSync(path.join(fixture,'z80scc096-bridges/consumer.json'),'utf8')).interface;
  spec.imports.push(...corpus.extraImports);if(integerModel==='c89-16')spec.imports.find(fn=>fn.local==='zero').returns='unsigned short';
  spec.objects=[{file:'../foreign.lib',sha256:hash(fs.readFileSync(archive))}];
  const manifest=path.join(directory,'interface.json');fs.writeFileSync(manifest,JSON.stringify(spec));
  const callbacks=[];
  for(const file of ['left/worker.c','right/worker.c'])callbacks.push(api.compileCFile(createLogger('quiet'),{integerModel,foreignInterfaces:[manifest],foreignMode:'program',inputFile:path.join(directory,file),tempDir:path.join(directory,'callbacks-stage'),outputRelFile:path.join(directory,file.replace(/\.c$/,'.rel')),includeDirs:[directory]}).relFile);
  command(['ar',path.join(directory,'callbacks.lib'),...callbacks],directory);
  for(const origin of [256,0x2100]){
   const common=['--compiler','ts','--integer-model',integerModel,'--foreign-interface','interface.json','-I','.', '--runtime-platform','cpm','--runtime-profile','full','--map','--org-text',String(origin)];
   command(['cc','main.c','cli.com',...common,'--source','left/worker.c','--source','right/worker.c'],directory);check(path.join(directory,'cli.com'),origin,corpus.expected);executions++;
   command(['cc','main.c','archive.com',...common,'--library','callbacks.lib'],directory);check(path.join(directory,'archive.com'),origin,corpus.expected);executions++;
   const config=path.join(directory,'mz80.yaml');fs.writeFileSync(config,JSON.stringify({cc:{compiler:'ts',integerModel,foreignInterfaces:['interface.json'],includeDirs:['.'],runtime:{platform:'cpm',profile:'full'}},link:{com:true,map:true,orgText:origin},targets:{demo:{output:'project.com',modules:Object.keys(corpus.units)}}}));
   command(['--config',config,'build','demo'],directory);check(path.join(directory,'project.com'),origin,corpus.expected);executions++;
   console.log(`[foreign-program-reference] ${integerModel} origin=${origin.toString(16)}: CLI extra-TU, TS callback archive and project CP/M passed`);
  }
 }
 assert.equal(executions,12);console.log('[foreign-program-reference] locked real compiler, identical ASM, metadata/helper ownership and 12 CP/M executions passed');
}finally{
 assert.equal(path.dirname(path.resolve(temporary)),path.resolve(os.tmpdir()));
 if(process.env.MZ80_FOREIGN_KEEP_TEMPS==='1')console.log('[foreign-program-reference] retained '+temporary);else fs.rmSync(temporary,{recursive:true,force:true});
}
