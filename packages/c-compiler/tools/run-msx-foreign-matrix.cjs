/* Real C-BIOS execution. Never rebuild runtime artifacts concurrently. */
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),core=require('@mz80/core'),{assemble}=require('@mz80/assembler'),api=require('../dist');
const {createSuite}=require('./foreign-platform-cases.cjs');
const executable=process.env.MZ80_OPENMSX||'C:\\Program Files\\openMSX\\openmsx.exe';assert.ok(fs.existsSync(executable),'Set MZ80_OPENMSX');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-msx-')),suite=createSuite({api,core,assemble,fixtureRoot:path.join(__dirname,'../src/scc/__tests__/fixtures/foreign')});
const tcl=value=>value.replace(/\\/g,'/').replace(/[{}]/g,'\\$&');
const measurements=[];let passed=0;
function execute(args){return new Promise((resolve,reject)=>{
 const child=spawn(executable,args,{windowsHide:true});let stdout='',stderr='';const timer=setTimeout(()=>{child.kill();reject(new Error('openMSX timed out'));},30000);
 child.stdout.on('data',value=>stdout+=value);child.stderr.on('data',value=>stderr+=value);child.on('error',error=>{clearTimeout(timer);reject(error);});child.on('close',status=>{clearTimeout(timer);resolve({status,stdout,stderr});});
});}
async function main(){const pending=[];
 const flush=async()=>{const results=await Promise.allSettled(pending.splice(0).map(job=>job()));const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;};
 try{
  for(const integerModel of ['legacy16','c89-16'])for(const abi of ['ts-internal','ts-static-frame'])for(const profile of ['lite','full'])for(const features of [[],['fixed','bcd','float']])for(const layout of ['ram','rom16','rom32'])for(const exit of ['halt','return']){
   if(layout==='rom16'&&features.length)continue;
   if(process.argv.includes('--smoke')&&!(integerModel==='c89-16'&&abi==='ts-internal'&&profile==='full'&&features.length===3&&layout!=='rom16'))continue;
   const name=[integerModel,abi,profile,features.join('+')||'none',layout,exit].join('-');
   const directory=path.join(root,name),probe=suite.buildCase({directory,integerModel,abi,profile,features,platform:'msx-bios',layout,exit});
   const image=fs.readFileSync(probe.output),rom=layout!=='ram';assert.ok(probe.report.bss.start+probe.report.bss.size<0xCF00,'BSS overlaps launcher');
   if(rom){assert.equal(image.length,layout==='rom16'?16384:32768);assert.equal(image.toString('ascii',0,2),'AB');}
   const entry=rom?image.readUInt16LE(2):0x4030,script=path.join(directory,'probe.tcl'),snapshot=path.join(directory,'screen.txt');
   const poison=`debug write_block memory ${probe.report.bss.start} [string repeat [binary format H* a5] ${probe.report.bss.size}]`;
   const lines=['set throttle off','set ::entered 0','set ::returned 0','set ::restored 0'];
   if(rom)lines.push(`debug set_bp ${entry} {} {`,' if {!$::entered} {','  set ::entered 1',poison,
    '  set ::sp [reg SP]','  set ::ix [reg IX]','  set ::iy [reg IY]','  set ::slot [debug read ioports 0xa8]',
    '  set target [expr {[debug read memory $::sp]+256*[debug read memory [expr {$::sp+1}]]}]',
    '  debug set_bp $target {} {',`   if {[debug read memory ${probe.address('completed')}]==1} {`,'    set ::returned 1',
    '    set ::restored [expr {[reg SP]==$::sp+2 && [reg IX]==$::ix && [reg IY]==$::iy && ([debug read ioports 0xa8]&48)==($::slot&48)}]','   }','  }',' }','}');
   else lines.push('after time 5 {','set slots [debug read ioports 0xa8]','set ram [expr {($slots>>6)&3}]','debug write ioports 0xa8 [expr {($slots&0xc3)|($ram<<2)|($ram<<4)}]',
    `set fd [open {${tcl(probe.output)}} rb]`,'set bytes [read $fd]','close $fd','debug write_block memory 0x4030 $bytes',poison,
    'debug write_block memory 0xcf00 [binary format H* cd30403e5a32fecf7618fd]','debug write memory 0xcffe 0',
    'reg SP 0xe000','reg IX 0x1357','reg IY 0x2468','reg PC 0xcf00','set ::entered 1','}');
   lines.push('after time 30 {',`set fd [open {${tcl(snapshot)}} w]`,'puts $fd [get_screen]');
   for(const name of Object.keys(probe.expected)){const address=probe.address(name);lines.push(`puts $fd "WORD_${name}=[expr {[debug read memory ${address}]+256*[debug read memory ${address+1}]}]"`);}
   if(features.includes('float')){const a=probe.address('numeric_float');lines.push(`puts $fd "FLOAT=[debug read memory ${a}],[debug read memory ${a+1}],[debug read memory ${a+2}],[debug read memory ${a+3}]"`);}
   lines.push(rom?'puts $fd "ENTRY=$::entered RETURN=$::returned RESTORE=$::restored"':'puts $fd "ENTRY=$::entered MARKER=[debug read memory 0xcffe] RESTORE=[expr {[reg SP]==0xe000 && [reg IX]==0x1357 && [reg IY]==0x2468}]"','close $fd','exit','}');
   fs.writeFileSync(script,lines.join('\n'));
   pending.push(async()=>{
    const run=await execute(['-machine','C-BIOS_MSX1',...(rom?['-cart',probe.output,'-romtype','Normal']:[]),'-script',script]);assert.equal(run.status,0,name+': '+run.stderr+run.stdout);
    const screen=fs.readFileSync(snapshot,'utf8').replace(/\r/g,'');assert.ok(screen.replace(/\s/g,'').includes('A4OK'),name+': '+screen);
    for(const [key,value] of Object.entries(probe.expected))assert.ok(screen.split('\n').includes(`WORD_${key}=${value}`),name+': '+key+' '+screen);
    if(features.includes('float'))assert.ok(screen.includes('FLOAT=0,0,64,64'),name+': float');
    assert.ok(screen.includes(rom?`ENTRY=1 RETURN=${exit==='return'?1:0} RESTORE=${exit==='return'?1:0}`:`ENTRY=1 MARKER=${exit==='return'?90:0}`),name+': '+screen);
    if(!rom&&exit==='return')assert.ok(screen.includes('RESTORE=1'),name+': '+screen);
    measurements.push(probe.measurements);passed++;console.log('[msx-foreign] passed '+name);
   });
   if(pending.length===2)await flush();
  }
  await flush();
  measurements.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if(process.argv.includes('--write')&&process.argv.includes('--smoke'))throw new Error('--write requires the complete matrix');
  if(process.argv.includes('--write'))fs.writeFileSync(path.join(__dirname,'../docs/scc-external-msx-measurements.json'),JSON.stringify({profile:api.FOREIGN_ABI_PROFILE,method:'Actual C-BIOS MSX1; TEXT/DATA/BSS from link map. No executed stack measurement.',rows:measurements},null,2)+'\n');
  console.log('[msx-foreign-measurements] '+JSON.stringify(measurements));console.log(`[msx-foreign] ${passed} cases passed: actual C-BIOS, RAM/ROM16/ROM32, typed bridges, numeric, DATA/BSS and return context`);
 }finally{if(process.env.MZ80_FOREIGN_KEEP_TEMPS==='1')console.log('[msx-foreign] retained '+root);else fs.rmSync(root,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
