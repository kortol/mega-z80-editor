/* Real openMSX/C-BIOS execution of both integer models. Serial: do not rebuild
 * dist/runtime while this matrix or check-numeric-builds consumes its archives. */
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {createLogger}=require('@mz80/core');
const {assemble}=require('@mz80/assembler');
const {compileSccProgram,TsSccCompilerAdapter,translateSccAsm}=require('../dist');
const executable=process.env.MZ80_OPENMSX||'C:\\Program Files\\openMSX\\openmsx.exe';
assert.ok(fs.existsSync(executable),'Set MZ80_OPENMSX to the openMSX executable');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-integer-msx-'));
const source=fs.readFileSync(path.join(__dirname,'../docs/examples/integer-platform-probe.c'),'utf8');
const selections=[[],['fixed'],['bcd'],['float'],['fixed','bcd'],['fixed','float'],['bcd','float'],['fixed','bcd','float']];
const tcl=value=>value.replace(/\\/g,'/').replace(/[{}]/g,'\\$&');
const measurements=[];
let passed=0;
function execute(args){return new Promise((resolve,reject)=>{
 const child=spawn(executable,args,{windowsHide:true});let stdout='',stderr='';
 const timer=setTimeout(()=>{child.kill();reject(new Error('openMSX timed out'));},20000);
 child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data);
 child.on('error',error=>{clearTimeout(timer);reject(error);});child.on('close',status=>{clearTimeout(timer);resolve({status,stdout,stderr});});
});}
async function main(){
const pending=[];
async function flush(){const results=await Promise.allSettled(pending.splice(0).map(job=>job()));const failed=results.find(item=>item.status==='rejected');if(failed)throw failed.reason;}
try{
 for(const integerModel of ['legacy16','c89-16'])for(const features of selections)for(const abi of ['ts-internal','ts-static-frame'])for(const profile of ['lite','full'])for(const layout of ['ram','rom'])for(const exit of ['halt','return']){
  if(process.argv.includes('--smoke') && !(integerModel==='c89-16' && features.length===3 && abi==='ts-internal' && profile==='full'))continue;
  const name=[integerModel,features.join('+')||'none',abi,profile,layout,exit].join('-');
  const directory=path.join(root,name);fs.mkdirSync(directory);
  const inputFile=path.join(directory,'probe.c'),outputFile=path.join(directory,layout==='rom'?'probe.rom':'probe.bin');
  fs.writeFileSync(inputFile,(profile==='full'?'#define MZ80_C1_STARTUP_HEAP 1\n':'')+source);
  const libraries=[];
  if(integerModel==='legacy16'){
   const assembly=path.join(directory,'legacy_helpers.asm'),object=path.join(directory,'legacy_helpers.rel');
   fs.writeFileSync(assembly,translateSccAsm(fs.readFileSync(path.join(__dirname,'../dist/scc/runtime/lib/search-cpu.scc.asm'),'utf8').replace(/mz80_search_cpu_/g,'.')));
   assert.deepEqual(assemble(createLogger('quiet'),assembly,object,{relVersion:2}).errors,[]);libraries.push(object);
  }
  compileSccProgram(createLogger('quiet'),{inputFile,outputFile,tempDir:directory,
   runtime:{platform:'msx-bios',profile,exit,features},libraries,map:true,...(layout==='ram'?{orgData:0xC000}:{}),
   memory:{code:{start:layout==='rom'?0x4000:0x4030,size:layout==='rom'?0x8000:0x7FD0,kind:layout==='rom'?'rom':'ram'},ram:{start:layout==='rom'?0xC000:0x4030,size:layout==='rom'?0x3000:0xAFD0},stack:{top:0xEF00,size:0x400},...(profile==='full'?{heap:{start:0xD000,size:0x800}}:{})},
   startup:{entry:'main',initHeap:profile==='full',msxCartridge:layout==='rom'},
  },{compilerAdapter:new TsSccCompilerAdapter({abi,integerModel})});
  const image=fs.readFileSync(outputFile),map=fs.readFileSync(path.join(directory,'probe.map'),'utf8');
  const report=JSON.parse(fs.readFileSync(path.join(directory,'probe.memory.json'),'utf8'));
  const address=name=>parseInt(new RegExp('^'+name+'\\s*= \\$([0-9a-f]+)','im').exec(map)[1],16);
  assert.ok(report.bss.start+report.bss.size<0xCF00,'BSS overlaps the RAM test launcher');
  if(layout==='rom'){assert.equal(image.length,32768);assert.equal(image.toString('ascii',0,2),'AB');}
  const entry=layout==='rom'?image.readUInt16LE(2):0x4030;
  const script=path.join(directory,'probe.tcl'),snapshot=path.join(directory,'screen.txt');
  const poison=`debug write_block memory ${report.bss.start} [string repeat [binary format H* a5] ${report.bss.size}]`;
  const lines=['set throttle off','set ::entered 0','set ::returned 0','set ::restored 0'];
  if(layout==='rom')lines.push(
   `debug set_bp ${entry} {} {`,' if {!$::entered} {','  set ::entered 1',poison,
   '  set ::sp [reg SP]','  set ::ix [reg IX]','  set ::iy [reg IY]','  set ::slot [debug read ioports 0xa8]',
   '  set target [expr {[debug read memory $::sp]+256*[debug read memory [expr {$::sp+1}]]}]',
   '  debug set_bp $target {} {','   set ::returned 1',
   '   set ::restored [expr {[reg SP]==$::sp+2 && [reg IX]==$::ix && [reg IY]==$::iy && ([debug read ioports 0xa8]&48)==($::slot&48)}]','  }',' }','}');
  else lines.push('after time 5 {','set slots [debug read ioports 0xa8]','set ram [expr {($slots>>6)&3}]','debug write ioports 0xa8 [expr {($slots&0xc3)|($ram<<2)|($ram<<4)}]',poison,
   `set fd [open {${tcl(outputFile)}} rb]`,'set bytes [read $fd]','close $fd','debug write_block memory 0x4030 $bytes',
   'debug write_block memory 0xcf00 [binary format H* cd30403e5a32fecf7618fd]','debug write memory 0xcffe 0',
   'reg SP 0xe000','reg IX 0x1357','reg IY 0x2468','reg PC 0xcf00','set ::entered 1','}');
  lines.push('after time 30 {',`set fd [open {${tcl(snapshot)}} w]`,'puts $fd [get_screen]',
   `puts $fd "COMPLETED=[debug read memory ${address('completed')}] CALLS=[debug read memory ${address('calls')}]"`,
   layout==='rom'?'puts $fd "ENTRY=$::entered RETURN=$::returned RESTORE=$::restored"':'puts $fd "ENTRY=$::entered MARKER=[debug read memory 0xcffe] RESTORE=[expr {[reg SP]==0xe000 && [reg IX]==0x1357 && [reg IY]==0x2468}]"',
   'close $fd','exit','}');
  fs.writeFileSync(script,lines.join('\n'));
  const args=['-machine','C-BIOS_MSX1',...(layout==='rom'?['-cart',outputFile,'-romtype','Normal']:[]),'-script',script];
  pending.push(async()=>{
  const run=await execute(args);assert.equal(run.status,0,name+': '+run.stderr+run.stdout);
  const screen=fs.readFileSync(snapshot,'utf8');
  assert.ok(screen.replace(/\s/g,'').includes('C1OK'),name+': '+screen);
  assert.ok(screen.includes('COMPLETED=1 CALLS=1'),name+': '+screen);
  assert.ok(screen.includes(layout==='rom'?`ENTRY=1 RETURN=${exit==='return'?1:0} RESTORE=${exit==='return'?1:0}`:`ENTRY=1 MARKER=${exit==='return'?90:0}`),name+': '+screen);
  if(layout==='ram'&&exit==='return')assert.ok(screen.includes('RESTORE=1'),name+': '+screen);
  measurements.push({model:integerModel,features:features.join('+')||'none',abi,profile,layout,exit,textBytes:report.text.size,dataBytes:report.data.size,bssBytes:report.bss.size,imageBytes:image.length});
  console.log(`[msx-integer] passed ${name}`);passed++;
  });
  if(pending.length===2)await flush();
 }
 await flush();
 console.log('[msx-integer-measurements] '+JSON.stringify(measurements));
 console.log(`[msx-integer] ${passed} cases passed: poisoned BSS, initialized DATA/pointers, integer/numeric checks, startup heap and exit context`);
}finally{fs.rmSync(root,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
