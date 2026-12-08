/* C-BIOS boot followed by loading a flat image into mapped RAM. */
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {createLogger}=require('@mz80/core');
const {compileSccProgram,TsSccCompilerAdapter}=require('../dist');
const executable=process.env.MZ80_OPENMSX||'C:\\Program Files\\openMSX\\openmsx.exe';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-float-ram-'));
const tcl=p=>p.replace(/\\/g,'/');
try {
 for(const abi of ['ts-internal','ts-static-frame'])for(const profile of ['lite','full'])for(const exit of ['halt','return']) {
  const name=[abi,profile,exit].join('-'),dir=path.join(root,name);fs.mkdirSync(dir);
  const inputFile=path.join(dir,'probe.c'),outputFile=path.join(dir,'probe.bin');
  fs.copyFileSync(path.join(__dirname,'../docs/examples/numeric-probe.c'),inputFile);
  compileSccProgram(createLogger('quiet'),{inputFile,outputFile,tempDir:dir,runtime:{platform:'msx-bios',profile,exit,features:['float']},orgText:'8030H',orgData:'D000H',orgBss:'D200H',map:true},{compilerAdapter:new TsSccCompilerAdapter({abi})});
  const script=path.join(dir,'probe.tcl'),screen=path.join(dir,'screen.txt');
  fs.writeFileSync(script,[
   // Emulated time makes boot and completion independent of host CPU load.
   'set throttle off','after time 5 {',
   `set fd [open {${tcl(outputFile)}} rb]`,'set bytes [read $fd]','close $fd',
   'debug write_block memory 0x8030 $bytes',
   'for {set i 0xd200} {$i < 0xd800} {incr i} {debug write memory $i 0}',
   'debug write_block memory 0xd7e0 [binary format H* cd30803e5a32fed77618fd]',
   'reg SP 0xef00','reg PC 0xd7e0','}',
   'after time 120 {',`set fd [open {${tcl(screen)}} w]`,'puts $fd [get_screen]',
   'puts $fd "MARKER=[debug read memory 0xd7fe]"','close $fd','exit','}',
  ].join('\n'));
  const run=spawnSync(executable,['-machine','C-BIOS_MSX1','-script',script],{encoding:'utf8',timeout:20000,windowsHide:true});
  if(run.error)throw run.error;assert.equal(run.status,0,run.stderr);
  const output=fs.readFileSync(screen,'utf8');
  assert.ok(output.replace(/\s/g,'').includes('1.25000000e+00CORE'),output);
  assert.ok(output.includes(`MARKER=${exit==='return'?90:0}`),output);
  console.log(`[msx-float-ram] passed ${name}`);
 }
}finally{fs.rmSync(root,{recursive:true,force:true});}
