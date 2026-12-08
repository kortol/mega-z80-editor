/** C1 integer semantics. Plain char is a distinct unsigned 8-bit type. */
export type IntegerType = "char" | "signed char" | "unsigned char" | "short" | "unsigned short" | "int" | "unsigned int";
export type IntegerValue = Readonly<{ type: IntegerType; bits: number }>;
export type IntegerBinary = "+" | "-" | "*" | "/" | "%" | "&" | "|" | "^" | "<<" | ">>" | "==" | "!=" | "<" | "<=" | ">" | ">=";
export const INTEGER_TYPES: readonly IntegerType[] = ["char","signed char","unsigned char","short","unsigned short","int","unsigned int"];
export function integerProperties(type: IntegerType): Readonly<{width:8|16; signed:boolean; rank:0|1|2}> {
  if(type==="char" || type==="signed char" || type==="unsigned char") return {width:8,signed:type==="signed char",rank:0};
  return {width:16,signed:type==="short" || type==="int",rank:type==="short" || type==="unsigned short"?1:2};
}
export function integerValue(type: IntegerType, value: number | bigint): IntegerValue {
  return {type,bits:Number(BigInt.asUintN(integerProperties(type).width,BigInt(value)))};
}
export function integerNumber(value: IntegerValue): bigint {
  const p=integerProperties(value.type),bits=BigInt(value.bits);
  return p.signed?BigInt.asIntN(p.width,bits):BigInt.asUintN(p.width,bits);
}
export function convertInteger(value: IntegerValue, type: IntegerType): IntegerValue {
  return integerValue(type,integerNumber(value));
}
export function promoteInteger(type: IntegerType): "int" | "unsigned int" {
  return type==="unsigned short" || type==="unsigned int"?"unsigned int":"int";
}
export function commonIntegerType(left: IntegerType,right: IntegerType): "int" | "unsigned int" {
  return promoteInteger(left)==="unsigned int" || promoteInteger(right)==="unsigned int"?"unsigned int":"int";
}
export function integerUnary(op:"+"|"-"|"~"|"!",input:IntegerValue):IntegerValue {
  const type=promoteInteger(input.type),value=integerNumber(convertInteger(input,type));
  if(op==="!")return integerValue("int",Number(value===0n));
  return integerValue(type,op==="+"?value:op==="-"?-value:~value);
}
export function integerBinary(op:IntegerBinary,left:IntegerValue,right:IntegerValue):IntegerValue {
  const shift=op==="<<" || op===">>";
  const type=shift?promoteInteger(left.type):commonIntegerType(left.type,right.type);
  const a=integerNumber(convertInteger(left,type));
  const b=integerNumber(convertInteger(right,shift?promoteInteger(right.type):type));
  let result:bigint;
  switch(op) {
    case "+":result=a+b;break;case "-":result=a-b;break;case "*":result=a*b;break;
    case "/":case "%":
      if(b===0n)throw new Error("integer constant division by zero");
      result=op==="/"?a/b:a%b;break;
    case "&":result=a&b;break;case "|":result=a|b;break;case "^":result=a^b;break;
    case "<<":case ">>":
      if(b<0n || b>=16n)throw new Error("integer constant shift count must be in 0..15");
      result=op==="<<"?a<<b:a>>b;break;
    case "==":return integerValue("int",Number(a===b));case "!=":return integerValue("int",Number(a!==b));
    case "<":return integerValue("int",Number(a<b));case "<=":return integerValue("int",Number(a<=b));
    case ">":return integerValue("int",Number(a>b));case ">=":return integerValue("int",Number(a>=b));
  }
  return integerValue(type,result);
}
/** Only the c89-16 literal contract; legacy parser behavior remains separate. */
export function parseIntegerLiteral(text:string):IntegerValue {
  if(/[lL]/.test(text))throw new Error("long integer literals are unsupported");
  const unsigned=/[uU]$/.test(text),digits=unsigned?text.slice(0,-1):text;
  const hex=/^0[xX][0-9a-fA-F]+$/.test(digits),octal=/^0[0-7]+$/.test(digits);
  if(!hex && !octal && !/^(?:0|[1-9][0-9]*)$/.test(digits))throw new Error("invalid integer literal");
  const value=BigInt(octal?'0o'+digits.slice(1):digits);
  if(value>65535n || (!unsigned && !hex && !octal && value>32767n))throw new Error("integer literal requires unsupported long type; use U for a 16-bit unsigned value");
  return integerValue(unsigned || value>32767n?"unsigned int":"int",value);
}
