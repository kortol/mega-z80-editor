import type {SourceExpr,SourceType} from './tsFrontendAst';
import {IntegerType,IntegerValue,integerValue,integerNumber,integerProperties,integerBinary,integerUnary,convertInteger,commonIntegerType,promoteInteger} from './integerModel';
import {float32Binary,float32Compare,float32FromInt,float32FromUint,float32ToInt,float32ToUint,float32Truth} from './float32';
export type C89Constant=IntegerValue|{type:'float';bits:number};
export function convertC89Constant(value:C89Constant,type:IntegerType|'float'):C89Constant {
 if(type==='float')return value.type==='float'?value:{type:'float',bits:!integerProperties(value.type).signed&&integerProperties(value.type).width===16?float32FromUint(value.bits):float32FromInt(Number(integerNumber(value)))};
 if(value.type==='float')return integerValue(type,integerProperties(type).signed?float32ToInt(value.bits):float32ToUint(value.bits));
 return convertInteger(value,type);
}
/** Typed folding shares the integer kernel and exact binary32 oracle, never signed-reinterprets uint. */
export function evaluateC89Constant(expr:SourceExpr,sizeofValue:(expr:SourceExpr)=>number|undefined,typeOf:(expr:SourceExpr)=>SourceType|undefined):C89Constant|undefined {
 const evaluate=(value:SourceExpr)=>evaluateC89Constant(value,sizeofValue,typeOf);
 const truth=(value:C89Constant)=>value.type==='float'?float32Truth(value.bits)!==0:integerNumber(value)!==0n;
 const type=(value:SourceExpr):IntegerType|'float'|undefined=>{
  if(value.kind==='const')return value.integerType??'int';if(value.kind==='floatConst')return 'float';
  if(value.kind==='cast'&&value.type.kind==='scalar')return value.type.integerType??value.type.name;
  if(value.kind==='sizeofExpr'||value.kind==='sizeofType')return 'unsigned int';
  if(value.kind==='binary'){
   if(['==','!=','<','<=','>','>=','&&','||'].includes(value.op))return 'int';
   const a=type(value.left),b=type(value.right);if(!a||!b)return;
   if(a==='float'||b==='float')return 'float';
   return value.op==='<<'||value.op==='>>'?promoteInteger(a):commonIntegerType(a,b);
  }
  if(value.kind==='conditional'){
   const a=type(value.thenExpr),b=type(value.elseExpr);if(!a||!b)return;
   return a==='float'||b==='float'?'float':commonIntegerType(a,b);
  }
  const found=typeOf(value);return found?.kind==='scalar'?found.integerType??found.name:undefined;
 };
 if(expr.kind==='const')return integerValue(expr.integerType??'int',expr.value);
 if(expr.kind==='floatConst')return {type:'float',bits:expr.bits};
 if(expr.kind==='sizeofExpr'||expr.kind==='sizeofType'){const size=sizeofValue(expr);return size===undefined?undefined:integerValue('unsigned int',size);}
 if(expr.kind==='cast'&&expr.type.kind==='scalar'){const value=evaluate(expr.expr);return value?convertC89Constant(value,expr.type.integerType??expr.type.name):undefined;}
 if(expr.kind==='conditional'){
  const condition=evaluate(expr.condition);if(!condition)return;
  const resultType=type(expr);if(!resultType)throw new Error('C1 static conditional requires compatible arithmetic branches');
  const chosen=evaluate(truth(condition)?expr.thenExpr:expr.elseExpr);return chosen?convertC89Constant(chosen,resultType):undefined;
 }
 if(expr.kind!=='binary')return;
 if(expr.isUnaryNegation||expr.isUnaryPlus){
  const value=evaluate(expr.right);if(!value)return;
  return value.type==='float'?{type:'float',bits:expr.isUnaryNegation?(value.bits^0x80000000)>>>0:value.bits}:integerUnary(expr.isUnaryNegation?'-':'+',value);
 }
 const left=evaluate(expr.left);if(!left)return;
 if(expr.op==='&&'&&!truth(left))return integerValue('int',0);
 if(expr.op==='||'&&truth(left))return integerValue('int',1);
 const right=evaluate(expr.right);if(!right)return;
 if(expr.op==='&&'||expr.op==='||')return integerValue('int',Number(truth(right)));
 if(left.type==='float'||right.type==='float'){
  const a=convertC89Constant(left,'float').bits,b=convertC89Constant(right,'float').bits;
  if(['==','!=','<','<=','>','>='].includes(expr.op))return integerValue('int',float32Compare(expr.op,a,b));
  if(!['+','-','*','/'].includes(expr.op))throw new Error('C1 constant float requires arithmetic operators');
  return {type:'float',bits:float32Binary(expr.op as '+'|'-'|'*'|'/',a,b)};
 }
 return integerBinary(expr.op,left,right);
}
