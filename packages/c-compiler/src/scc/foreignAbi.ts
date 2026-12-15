import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {anchorSccLocation,mapSccCode,splitSccComment} from './asmLexical';
import {parseRelFile,loadArchiveFile} from '@mz80/core';

export const FOREIGN_ABI_PROFILE='z80scc-096-sp-v1' as const;
export type ForeignAbiProfile=typeof FOREIGN_ABI_PROFILE;
export const FOREIGN_HELPERS=['gchar','gint','pchar','pint','bool','sxt','or','and','xor','eq','ne','gt','le','ge','lt','uge','ult','ugt','ule','asr','asl','sub','neg','com','lneg','mul','div','case'] as const;
export function requireForeignAbiProfile(profile:unknown):ForeignAbiProfile{
 if(profile!==FOREIGN_ABI_PROFILE)throw new Error(`Unknown foreign ABI profile '${String(profile)}'`);
 return profile;
}
const hash=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
function assets():string{
 const local=path.join(__dirname,'runtime/foreign',FOREIGN_ABI_PROFILE);
 return fs.existsSync(local)?local:path.resolve(__dirname,'../../dist/scc/runtime/foreign',FOREIGN_ABI_PROFILE);
}
export type ForeignReferenceLock={version:1;profile:ForeignAbiProfile;package:string;banner:string[];compilerFlags:string[];preprocessorFlags:string[];optimizer:false;frame:'sp';hashes:Record<string,string>;helperAssetSha256:string;sourceBuild:{compiler:string;flags:string[];lowercaseFiles:boolean}};
export function getForeignReferenceLock():ForeignReferenceLock{
 return JSON.parse(fs.readFileSync(path.join(assets(),'reference.json'),'utf8'));
}
/** Strict reference command uses real, byte-identical tools/source, never a mock. */
export function verifyForeignReferenceToolchain(root:string):ForeignReferenceLock{
 const lock=getForeignReferenceLock();
 for(const [file,expected] of Object.entries(lock.hashes)){
  const name=path.join(path.resolve(root),file);
  if(!fs.existsSync(name))throw new Error(`Foreign reference missing ${file}`);
  if(hash(fs.readFileSync(name))!==expected)throw new Error(`Foreign reference hash mismatch: ${file}`);
 }
 return lock;
}
/** Validate the direct C input before dcpp can silently shorten identifiers. */
export function validateForeignSource(source:string):void{
 const code=source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,' ');
 for(const match of code.matchAll(/\b[A-Za-z_][A-Za-z0-9_]*/g)){
  if(match[0].length>8)throw new Error(`Foreign ABI identifier '${match[0]}' exceeds 8 characters`);
 }
}
export type PreparedForeignAsm={source:string;helpers:string[];namespace:string;profile:ForeignAbiProfile};
/** CPU-only provider is embedded privately per object. No external CRT or OS code. */
export function prepareForeignSccAsm(source:string,profile:ForeignAbiProfile):PreparedForeignAsm{
 requireForeignAbiProfile(profile);
 const lock=getForeignReferenceLock();
 if(!lock.banner.every(text=>source.includes(text)))throw new Error('Foreign compiler banner does not match the reference profile');
 const helper=fs.readFileSync(path.join(assets(),'helpers.scc.asm'),'utf8');
 if(hash(helper)!==lock.helperAssetSha256)throw new Error('Foreign helper asset hash mismatch');
 const namespace=`__a4_${hash(source).slice(0,12)}_`;
 const helperLabels=new Set([...helper.matchAll(/^(\.[A-Za-z_][A-Za-z0-9_]*):/gm)].map(match=>match[1]));
 const helpers=new Set<string>();
 const rename=(text:string)=>mapSccCode(text,part=>part.replace(/(?<![\w@$])\.(\d+)(?![\w@$])/g,(_,id)=>namespace+'l'+id).replace(/(?<![\w@$])\.[A-Za-z_][\w]*/g,name=>helperLabels.has(name)?namespace+name.slice(1):name));
 const result:string[]=[];
 let pcId=0;
 for(const line of source.replace(/\r\n/g,'\n').split('\n')){
  const {code,comment}=splitSccComment(line),trimmed=code.trim();
  if(/^\.module\b/i.test(trimmed)){result.push(code+comment);continue;}
  const area=/^\.area\s+(\S+)/i.exec(trimmed);
  if(area&&!['_CODE','_DATA','_BSS'].includes(area[1].toUpperCase()))throw new Error(`Foreign ABI unsupported section '${area[1]}'`);
  if(/^\.\s*=|^\.?org\b/i.test(trimmed))throw new Error('Foreign ABI input must be relocatable; external CRT/ORG is unsupported');
  const label=/^([\w.$@]+):/.exec(trimmed)?.[1];
  if(label&&(label.startsWith('.')||['START','ETEXT','EDATA','BRKEND'].includes(label.toUpperCase()))){
   if(!/^\.\d+$/.test(label))throw new Error(`Foreign ABI reserved/private definition '${label}'`);
  }else if(label&&(!/^[A-Za-z_]\w{0,7}$/.test(label)))throw new Error(`Foreign ABI symbol '${label}' exceeds its external name contract`);
  const global=/^\.globl\s+(.+)$/i.exec(trimmed);
  if(global){
   const names=global[1].split(',').map(name=>name.trim()).filter(name=>!FOREIGN_HELPERS.some(helper=>name==='.'+helper)&&!['etext','edata','brkend'].includes(name.toLowerCase()));
   for(const name of names)if(!['etext','edata'].includes(name)&&!(/^[A-Za-z_]\w{0,7}$/.test(name)))throw new Error(`Foreign ABI unknown import '${name}'`);
   if(names.length)result.push('.globl '+names.join(','));
   if(comment)result.push(comment);continue;
  }
  mapSccCode(code,part=>{for(const match of part.matchAll(/(?<![\w@$])\.[A-Za-z_]\w*/g)){
   const name=match[0];if(FOREIGN_HELPERS.some(helper=>name==='.'+helper))helpers.add(name.slice(1));
   else if(!/^\.(?:module|area|ascii|asciz|db|dw|ds)$/.test(name))throw new Error(`Foreign ABI unknown helper '${name}'`);
  }return part;});
  // Section-end/heap symbols belong to an external CRT, not this profile.
  mapSccCode(code,part=>{if(/\b(?:etext|edata|brkend)\b/i.test(part))throw new Error('Foreign ABI external CRT data symbols are unsupported');return part;});
  const anchored=anchorSccLocation(rename(code),()=>namespace+'pc_'+pcId++);
  if(anchored.label)result.push(anchored.label+':');
  result.push(anchored.code+comment);
 }
 if(helpers.size)for(const line of helper.split('\n')){const {code,comment}=splitSccComment(line);result.push(rename(code)+comment);}
 return {source:result.join('\n'),helpers:[...helpers].sort(),namespace,profile};
}

