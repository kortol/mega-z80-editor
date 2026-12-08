import {INTEGER_TYPES,integerValue as v,integerNumber as n,integerProperties,promoteInteger,commonIntegerType,convertInteger,integerBinary as binary,integerUnary,parseIntegerLiteral} from '../integerModel';

test('every byte bit pattern converts to word with the required extension',()=>{
 for(let bits=0;bits<256;bits++) {
  const signed=bits<128?bits:bits-256;
  expect(n(convertInteger(v('signed char',bits),'int'))).toBe(BigInt(signed));
  for(const type of ['char','unsigned char'] as const)expect(n(convertInteger(v(type,bits),'int'))).toBe(BigInt(bits));
 }
});
test('all word patterns round-trip through signed and unsigned word types',()=>{
 for(let bits=0;bits<65536;bits++) {
  const signed=convertInteger(v('unsigned int',bits),'int');
  if(signed.bits!==bits || n(signed)!==BigInt(bits<32768?bits:bits-65536) || convertInteger(signed,'unsigned int').bits!==bits)throw new Error(`word conversion ${bits}`);
 }
});
test.each(INTEGER_TYPES)('promotions and usual conversions / %s',left=>{
 const unsigned=(type:string)=>type==='unsigned short'||type==='unsigned int';
 expect(promoteInteger(left)).toBe(unsigned(left)?'unsigned int':'int');
 for(const right of INTEGER_TYPES)expect(commonIntegerType(left,right)).toBe(unsigned(left)||unsigned(right)?'unsigned int':'int');
});
test('short has distinct rank and char has distinct identity',()=>{
 expect(integerProperties('short').rank).toBeLessThan(integerProperties('int').rank);
 expect(v('char',255).type).not.toBe(v('unsigned char',255).type);
});
test.each([
 ['32767','int',32767],['32768U','unsigned int',32768],['65535u','unsigned int',65535],
 ['0x7fff','int',32767],['0X8000','unsigned int',32768],['0xffff','unsigned int',65535],
 ['0177777','unsigned int',65535],['00','int',0],['0','int',0],
] as const)('literal %s',(text,type,bits)=>expect(parseIntegerLiteral(text)).toEqual({type,bits}));
test.each(['32768','65536U','0x10000','08','1UU','0x','-1','1.0','1L','1UL','1LU',''])('reject invalid/unsupported literal %s',text=>expect(()=>parseIntegerLiteral(text)).toThrow());
test('mixed signed/unsigned comparison and unsigned arithmetic boundaries',()=>{
 expect(n(binary('<',v('int',-1),v('unsigned int',1)))).toBe(0n);
 expect(n(binary('/',v('unsigned int',65535),v('int',2)))).toBe(32767n);
 expect(n(binary('%',v('unsigned int',65535),v('int',2)))).toBe(1n);
 expect(n(binary('+',v('unsigned short',65535),v('int',1)))).toBe(0n);
 expect(n(binary('*',v('unsigned int',65535),v('unsigned int',65535)))).toBe(1n);
});
test('shift uses promoted left type, rather than usual arithmetic conversion',()=>{
 expect(n(binary('>>',v('int',-1),v('unsigned int',1)))).toBe(-1n);
 expect(n(binary('>>',v('unsigned int',32768),v('int',15)))).toBe(1n);
 expect(binary('<<',v('unsigned char',255),v('unsigned int',1)).type).toBe('int');
 for(const count of [-1,16,65535])expect(()=>binary('<<',v('int',1),v('int',count))).toThrow(/shift count/);
});
test('target extensions, unary promotion and invalid division',()=>{
 expect(n(binary('/',v('int',-32768),v('int',-1)))).toBe(-32768n);
 expect(n(binary('%',v('int',-32768),v('int',-1)))).toBe(0n);
 expect(n(binary('/',v('int',-7),v('int',3)))).toBe(-2n);
 expect(n(binary('%',v('int',-7),v('int',3)))).toBe(-1n);
 expect(n(integerUnary('-',v('unsigned int',1)))).toBe(65535n);
 expect(n(integerUnary('~',v('unsigned char',0)))).toBe(-1n);
 expect(integerUnary('!',v('unsigned int',0))).toEqual(v('int',1));
 expect(()=>binary('/',v('int',1),v('int',0))).toThrow(/division by zero/);
});
test('seeded 16-bit arithmetic agrees with an independent exact Number oracle',()=>{
 let seed=0x16c189;
 const next=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed&65535;};
 const signed=(bits:number)=>bits<32768?bits:bits-65536;
 const wrap=(value:number)=>((value%65536)+65536)%65536;
 for(let i=0;i<160;i++) {
  const ab=next(),bb=next();
  for(const leftType of ['int','unsigned int'] as const)for(const rightType of ['int','unsigned int'] as const) {
   const unsigned=leftType==='unsigned int'||rightType==='unsigned int';
   const a=unsigned?ab:signed(ab),b=unsigned?bb:signed(bb);
   const cases:Array<['+'|'-'|'*'|'/'|'%'|'&'|'|'|'^'|'<'|'==',number]>=[['+',a+b],['-',a-b],['*',a*b],['&',a&b],['|',a|b],['^',a^b],['<',Number(a<b)],['==',Number(a===b)]];
   if(b)cases.push(['/',Math.trunc(a/b)],['%',a%b]);
   for(const [op,expected] of cases) {
    const actual=binary(op,v(leftType,ab),v(rightType,bb));
    expect(actual.bits).toBe(wrap(expected));
    expect(actual.type).toBe(op==='<'||op==='=='?'int':unsigned?'unsigned int':'int');
   }
   const count=bb&15;
   const shifted=binary('>>',v(leftType,ab),v(rightType,count));
   expect(shifted.bits).toBe(wrap(leftType==='unsigned int'?ab>>>count:signed(ab)>>count));
  }
 }
});
