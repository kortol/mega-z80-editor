import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createArchive,resolveLinkInputs} from '@mz80/core';
import {ForeignInterfaceSpec,FOREIGN_HELPERS,readForeignInterface,requireForeignAbiProfile,validateForeignInterface,verifyNativeForeignObject} from './foreignAbi';
import {foreignContract,ForeignUnitMetadata} from './foreignBridges';

export type ForeignInterfaceInput=string|ForeignInterfaceSpec;
const hash=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
function fail(message:string):never{throw new Error('Foreign program: '+message);}

/** Manifest paths are relative to baseDir; object paths are relative to their manifest. */
export function loadForeignInterfaces(inputs:readonly ForeignInterfaceInput[]=[],baseDir=process.cwd()):ForeignInterfaceSpec[]{
 if(!Array.isArray(inputs))fail('foreignInterfaces must be an array');
 const locals=new Set<string>(),externals=new Set<string>();
 return inputs.map(input=>{
  const spec=typeof input==='string'?readForeignInterface(path.resolve(baseDir,input)):validateForeignInterface(input);
  for(const object of spec.objects){if(!path.isAbsolute(object.file))fail('in-memory object paths must be absolute');verifyNativeForeignObject(object.file,object.sha256);}
  for(const entry of [...spec.imports,...spec.exports,...spec.data])for(const [set,name] of [[locals,entry.local],[externals,entry.external]] as const){
   const key=name.toUpperCase();if(set.has(key))fail(`duplicate/case-folded mapping '${name}'`);set.add(key);
  }
  return spec;
 });
}

export function foreignObjectFiles(specs:readonly ForeignInterfaceSpec[]):string[]{return [...new Set(specs.flatMap(spec=>spec.objects.map(object=>path.resolve(object.file))))];}

type SccMetadata={external?:any;typed?:ForeignUnitMetadata};
function validateMetadata(value:any,bytes:Buffer,where:string):SccMetadata{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!['external','typed'].includes(key)))fail(`invalid member metadata '${where}'`);
 for(const kind of ['external','typed'] as const){
  const data=value[kind];if(data===undefined)continue;
  if(!data||data.version!==1)fail(`invalid metadata version '${where}'`);
  requireForeignAbiProfile(data.profile);
  if(typeof data.objectSha256!=='string'||data.objectSha256!==hash(bytes))fail(`metadata object hash mismatch '${where}'`);
  if(kind==='external'){
   if(!/^__a4_[a-f0-9]{12}_$/.test(data.helperNamespace)||!Array.isArray(data.helpers)||data.helpers.some((name:any)=>!FOREIGN_HELPERS.includes(name))||!Array.isArray(data.compilerFlags)||data.compilerFlags.length)fail(`invalid SP/helper metadata '${where}'`);
  }else{
   if(data.kind!=='ts-foreign'||!['ts-internal','ts-static-frame'].includes(data.abi)||!['legacy16','c89-16'].includes(data.integerModel)||!Array.isArray(data.bindings))fail(`invalid typed metadata '${where}'`);
   for(const binding of data.bindings)if(!binding||!['import','export','data'].includes(binding.kind)||typeof binding.local!=='string'||typeof binding.external!=='string'||typeof binding.contract!=='string'||typeof binding.definition!=='boolean'||typeof binding.entry!=='string')fail(`invalid typed binding '${where}'`);
  }
 }
 return value;
}
function objectMetadata(file:string,bytes:Buffer):SccMetadata{
 const metadata:SccMetadata={};
 if(fs.existsSync(file+'.abi.json'))metadata.external=JSON.parse(fs.readFileSync(file+'.abi.json','utf8'));
 if(fs.existsSync(file+'.foreign.json'))metadata.typed=JSON.parse(fs.readFileSync(file+'.foreign.json','utf8'));
 return validateMetadata(metadata,bytes,file);
}