export type ForeignValueType=string|{kind:'callback';returns:ForeignValueType;params:ForeignValueType[]};
export type ForeignFunctionInterface={local:string;external:string;returns:ForeignValueType;params:ForeignValueType[]};
export type ForeignDataInterface={local:string;external:string;direction:'import'|'export';type:string;count:number;readonly:boolean};
export type ForeignInterfaceSpec={version:1;profile:ForeignAbiProfile;objects:Array<{file:string;sha256:string}>;imports:ForeignFunctionInterface[];exports:ForeignFunctionInterface[];data:ForeignDataInterface[];effects:{callbacks:'none'|'declared'|'unknown';callbackLifetime?:'call'}};
function record(value:unknown,keys:string[],context:string):Record<string,any>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(`Foreign interface ${context} must be an object`);
 const data=value as Record<string,any>;
 for(const key of Object.keys(data))if(!keys.includes(key))throw new Error(`Foreign interface unknown ${context}.${key}`);
 return data;
}
function valueType(value:unknown,allowVoid:boolean,depth=0):void{
 if(depth>4)throw new Error('Foreign interface callback type nesting is too deep');
 if(typeof value==='string'){
  const valid=/^(?:const )?(?:char|signed char|unsigned char|short|unsigned short|int|unsigned int|void)(?: \*)?$/.test(value);
  if(!valid||((value==='void'||value==='const void')&&!allowVoid)||value.startsWith('const ')&&!value.endsWith(' *'))throw new Error(`Foreign interface unsupported type '${value}'`);
  return;
 }
 const type=record(value,['kind','returns','params'],'type');
 if(type.kind!=='callback'||!Array.isArray(type.params))throw new Error('Foreign interface invalid callback type');
 valueType(type.returns,true,depth+1);type.params.forEach((param:unknown)=>valueType(param,false,depth+1));
}
/** Structural schema gate; typed registration additionally checks C declarations and callback policy. */
export function validateForeignInterface(value:unknown):ForeignInterfaceSpec{
 const spec=record(value,['version','profile','objects','imports','exports','data','effects'],'root');
 if(spec.version!==1)throw new Error('Foreign interface version must be 1');requireForeignAbiProfile(spec.profile);
 if(!Array.isArray(spec.objects)||!Array.isArray(spec.imports)||!Array.isArray(spec.exports)||!Array.isArray(spec.data))throw new Error('Foreign interface objects/imports/exports/data must be arrays');
 const files=new Set<string>();
 for(const item of spec.objects){const obj=record(item,['file','sha256'],'object');if(typeof obj.file!=='string'||!obj.file||typeof obj.sha256!=='string'||!(/^[a-f0-9]{64}$/i.test(obj.sha256)))throw new Error('Foreign interface object requires file and SHA-256');if(files.has(obj.file))throw new Error('Foreign interface duplicate object');files.add(obj.file);}
 const locals=new Set<string>(),externals=new Set<string>();
 const symbol=(fn:Record<string,any>)=>{
  if(typeof fn.local!=='string'||!(/^[A-Za-z_]\w*$/.test(fn.local))||typeof fn.external!=='string'||!(/^[A-Za-z_]\w{0,7}$/.test(fn.external)))throw new Error('Foreign interface invalid local/external name (external maximum 8 characters)');
  const key=fn.external.toUpperCase(),local=fn.local.toUpperCase();if(locals.has(local)||externals.has(key))throw new Error('Foreign interface duplicate/case-folded symbol mapping');locals.add(local);externals.add(key);
  if(['START','MAIN','ETEXT','EDATA','BRKEND'].includes(key)||key.startsWith('__A4_'))throw new Error(`Foreign interface reserved symbol '${fn.external}'`);
 };
 for(const item of [...spec.imports,...spec.exports]){
  const fn=record(item,['local','external','returns','params'],'function');symbol(fn);
  valueType(fn.returns,true);if(!Array.isArray(fn.params))throw new Error('Foreign interface params must be an array');fn.params.forEach((param:unknown)=>valueType(param,false));
 }
 for(const item of spec.data){
  const data=record(item,['local','external','direction','type','count','readonly'],'data');symbol(data);
  if(!['import','export'].includes(data.direction)||typeof data.readonly!=='boolean'||typeof data.type!=='string')throw new Error('Foreign interface invalid data direction/type/readonly');
  valueType(data.type,false);const width=data.type.includes('char')&&!data.type.endsWith(' *')?1:2;
  if(!Number.isInteger(data.count)||data.count<1||data.count*width>65535)throw new Error('Foreign interface invalid data count/size');
 }
 const effect=record(spec.effects,['callbacks','callbackLifetime'],'effects');if(!['none','declared','unknown'].includes(effect.callbacks))throw new Error('Foreign interface callbacks effect must be explicit');
 if(effect.callbackLifetime!==undefined&&effect.callbackLifetime!=='call')throw new Error('Foreign interface callback lifetime must be call');
 if(effect.callbacks==='none'&&(spec.exports.length||spec.imports.some((fn:ForeignFunctionInterface)=>fn.params.some(param=>typeof param==='object'))))throw new Error('Foreign interface callback:none conflicts with exports/callback parameters');
 return spec as ForeignInterfaceSpec;
}
export function verifyNativeForeignObject(file:string,expectedHash:string):void{
 const data=fs.readFileSync(file);
 if(/\.(?:a|lib|mza)$/i.test(file)){
  let archive:ReturnType<typeof loadArchiveFile>;
  try{archive=loadArchiveFile(file);}catch{throw new Error('Foreign ABI requires a native MZ80AR1 archive with MZ8R v2 REL members');}
  if(!archive.members.length||archive.members.some(member=>member.module.version!==2||!member.module.name||!member.module.sections?.length))throw new Error('Foreign ABI archive requires native MZ8R v2 REL members');
  if(new Set(archive.members.map(member=>member.name.toUpperCase())).size!==archive.members.length)throw new Error('Foreign ABI duplicate archive member name');
  if(hash(data).toLowerCase()!==expectedHash.toLowerCase())throw new Error(`Foreign interface object hash mismatch: ${file}`);
  return;
 }
 if(data.length<5||data.subarray(0,5).toString('hex')!=='4d5a385202')throw new Error('Foreign ABI requires native MZ8R v2 REL; import external SCC assembly with mz80 instead');
 if(hash(data).toLowerCase()!==expectedHash.toLowerCase())throw new Error(`Foreign interface object hash mismatch: ${file}`);
 const module=parseRelFile(file);if(module.version!==2||!module.name||!module.sections?.length)throw new Error('Foreign ABI object has no valid native module/section records');
}
export function readForeignInterface(file:string):ForeignInterfaceSpec{
 const spec=validateForeignInterface(JSON.parse(fs.readFileSync(file,'utf8')));
 for(const object of spec.objects){object.file=path.resolve(path.dirname(file),object.file);verifyNativeForeignObject(object.file,object.sha256);}
 return spec;
}
