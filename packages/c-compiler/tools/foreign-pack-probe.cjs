/* Executed in the clean tarball consumer; no workspace module resolution. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const api=require('@mz80/c-compiler');const {assemble}=require('@mz80/assembler');const {createLogger,link,Z80DebugCore}=require('@mz80/core');
const directory=path.join(__dirname,'foreign-import');fs.mkdirSync(directory);
const imported=api.prepareForeignSccAsm(fs.readFileSync(path.join(__dirname,'foreign-probe.scc.asm'),'utf8'),api.FOREIGN_ABI_PROFILE);
const assembly=path.join(directory,'foreign.asm'),object=path.join(directory,'foreign.rel');fs.writeFileSync(assembly,api.translateSccAsm(imported.source,{moduleName:'foreign'}));
assert.deepEqual(assemble(createLogger('quiet'),assembly,object,{relVersion:2}).errors,[]);
const spec={version:1,profile:api.FOREIGN_ABI_PROFILE,objects:[],imports:[
 {local:'read_byte',external:'extbyte',returns:'int',params:['char']},
 {local:'apply',external:'extind',returns:'int',params:[{kind:'callback',returns:'char',params:['char']},'int']},
 {local:'direct_back',external:'extcall',returns:'int',params:['int']}
],exports:[{local:'typed_callback',external:'ts_cb',returns:'int',params:['int']}],data:[],effects:{callbacks:'declared',callbackLifetime:'call'}};
for(const integerModel of ['legacy16','c89-16']){
 const stage=path.join(directory,integerModel);fs.mkdirSync(stage);
 const inputFile=path.join(stage,'caller.c'),output=path.join(stage,'probe.com');
 fs.writeFileSync(inputFile,'int read_byte(char);int apply(char (*p)(char),int);int direct_back(int);int value;int answer;int direct;int typed_callback(int x){return x+7;}char byte_cb(char x){return x+7;}int main(){value=read_byte(255);answer=apply(&byte_cb,511);direct=direct_back(40);return 0;}');
 const compiled=new api.TsSccCompilerAdapter({integerModel,foreignInterfaces:[spec]}).compileToRel(createLogger('quiet'),{inputFile,tempDir:stage});
 const inputs=[api.getBundledRuntimeArtifacts({platform:'cpm',profile:'lite'}).crtRelPath,compiled.relFile,object];api.validateTsAbiLinkInputs(inputs);
 link(inputs,output,{com:true,orgText:'100H',map:true});
 const cpu=new Z80DebugCore(false);cpu.setCpm22Enabled(true);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(output),256);cpu.setEntry(256);assert.equal(cpu.run(10000000).reason,'BDOS 0: terminate');
 const map=fs.readFileSync(path.join(stage,'probe.map'),'utf8');for(const [name,value] of [['VALUE',65535],['ANSWER',6],['DIRECT',47]]){const address=parseInt(new RegExp('^'+name+'\\s*= \\$([0-9a-f]+)','im').exec(map)[1],16);assert.deepEqual(cpu.readMemory(address,2),[value&255,value>>>8]);}
}
console.log('[foreign-consumer] packaged profile/lock/helpers, typed import/export and byte callback passed in both integer models');