/** Native MZ80AR1 plus optional compiler-owned, content-bound member metadata. */
export function createSccArchive(inputs:string[],output:string):void{
 const metadata=inputs.map(file=>objectMetadata(file,fs.readFileSync(file)));
 createArchive(inputs,output);
 const archive=JSON.parse(fs.readFileSync(output,'utf8'));
 const used=new Set<string>();
 archive.members.forEach((member:any,index:number)=>{
  const original=member.name;let id=1;
  while(used.has(member.name.toUpperCase()))member.name=path.basename(original,path.extname(original))+'_'+String(id++)+path.extname(original);
  used.add(member.name.toUpperCase());
  if(Object.keys(metadata[index]).length)member.scc=metadata[index];
 });
 fs.writeFileSync(output,JSON.stringify(archive,null,2));
}

/** Validate exactly the same members selected by the native linker's lazy extraction. */
export function validateForeignLinkInputs(files:string[],specs:readonly ForeignInterfaceSpec[],options:{memory?:unknown}={}):void{
 if(!specs.length)return;
 for(const spec of specs)for(const object of spec.objects)verifyNativeForeignObject(object.file,object.sha256);
 const selected=resolveLinkInputs(files),definitions=new Map<string,string>();
 const contracts=new Map<string,string>();
 for(const spec of specs){
  for(const [kind,entries] of [['import',spec.imports],['export',spec.exports]] as const)for(const fn of entries)contracts.set(fn.external.toUpperCase(),foreignContract({kind,...fn,effects:spec.effects}));
  for(const data of spec.data)contracts.set(data.external.toUpperCase(),foreignContract({kind:'data',...data}));
 }
 const foreignFiles=new Set(foreignObjectFiles(specs));
 let model:string|undefined,abi:string|undefined;
 for(const input of selected){
  const where=input.file+(input.member?':'+input.member:'');
  for(const symbol of input.module.symbols.filter(symbol=>symbol.storage!=='EXT')){
   const name=symbol.name.toUpperCase(),owner=definitions.get(name);
   if(owner)fail(`duplicate symbol '${symbol.name}' in ${owner} and ${where}`);
   definitions.set(name,where);
  }
  let metadata:SccMetadata={};
  if(input.member){
   const archive=JSON.parse(fs.readFileSync(input.file,'utf8'));
   const member=archive.members.find((member:any)=>member.name===input.member);
   if(member.scc!==undefined)metadata=validateMetadata(member.scc,Buffer.from(member.dataBase64,'base64'),where);
  }else metadata=objectMetadata(input.file,fs.readFileSync(input.file));
  const typed=metadata.typed;
  if(!typed&&input.module.symbols.some(symbol=>symbol.storage!=='EXT'&&/__TS_FOREIGN_V1_/i.test(symbol.name)))fail(`missing typed metadata for managed bridge in ${where}; rebuild with createSccArchive or mz80 ar`);
  if(typed){
   if(model&&model!==typed.integerModel||abi&&abi!==typed.abi)fail('mixed integer models or TS ABI profiles in managed foreign units');
   model=typed.integerModel;abi=typed.abi;
   for(const binding of typed.bindings){
    if(contracts.get(binding.external.toUpperCase())!==binding.contract)fail(`unregistered or conflicting contract '${binding.external}' in ${where}`);
    if(binding.definition&&!input.module.symbols.some(symbol=>symbol.storage!=='EXT'&&symbol.name.toUpperCase()===binding.entry!.toUpperCase()))fail(`missing bridge/data definition '${binding.entry}' in ${where}`);
   }
  }else if(foreignFiles.has(path.resolve(input.file))&&input.module.externs.some(name=>/^__SCC_DOT_/i.test(name)&&FOREIGN_HELPERS.includes(name.replace(/^__SCC_DOT_/i,'').toLowerCase() as typeof FOREIGN_HELPERS[number]))){
   fail(`foreign CPU helpers must be private to their reference profile: ${where}`);
  }
 }
 // Unused .globl declarations (notably etext/edata in the reference compiler) are not fixups.
 for(const input of selected)for(const reference of input.module.refs){
  const name=reference.sym.replace(/[+-]\d+$/,'').toUpperCase();
  if(options.memory&&/^__MZ80_(?:CODE|DATA|BSS|STACK|HEAP)_(?:START|LOAD|SIZE|TOP)$/.test(name))continue;
  if(!definitions.has(name))fail(`unresolved symbol '${reference.sym}' in ${input.file}${input.member?':'+input.member:''}`);
 }
}
