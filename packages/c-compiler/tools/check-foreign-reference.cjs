/* Required real-tool check. Missing tools or changed identity fail explicitly. */
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {createLogger,Z80DebugCore,link}=require('@mz80/core');
const api=require('../dist');
const root=path.resolve(__dirname,'..');
const reference=path.resolve(process.env.MZ80_SCC096_ROOT||path.resolve(root,'../../../mega-z80-examples/Z80SCC'));
const mode=process.env.MZ80_SCC096_MODE||(process.platform==='win32'?'wsl':'host');
if(!['wsl','host'].includes(mode))throw new Error('MZ80_SCC096_MODE must be host or wsl');
const lock=api.verifyForeignReferenceToolchain(reference);
const bridges=process.argv.includes('--bridges');
const fixture=path.join(root,'src/scc/__tests__/fixtures/foreign',bridges?'z80scc096-bridges':'z80scc096');
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-reference-'));
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
let compilerRoot=reference;
const executable=name=>{const value=path.join(compilerRoot,'bin',name);return mode==='wsl'?'/mnt/'+value[0].toLowerCase()+value.slice(2).replace(/\\/g,'/'):value;};
try{
 if(process.argv.includes('--rebuild')){
  compilerRoot=path.join(temporary,'rebuilt');fs.mkdirSync(path.join(compilerRoot,'bin'),{recursive:true});
  for(const [sub,name] of [['SCC','sccz80'],['PP','dcpp']]){
   const directory=path.join(compilerRoot,sub.toLowerCase());fs.mkdirSync(directory);
   const sources=[];
   for(const file of Object.keys(lock.hashes).filter(file=>file.startsWith(sub+'/')&&/\.(c|h)$/i.test(file))){const target=path.basename(file).toLowerCase();fs.copyFileSync(path.join(reference,file),path.join(directory,target));if(target.endsWith('.c'))sources.push(target);}
   const args=[...lock.sourceBuild.flags,'-o','../bin/'+name,...sources];
   const run=mode==='wsl'?spawnSync('wsl',['--cd',directory,'--exec',lock.sourceBuild.compiler,...args],{encoding:'utf8'}):spawnSync(lock.sourceBuild.compiler,args,{cwd:directory,encoding:'utf8'});
   if(run.error)throw run.error;assert.equal(run.status,0,run.stderr||run.stdout);
  }
  console.log('[foreign-reference] rebuilt dcpp/sccz80 from hash-locked C/H source using '+lock.sourceBuild.compiler+' '+lock.sourceBuild.flags.join(' '));
 }
 const inputFile=path.join(temporary,'probe.c');fs.copyFileSync(path.join(fixture,'probe.c'),inputFile);
 const external=new api.ExternalSccCompilerAdapter({foreignAbi:api.FOREIGN_ABI_PROFILE,toolMode:mode,dcppPath:executable('dcpp'),sccz80Path:executable('sccz80')}).compileToRel(createLogger('quiet'),{inputFile,tempDir:path.join(temporary,'external')});
 const generated=fs.readFileSync(external.sccAsmFile),source=fs.readFileSync(inputFile);
 const metadata=JSON.parse(fs.readFileSync(external.foreignAbi.metadataFile,'utf8'));
 assert.equal(metadata.profile,api.FOREIGN_ABI_PROFILE);assert.equal(metadata.sourceSha256,hash(source));assert.equal(metadata.sccAsmSha256,hash(generated));assert.equal(metadata.objectSha256,hash(fs.readFileSync(external.relFile)));
 if(!bridges)assert.ok(metadata.helpers.includes('gchar')&&metadata.helpers.includes('case'));assert.match(metadata.helperNamespace,/^__a4_[a-f0-9]{12}_$/);
 api.verifyNativeForeignObject(external.relFile,metadata.objectSha256);
 const identity={version:1,profile:lock.profile,sourceSha256:hash(source),sccAsmSha256:hash(generated),referenceLockSha256:hash(JSON.stringify(lock)),...(bridges?{consumerSha256:hash(fs.readFileSync(path.join(fixture,'consumer.json')))}:{})};
 if(process.argv.includes('--update')){
  fs.writeFileSync(path.join(fixture,'probe.scc.asm'),generated);
  fs.writeFileSync(path.join(fixture,'identity.json'),JSON.stringify(identity,null,2)+'\n');
 }else{
  assert.equal(generated.toString(),fs.readFileSync(path.join(fixture,'probe.scc.asm'),'utf8'),'Reference generated assembly changed');
  assert.deepEqual(identity,JSON.parse(fs.readFileSync(path.join(fixture,'identity.json'),'utf8')));
 }
 for(const integerModel of ['legacy16','c89-16'])for(const origin of [0x100,0x2100]){
  const stage=path.join(temporary,integerModel+'-'+origin);fs.mkdirSync(stage);
  const caller=path.join(stage,'caller.c'),output=path.join(stage,'probe.com');
  const consumer=bridges?JSON.parse(fs.readFileSync(path.join(fixture,'consumer.json'),'utf8')):undefined;
  fs.writeFileSync(caller,consumer?consumer.source:['int extpair(int,int,int);int extbyte(int);int extread(int *);int extcall(int);int extind(int (*p)(int),int);',
   'int a;int b;int c;int d;int e;int word=2345;',
   'int ts_cb(int x){return x+7;}',
   'int main(){a=extpair(100,20,3);b=extbyte(255);c=extread(&word);d=extcall(40);e=extind(&ts_cb,40);return 0;}'].join('\n'));
  const compiled=new api.TsSccCompilerAdapter({integerModel,foreignInterfaces:consumer?[consumer.interface]:[]}).compileToRel(createLogger('quiet'),{inputFile:caller,tempDir:stage});
  const runtime=api.getBundledRuntimeArtifacts({platform:'cpm',profile:bridges?'full':'lite'});
  const inputs=[runtime.crtRelPath,...runtime.libraryPaths,compiled.relFile,external.relFile];
  api.validateTsAbiLinkInputs(inputs);
  link(inputs,output,{com:true,orgText:origin,map:true});
  const cpu=new Z80DebugCore(false);cpu.setCpm22Enabled(true);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(output),origin);cpu.setEntry(origin);
  assert.equal(cpu.run(10000000).reason,'BDOS 0: terminate');
  const map=fs.readFileSync(path.join(stage,'probe.map'),'utf8');
  for(const [name,expected] of consumer?Object.entries(consumer.expected):[['a',443],['b',65535],['c',2345],['d',47],['e',47]]){
   const address=parseInt(new RegExp('^'+name+'\\s*= \\$([0-9a-f]+)','im').exec(map)[1],16);
   assert.deepEqual(cpu.readMemory(address,2),[expected&255,expected>>>8]);
  }
  console.log(`[foreign-reference] ${integerModel} origin=${origin.toString(16)}: real compiler, ${bridges?'typed bridges, shared data, inbound callback and nested callback restoration':'signed byte, pointer, bidirectional/indirect call'} passed`);
 }
 console.log('[foreign-reference] locked tools/source, fixture regeneration and 4 CP/M executions passed');
}finally{
 assert.equal(path.dirname(path.resolve(temporary)),path.resolve(os.tmpdir()));
 if(process.env.MZ80_FOREIGN_KEEP_TEMPS==='1')console.log('[foreign-reference] retained '+temporary);
 else fs.rmSync(temporary,{recursive:true,force:true});
}
