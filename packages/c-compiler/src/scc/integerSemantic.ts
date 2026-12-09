import type {BoundExpr,BoundProgram,SemanticScalarType} from './tsFrontendSemantic';
import {commonIntegerType,convertInteger,integerProperties,integerValue,IntegerType,promoteInteger,integerBinary,IntegerValue,integerNumber} from './integerModel';
import {integerPointerCompatible,integerSignatureKey} from './integerTypeIdentity';

export const integerType=(type:any):IntegerType=>type.integerType??type.name;
const scalar=(type:IntegerType):SemanticScalarType=>({kind:'scalar',name:integerProperties(type).width===8?'char':'int',width:integerProperties(type).width===8?1:2,integerType:type});
const arithmetic=(type:any)=>type?.kind==='scalar'&&type.name!=='float';
const compatiblePointers=(a:any,b:any)=>a.kind==='pointer'&&b.kind==='pointer'?(integerPointerCompatible(a,b)||integerPointerCompatible(b,a)):a.kind==='functionPointer'&&b.kind==='functionPointer'&&integerSignatureKey(a)===integerSignatureKey(b);
function constantValue(node:any):IntegerValue|undefined {
 if(!arithmetic(node?.type))return;
 if(node.kind==='const')return integerValue(integerType(node.type),node.value);
 if(node.kind==='cast'){const value=constantValue(node.expr);return value?convertInteger(value,integerType(node.type)):undefined;}
 if(node.kind==='conditional'){
  const condition=constantValue(node.condition);if(!condition)return;
  const value=constantValue(integerNumber(condition)!==0n?node.thenExpr:node.elseExpr);return value?convertInteger(value,integerType(node.type)):undefined;
 }
 if(!['additive','multiplicative','bitwise','shift','compare','logical'].includes(node.kind))return;
 const left=constantValue(node.left);if(!left)return;
 if(node.op==='&&'&&integerNumber(left)===0n)return integerValue('int',0);
 if(node.op==='||'&&integerNumber(left)!==0n)return integerValue('int',1);
 const right=constantValue(node.right);if(!right)return;
 if(node.op==='&&'||node.op==='||')return integerValue('int',Number(integerNumber(right)!==0n));
 try{return integerBinary(node.op,left,right);}catch{return undefined;}
}
export const isIntegerNullConstant=(node:any):boolean=>constantValue(node)?.bits===0;
export function convertIntegerExpr(expr:any,type:any):any {
 if(!arithmetic(type)||!arithmetic(expr?.type))return expr;
 if(expr.kind==='const')return {kind:'const',value:convertInteger(integerValue(integerType(expr.type),expr.value),integerType(type)).bits,type};
 return integerType(expr.type)===integerType(type)?expr:{kind:'cast',expr,type};
}
export function integerValuePointer(value:any):any {
 const type=value.type;
 const pointerType={kind:'pointer',pointee:type.kind==='scalar'?type.name:type,pointeeIntegerType:type.integerType,pointeeQualifiers:type.qualifiers,width:2};
 if(value.kind==='ref')return value.symbol.kind==='param'?{kind:'paramAddress',symbol:value.symbol,type:pointerType}:{kind:'localAddress',symbol:value.symbol,type:pointerType};
 if(value.kind==='globalRef')return {kind:'globalAddress',symbol:value.symbol,type:pointerType};
 if(value.kind==='deref')return value.pointer;
 if(['localArrayElement','paramArrayElement','globalArrayElement'].includes(value.kind)){
  const base=value.symbol.kind==='global'?{kind:'globalAddress',symbol:value.symbol,type:pointerType}:value.symbol.kind==='param'?{kind:'ref',symbol:value.symbol,type:pointerType}:{kind:'localAddress',symbol:value.symbol,type:pointerType};
  return {kind:'pointerAdd',pointer:base,index:value.index,pointee:pointerType.pointee,type:pointerType};
 }
 if(value.kind==='aggregateFieldAccess'){
  const base={kind:value.symbol.kind==='global'?'globalAddress':'localAddress',symbol:value.symbol,type:{kind:'pointer',pointee:'char',width:2}};
  return {kind:'pointerAdd',pointer:base,index:{kind:'const',value:value.offset,type:scalar('int')},pointee:'char',type:pointerType};
 }
 throw new Error(`C1 expression is not a modifiable integer lvalue: ${value.kind}`);
}
export function integerUpdate(pointer:any,right:any,op:string,mode:'prefix'|'postfix',type:any):any {
 const operationType=arithmetic(type)&&arithmetic(right.type)?(op==='<<'||op==='>>'?promoteInteger(integerType(type)):commonIntegerType(integerType(type),integerType(right.type))):'int';
 return {kind:'integerUpdate',pointer,right,op,mode,type,operationType};
}
/** Applied bottom-up during binding, so parents observe canonical result types. */
export function normalizeIntegerNode(node:any):any {
 if(['compare','logical','bitwise','shift','multiplicative','additive'].includes(node.kind)&&(node.left?.type?.name==='float'||node.right?.type?.name==='float')){
  if(['bitwise','shift'].includes(node.kind)||node.op==='%')throw new Error('C1 float requires arithmetic operators, not integer bitwise/shift/remainder');
  node.type=node.kind==='compare'||node.kind==='logical'?scalar('int'):{kind:'scalar',name:'float',width:4};return node;
 }
 if(['compare','logical','bitwise','shift','multiplicative','additive'].includes(node.kind)){
  if(arithmetic(node.left?.type)&&arithmetic(node.right?.type)){
   const common=node.kind==='shift'?promoteInteger(integerType(node.left.type)):commonIntegerType(integerType(node.left.type),integerType(node.right.type));
   node.unsigned=common==='unsigned int';node.type=scalar(node.kind==='compare'||node.kind==='logical'?'int':common);
   if(node.kind==='shift'&&node.right.kind==='const'){
    const count=integerValue(integerType(node.right.type),node.right.value);
    if(count.bits>=16)throw new Error('C1 integer constant shift count must be in 0..15');
   }
  }else if(node.kind==='compare'){
   const pointer=(type:any)=>type?.kind==='pointer'||type?.kind==='functionPointer';
   if(!pointer(node.left?.type)||!pointer(node.right?.type)){
    const other=pointer(node.left?.type)?node.right:node.left;
    if(!['==','!='].includes(node.op)||!isIntegerNullConstant(other))throw new Error('C1 pointer comparison requires compatible pointers or null');
   }else if(!compatiblePointers(node.left.type,node.right.type))throw new Error('C1 incompatible pointer comparison');
   if((node.left.type.kind==='functionPointer'||node.right.type.kind==='functionPointer')&&!['==','!='].includes(node.op))throw new Error('C1 function pointers only support equality comparisons');
   node.unsigned=true;node.type=scalar('int');
  }else if(node.kind!=='logical'){
   if(!(node.kind==='additive'&&node.op==='-'&&node.left.type.kind==='pointer'&&node.right.type.kind==='pointer'&&compatiblePointers(node.left.type,node.right.type)))throw new Error('C1 integer operator requires arithmetic operands');
  }
 }
 if(node.kind==='conditional'&&arithmetic(node.thenExpr.type)&&arithmetic(node.elseExpr.type)){
  node.type=scalar(commonIntegerType(integerType(node.thenExpr.type),integerType(node.elseExpr.type)));
  node.thenExpr=convertIntegerExpr(node.thenExpr,node.type);node.elseExpr=convertIntegerExpr(node.elseExpr,node.type);
 }
 else if(node.kind==='conditional'){
  const a=node.thenExpr,b=node.elseExpr;
  if(a.type.name==='float'||b.type.name==='float'){
   if(a.type.kind!=='scalar'||b.type.kind!=='scalar')throw new Error('C1 float conditional requires arithmetic branches');
   node.type={kind:'scalar',name:'float',width:4};return node;
  }
  if(a.type.kind==='pointer'&&b.type.kind==='pointer'){
   if(!compatiblePointers(a.type,b.type))throw new Error('C1 incompatible conditional pointer types');
   const base=b.type.pointee?.kind==='void'?b.type:a.type;
   node.type={...base,pointeeQualifiers:{...a.type.pointeeQualifiers,...b.type.pointeeQualifiers}};
  }else if(a.type.kind==='functionPointer'&&b.type.kind==='functionPointer'&&compatiblePointers(a.type,b.type))node.type=a.type;
  else if(['pointer','functionPointer'].includes(a.type.kind)&&isIntegerNullConstant(b))node.type=a.type;
  else if(['pointer','functionPointer'].includes(b.type.kind)&&isIntegerNullConstant(a))node.type=b.type;
  else throw new Error('C1 conditional requires compatible arithmetic or object pointer branches');
 }
 if(node.kind==='comma')node.type=node.right.type;
 if(node.kind==='cast'&&arithmetic(node.type)&&arithmetic(node.expr.type)&&node.expr.kind==='const')return convertIntegerExpr(node.expr,node.type);
 const target=node.local?.type??node.global?.type??node.type;
 if(['assign','assignGlobal','derefAssign','arrayAssignExpr','globalArrayAssignExpr','arrayAssign'].includes(node.kind)){
  const compound=node.expr?.isCompoundAssignment;
  if(compound){
   const value=node.kind==='assign'?{kind:'ref',symbol:node.local,type:node.local.type}:node.kind==='assignGlobal'?{kind:'globalRef',symbol:node.global,type:node.global.type}:node.kind==='arrayAssign'||node.kind==='arrayAssignExpr'||node.kind==='globalArrayAssignExpr'?{kind:node.target.kind==='global'?'globalArrayElement':node.target.kind==='param'?'paramArrayElement':'localArrayElement',symbol:node.target,index:node.index,type:scalar(node.target.type.elementIntegerType??node.target.type.elementType)}:undefined;
   const pointer=node.kind==='derefAssign'?node.pointer:integerValuePointer(value);
   const operation=node.expr;
   const type=value?.type??target;
   const update=integerUpdate(pointer,operation.kind==='pointerAdd'?operation.index:operation.right,operation.kind==='pointerAdd'?'+':operation.op,'prefix',type);
   return node.type?update:{kind:'expr',expr:update};
  }
  if(node.expr)node.expr=convertIntegerExpr(node.expr,target);
 }
 if(node.kind==='derefIncDec')return integerUpdate(node.pointer,{kind:'const',value:1,type:scalar('int')},node.op==='++'?'+':'-',node.mode,node.type);
 return node;
}
export function normalizeIntegerProgram(program:BoundProgram):void {
 const visit=(node:any,returnType:any,seen=new Set<object>()):void=>{
  if(!node||typeof node!=='object'||seen.has(node))return;seen.add(node);
  if(['scalar','pointer','array','aggregate','functionPointer','local','param','global','function','extern'].includes(node.kind))return;
  for(const value of Object.values(node))if(Array.isArray(value))value.forEach(item=>visit(item,returnType,seen));else visit(value,returnType,seen);
  const normalized=normalizeIntegerNode(node);
  if(normalized!==node){for(const key of Object.keys(node))delete node[key];Object.assign(node,normalized);}
  if(node.kind==='return')node.expr=convertIntegerExpr(node.expr,returnType);
  if(node.kind==='call'||node.kind==='indirectCall'){
   const signature=node.signature??node.target;
   node.args=node.args.map((arg:any,i:number)=>signature.params?.[i]?convertIntegerExpr(arg,signature.params[i].type??signature.params[i]):arg);
  }
 };
 for(const fn of program.functions)visit(fn.body,fn.returnType);
}
