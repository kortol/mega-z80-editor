/* Runs only against packages installed from tarballs. Sources/expected values are copied fixtures. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const api=require('@mz80/c-compiler'),{assemble}=require('@mz80/assembler'),{createLogger,Z80DebugCore}=require('@mz80/core');
const cli=path.join(__dirname,'node_modules/@mz80/cli/dist/index.js');
const program=JSON.parse(fs.readFileSync(path.join(__dirname,'foreign-program.json'),'utf8'));
const base=JSON.parse(fs.readFileSync(path.join(__dirname,'foreign-program-interface.json'),'utf8')).interface;
const root=path.join(__dirname,'foreign-program');fs.mkdirSync(root);
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const objects=['foreign-probe.scc.asm','foreign-bridge.scc.asm'].map((file,index)=>{
 const prepared=api.prepareForeignSccAsm(fs.readFileSync(path.join(__dirname,file),'utf8'),api.FOREIGN_ABI_PROFILE);
 const a=path.join(root,'foreign'+index+'.asm'),r=path.join(root,'foreign'+index+'.rel');fs.writeFileSync(a,api.translateSccAsm(prepared.source));assert.deepEqual(assemble(createLogger('quiet'),a,r,{relVersion:2}).errors,[]);
 fs.writeFileSync(r+'.abi.json',JSON.stringify({version:1,profile:api.FOREIGN_ABI_PROFILE,objectSha256:hash(r),helperNamespace:prepared.namespace,helpers:prepared.helpers,compilerFlags:[]}));return r;
});
const archive=path.join(root,'foreign.lib');api.createSccArchive(objects,archive);
const command=(args,cwd)=>{const result=spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});if(result.error)throw result.error;assert.equal(result.status,0,result.stderr||result.stdout);};
function check(output){
 const cpu=new Z80DebugCore(false);cpu.setCpm22Enabled(true);cpu.setAllowOutOfImage(true);cpu.loadImage(fs.readFileSync(output),256);cpu.setEntry(256);assert.equal(cpu.run(10000000).reason,'BDOS 0: terminate');
 const map=fs.readFileSync(output.replace(/\.com$/,'.map'),'utf8');for(const [name,value] of Object.entries(program.expected)){const address=parseInt(new RegExp('^'+name+'\\s*= \\$([0-9a-f]+)','im').exec(map)[1],16);assert.deepEqual(cpu.readMemory(address,2),[value&255,value>>>8],name);}
}
for(const integerModel of ['legacy16','c89-16']){
 const directory=path.join(root,integerModel);fs.mkdirSync(directory);fs.writeFileSync(path.join(directory,'foreign.h'),program.header);
 const units=Object.entries(program.units).map(([file,source])=>{const target=path.join(directory,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,source);return target;});
 const spec=JSON.parse(JSON.stringify(base));spec.imports.push(...program.extraImports);if(integerModel==='c89-16')spec.imports.find(fn=>fn.local==='zero').returns='unsigned short';
 spec.objects=[{file:'../foreign.lib',sha256:hash(archive)}];const manifest=path.join(directory,'interface.json');fs.writeFileSync(manifest,JSON.stringify(spec));
 const output=path.join(directory,'api.com');api.compileSccProgram(createLogger('quiet'),{compiler:'ts',integerModel,inputFile:units[0],inputFiles:units.slice(1),foreignInterfaces:[manifest],includeDirs:[directory],tempDir:path.join(directory,'api-stage'),outputFile:output,runtime:{platform:'cpm',profile:'full'},com:true,map:true});check(output);
 const callbacks=units.slice(1).map(inputFile=>api.compileCFile(createLogger('quiet'),{integerModel,foreignInterfaces:[manifest],foreignMode:'program',inputFile,tempDir:path.join(directory,'worker-stage'),outputRelFile:inputFile.replace(/\.c$/,'.rel'),includeDirs:[directory]}).relFile);
 command(['ar','callbacks.lib',...callbacks],directory);
 command(['cc','main.c','cli.com','--compiler','ts','--integer-model',integerModel,'--foreign-interface','interface.json','--library','callbacks.lib','-I','.', '--runtime-platform','cpm','--runtime-profile','full','--map'],directory);check(path.join(directory,'cli.com'));
 const config=path.join(directory,'mz80.yaml');fs.writeFileSync(config,JSON.stringify({cc:{compiler:'ts',integerModel,foreignInterfaces:['interface.json'],includeDirs:['.'],runtime:{platform:'cpm',profile:'full'}},link:{com:true,map:true,orgText:'100H'},targets:{demo:{output:'project.com',modules:Object.keys(program.units)}}}));command(['--config',config,'build','demo'],directory);check(path.join(directory,'project.com'));
}
console.log('[foreign-program-consumer] installed API, CLI/project, three TUs, callback archive and two private helper providers passed both integer models');
