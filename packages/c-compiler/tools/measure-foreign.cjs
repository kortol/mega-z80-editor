/* Exact bridge TEXT tail in a single-binding REL; no runtime/caller estimate. */
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const core=require('@mz80/core'),{createLogger,parseRelFile}=core,{assemble}=require('@mz80/assembler'),api=require('../dist');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-bridge-size-')),rows=[];
function bridgeStack(directory,compiled,module,metadata,entryName,sample){
 const logger=createLogger('quiet'),provider=path.join(directory,'provider.asm'),native=path.join(directory,'provider.rel');
 fs.writeFileSync(provider,'SECTION TEXT\nPUBLIC rawentry\nrawentry: RET\nEND\n');
 assert.deepEqual(assemble(logger,provider,native,{relVersion:2}).errors,[]);
 const runtime=api.getBundledRuntimeArtifacts({platform:'cpm',profile:'full'}),output=path.join(directory,'probe.com');
 core.link([runtime.crtRelPath,...runtime.libraryPaths,compiled.relFile,...(sample==='export'?[]:[native])],output,{com:true,orgText:256,map:true});
 const map=fs.readFileSync(path.join(directory,'probe.map'),'utf8');
 const address=name=>{const found=new RegExp('^'+name+'\\s*= \\$([0-9a-f]+)','im').exec(map);assert.ok(found,name);return parseInt(found[1],16);};
 const target=sample==='export'?address(metadata.bindings[0].entry):address('rawentry');
 function execute(entry,callee){
  const cpu=new core.Z80DebugCore(false);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(output),256);
  const top=0xE000;cpu.writeMemory(top,[0,0xF0,1,0,2,0,3,0]);cpu.writeMemory(0xF100,[0xC9]);
  for(const slot of module.symbols.filter(s=>/__A4_BRIDGE_.*_CB\d+$/i.test(s.name)))cpu.writeMemory(address(slot.name),[0,0xF1]);
  cpu.setRegisters({sp:top,pc:entry});let minimum=top,finished=false;
  for(let steps=0;steps<1000;steps++){
   const registers=cpu.getRegisters();minimum=Math.min(minimum,registers.sp);
   if(registers.pc===0xF000){assert.equal(registers.sp,top+2);finished=true;break;}
   if(registers.pc===callee){
    // Stub the callee at entry: measure bridge stack, excluding the C body.
    const bytes=cpu.readMemory(registers.sp,2);cpu.setRegisters({pc:bytes[0]+bytes[1]*256,sp:registers.sp+2});
   }else assert.equal(cpu.step().stopped,false);
  }
  assert.ok(finished,'bridge stack probe did not return');return top-minimum;
 }
 const bridgeStackBytes=execute(address(entryName),target);
 const thunk=module.symbols.find(s=>/__A4_BRIDGE_.*_THUNK\d+$/i.test(s.name));
 return {bridgeStackBytes,...(thunk?{callbackThunkStackBytes:execute(address(thunk.name),0xF100)}:{})};
}
try {
 for(const integerModel of ['legacy16','c89-16'])for(const abi of ['ts-internal','ts-static-frame'])for(const sample of ['word','byte','pointer','three',...(integerModel==='c89-16'?['signed-byte']:[]),...(abi==='ts-internal'?['export','callback']:[])]){
  const directory=path.join(root,[integerModel,abi,sample].join('-'));fs.mkdirSync(directory);
  const scalar=sample==='byte'?'char':sample==='signed-byte'?'signed char':sample==='pointer'?'int *':'int';
  const returns=sample==='three'?'int':scalar,params=sample==='three'?['int','int','int']:sample==='callback'?[{kind:'callback',returns:'int',params:['int']},'int']:[scalar];
  const mapping={local:'facade',external:'rawentry',returns,params};
  const spec={version:1,profile:api.FOREIGN_ABI_PROFILE,objects:[],imports:sample==='export'?[]:[mapping],exports:sample==='export'?[mapping]:[],data:[],effects:sample==='callback'||sample==='export'?{callbacks:'declared',callbackLifetime:'call'}:{callbacks:'none'}};
  const declaration=sample==='callback'?'int facade(int (*p)(int),int);':sample==='export'?'int facade(int x){return x+1;}':`${returns} facade(${params.join(',')});`;
  const inputFile=path.join(directory,'probe.c');fs.writeFileSync(inputFile,declaration+'int main(){return 0;}');
  const compiled=new api.TsSccCompilerAdapter({abi,integerModel,foreignInterfaces:[spec]}).compileToRel(createLogger('quiet'),{inputFile,tempDir:directory});
  const metadata=JSON.parse(fs.readFileSync(compiled.relFile+'.foreign.json'));
  const module=parseRelFile(compiled.relFile),entryName=sample==='export'?'rawentry':metadata.bindings[0].entry;
  const entry=module.symbols.find(s=>s.name.toUpperCase()===entryName.toUpperCase());assert.ok(entry);
  const text=module.sections.find(s=>s.kind==='TEXT');assert.ok(text&&text.size>entry.addr);
  // The current emitter appends all bridge instructions after the C body/helpers.
  const asm=fs.readFileSync(compiled.sccAsmFile,'utf8');assert.ok(asm.indexOf(entryName+':')>asm.indexOf('main:')||integerModel==='c89-16');
  const callbackSlots=module.symbols.filter(s=>/__A4_BRIDGE_.*_CB\d+$/i.test(s.name));
  rows.push({integerModel,abi,sample,bridgeTextBytes:text.size-entry.addr,bridgeDataBytes:0,bridgeBssBytes:callbackSlots.length*2,...bridgeStack(directory,compiled,module,metadata,entryName,sample)});
 }
 const result={profile:api.FOREIGN_ABI_PROFILE,units:'bytes',method:'Single-binding native REL: TEXT section size minus bridge entry offset; includes callback thunks. BSS: two bytes per callback binding. Stack: execute each bridge with its callee stubbed at entry, relative to entry SP; includes forwarded slots and callee return address, excludes caller arguments/return and callee body. Callback thunk is measured separately. DATA alias adds no instructions/storage.',rows};
 if(process.argv.includes('--write'))fs.writeFileSync(path.join(__dirname,'../docs/scc-external-bridge-measurements.json'),JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify(result,null,2));
}finally{fs.rmSync(root,{recursive:true,force:true});}
