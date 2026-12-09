import type {SourceExpr} from './tsFrontendAst';
import {commonIntegerType,convertInteger,integerBinary,integerNumber,integerUnary,integerValue,IntegerType,IntegerValue,promoteInteger} from './integerModel';

function resultType(expr:SourceExpr,typeOf?:(expr:SourceExpr)=>IntegerType|undefined):IntegerType|undefined {
 if(expr.kind==='const')return expr.integerType??'int';
 if(expr.kind==='cast'&&expr.type.kind==='scalar')return expr.type.integerType??expr.type.name as IntegerType;
 if(expr.kind==='binary'){
  if(['==','!=','<','<=','>','>=','&&','||'].includes(expr.op))return 'int';
  const left=resultType(expr.left,typeOf),right=resultType(expr.right,typeOf);if(!left||!right)return;
  return expr.op==='<<'||expr.op==='>>'?promoteInteger(left):commonIntegerType(left,right);
 }
 if(expr.kind==='conditional'){
  const left=resultType(expr.thenExpr,typeOf),right=resultType(expr.elseExpr,typeOf);return left&&right?commonIntegerType(left,right):undefined;
 }
 if(expr.kind==='sizeofExpr'||expr.kind==='sizeofType')return 'unsigned int';
 return typeOf?.(expr);
}
/** Pure C1 folding; short-circuit and ?: never evaluate an unselected arm. */
export function evaluateIntegerConstant(expr:SourceExpr,sizeofValue?:(expr:SourceExpr)=>number|undefined,typeOf?:(expr:SourceExpr)=>IntegerType|undefined):IntegerValue|undefined {
 const evaluate=(value:SourceExpr)=>evaluateIntegerConstant(value,sizeofValue,typeOf);
 if(expr.kind==='const')return integerValue(expr.integerType??'int',expr.value);
 if(expr.kind==='cast'&&expr.type.kind==='scalar'&&expr.type.name!=='float'){
  const value=evaluate(expr.expr);return value?convertInteger(value,expr.type.integerType??expr.type.name):undefined;
 }
 if(expr.kind==='sizeofType'||expr.kind==='sizeofExpr'){
  const value=sizeofValue?.(expr);return value===undefined?undefined:integerValue('unsigned int',value);
 }
 if(expr.kind==='conditional'){
  const condition=evaluate(expr.condition);if(!condition)return;
  const chosen=evaluate(integerNumber(condition)!==0n?expr.thenExpr:expr.elseExpr);
  const type=resultType(expr,typeOf);if(!type)throw new Error('C1 static conditional requires compatible arithmetic branches');
  return chosen?convertInteger(chosen,type):undefined;
 }
 if(expr.kind!=='binary')return;
 if(expr.isUnaryNegation||expr.isUnaryPlus){const value=evaluate(expr.right);return value?integerUnary(expr.isUnaryNegation?'-':'+',value):undefined;}
 const left=evaluate(expr.left);if(!left)return;
 if(expr.op==='&&'&&integerNumber(left)===0n)return integerValue('int',0);
 if(expr.op==='||'&&integerNumber(left)!==0n)return integerValue('int',1);
 const right=evaluate(expr.right);if(!right)return;
 if(expr.op==='&&'||expr.op==='||')return integerValue('int',Number(integerNumber(right)!==0n));
 return integerBinary(expr.op,left,right);
}
