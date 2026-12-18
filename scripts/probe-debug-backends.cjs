/* Design audit, not a production XML client. Only the fixed fixture below is
 * evaluated; the XML reader accepts the flat reply/update/log messages it uses. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const fixture={base:0xC100,breakpoint:0xC106,stepped:0xC107,result:0xC200,bytes:Buffer.from('f33e2a3200c23cc300c1','hex')};

function internal(){
 const {Z80DebugCore}=require(path.join(root,'packages/core/dist'));
 const {Z80DebugSession}=require(path.join(root,'packages/core/dist/debugger/debugSession'));
 const cpu=new Z80DebugCore(false);cpu.loadImage(fixture.bytes,fixture.base);cpu.setEntry(fixture.base);
 const session=new Z80DebugSession(cpu);session.setRegisters({sp:0xE000});
 session.writeMemory(fixture.result,[0]);assert.deepEqual(session.readMemory(fixture.base,fixture.bytes.length),Array.from(fixture.bytes));
 const bp=session.addBreakpoint({kind:'exec',addr:fixture.breakpoint,enabled:true});
 assert.equal(session.run(100).stop.kind,'breakpoint');assert.equal(session.getRegisters().pc,fixture.breakpoint);
 assert.equal(session.getRegisters().a,42);assert.deepEqual(session.readMemory(fixture.result,1),[42]);
 assert.equal(session.stepInstruction(1).stop.kind,'step');assert.equal(session.getRegisters().pc,fixture.stepped);assert.equal(session.getRegisters().a,43);
 session.removeBreakpoint(bp.id);session.addBreakpoint({kind:'exec',addr:fixture.base,enabled:true});
 assert.equal(session.run(100).stop.kind,'breakpoint');assert.equal(session.getRegisters().pc,fixture.base);
 return {backend:'internal',load:true,breakpointPC:fixture.breakpoint,stepPC:fixture.stepped,aAfterStep:43,memory:42,resumePC:fixture.base};
}

const escapeXml=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const unescapeXml=s=>s.replace(/&#x([0-9a-f]+);|&#([0-9]+);|&(lt|gt|quot|apos|amp);/gi,(_,hex,dec,name)=>hex?String.fromCodePoint(parseInt(hex,16)):dec?String.fromCodePoint(Number(dec)):({lt:'<',gt:'>',quot:'"',apos:"'",amp:'&'})[name.toLowerCase()]);
async function openmsx(){
 const executable=process.env.MZ80_OPENMSX||(process.platform==='win32'?'C:/Program Files/openMSX/openmsx.exe':'openmsx');
 const child=spawn(executable,['-machine','C-BIOS_MSX1','-control','stdio'],{windowsHide:true});
 let buffer='',stderr='',pending=null,closed=false,exitCode=null;
 const updates=[];
 const exited=new Promise(resolve=>child.once('close',code=>{closed=true;exitCode=code;pending?.reject(new Error('openMSX closed: '+code+' '+stderr));resolve();}));
 child.stderr.on('data',b=>stderr+=b.toString());child.stdin.on('error',e=>pending?.reject(e));
 child.on('error',error=>pending?.reject(error));
 child.stdout.on('data',chunk=>{
  buffer+=chunk.toString();if(buffer.length>=1024*1024){pending?.reject(new Error('audit XML buffer limit'));child.kill();return;}
  const pattern=/<(reply|update|log)\b([^>]*)>([\s\S]*?)<\/\1>/g;let match,last=0;
  while((match=pattern.exec(buffer))){last=pattern.lastIndex;const body=unescapeXml(match[3]);
   if(match[1]==='reply'&&pending){const request=pending;pending=null;clearTimeout(request.timer);if(/result="ok"/.test(match[2]))request.resolve(body);else request.reject(new Error(body));}
   if(match[1]==='update')updates.push({attributes:match[2],body});
  }
  if(last)buffer=buffer.slice(last);
 });
 const command=source=>new Promise((resolve,reject)=>{
  assert.equal(pending,null,'audit commands must be serialized');if(closed)return reject(new Error('openMSX already closed'));
  const timer=setTimeout(()=>{pending=null;reject(new Error('openMSX command timed out: '+source+' '+stderr));},5000);
  pending={resolve,reject,timer};child.stdin.write('<command>'+escapeXml(source)+'</command>\n');
 });
 const until=async(predicate,label)=>{const deadline=Date.now()+5000;while(Date.now()<deadline){if(await predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('Timed out: '+label);};
 child.stdin.write('<openmsx-control>\n');
 try{
  const version=(await command('openmsx_info version')).trim();
  await command('openmsx_update enable status');await command('set throttle off');await command('set power on');
  await command('after time 2 {debug break}');await until(async()=>Number(await command('debug breaked'))===1,'boot pause');
  await command(`debug write_block memory ${fixture.base} [binary format H* ${fixture.bytes.toString('hex')}]`);
  assert.equal((await command(`binary encode hex [debug read_block memory ${fixture.base} ${fixture.bytes.length}]`)).trim(),fixture.bytes.toString('hex'));
  await command(`debug write memory ${fixture.result} 0`);await command(`reg PC ${fixture.base}`);await command('reg SP 57344');
  const bp=(await command('debug set_bp '+fixture.breakpoint)).trim();
  await command('debug cont');await until(async()=>Number(await command('reg PC'))===fixture.breakpoint&&Number(await command('debug breaked'))===1,'breakpoint');
  assert.equal(Number(await command('reg A')),42);assert.equal(Number(await command('debug read memory '+fixture.result)),42);
  await command('debug step');await until(async()=>Number(await command('reg PC'))===fixture.stepped&&Number(await command('debug breaked'))===1,'single step');
  assert.equal(Number(await command('reg A')),43);await command('debug remove_bp '+bp);
  const again=(await command('debug set_bp '+fixture.base)).trim();await command('debug cont');
  await until(async()=>Number(await command('reg PC'))===fixture.base&&Number(await command('debug breaked'))===1,'resume');
  await command('debug remove_bp '+again);await command('debug cont');await command('debug break');
  await until(async()=>Number(await command('debug breaked'))===1,'pause');
  assert.ok(updates.some(update=>/name="cpu"/.test(update.attributes)&&update.body==='suspended'),'missing suspend update');
  const result={backend:'openmsx',version,machine:'C-BIOS_MSX1',transport:'XML stdio',load:true,breakpointPC:fixture.breakpoint,stepPC:fixture.stepped,aAfterStep:43,memory:42,resumePC:fixture.base,pause:true,statusUpdates:true};
  await command('exit');child.stdin.end();await Promise.race([exited,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('openMSX exit timed out')),5000);timer.unref();})]);assert.equal(exitCode,0);
  return result;
 }finally{if(pending){clearTimeout(pending.timer);pending=null;}child.stdin.end();if(!closed){child.kill();await exited;}}
}

async function main(){
 if(process.argv.includes('--write')&&process.argv.includes('--internal-only'))throw new Error('--write requires both backends');
 // A console-free parent avoids openMSX 21.0's Windows AttachConsole/CONOUT$
 // redirection replacing the protocol stdout. This helper remains hidden.
 if(process.platform==='win32'&&!process.argv.includes('--worker')){
  const worker=spawn(process.execPath,[__filename,...process.argv.slice(2),'--worker'],{detached:true,windowsHide:true,stdio:['ignore','pipe','pipe']});
  worker.stdout.pipe(process.stdout);worker.stderr.pipe(process.stderr);worker.on('error',error=>{console.error(error);process.exitCode=1;});
  await new Promise(resolve=>worker.once('close',code=>{process.exitCode=code??1;resolve();}));return;
 }
 const results=[internal()];if(!process.argv.includes('--internal-only'))results.push(await openmsx());
 const report={auditVersion:1,scope:'fixed ASM fixture, direct repository backend audit; no DAP/project integration claim',fixture:{base:fixture.base,bytes:fixture.bytes.toString('hex'),resultAddress:fixture.result},results};
 if(process.argv.includes('--write'))fs.writeFileSync(path.join(root,'docs/spec/dual-debug-audit.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
