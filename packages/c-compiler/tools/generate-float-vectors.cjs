/* Independent oracle: monotonic bit-pattern binary search in exact 2^-149
 * units. Does not import the compiler's quotient/rounding implementation. */
const fs=require('node:fs'),path=require('node:path');
const quantum=1n<<149n,sign=0x80000000,maximum=0x7f7fffff;
const magnitude=bits=>{
  const exponent=(bits>>>23)&255;
  return BigInt((bits&0x7fffff)+(exponent?0x800000:0))<<BigInt(exponent?exponent-1:0);
};
const kind=bits=>((bits>>>23)&255)===255?((bits&0x7fffff)?'nan':'inf'):(bits&0x7fffffff)?'finite':'zero';
const units=bits=>(bits&sign)?-magnitude(bits):magnitude(bits);
function nearest(n,d,negativeZero=false){
  const negative=n<0n||(n===0n&&negativeZero);if(n<0n)n=-n;
  const signBit=negative?sign:0;
  if(!n)return signBit;
  const threshold=((1n<<128n)-(1n<<103n))*quantum;
  if(n>=threshold*d)return (signBit+0x7f800000)>>>0;
  let low=0,high=maximum;
  while(low<high){const mid=Math.ceil((low+high)/2);if(magnitude(mid)*d<=n)low=mid;else high=mid-1;}
  if(low===maximum)return (signBit+low)>>>0;
  const below=n-magnitude(low)*d,above=magnitude(low+1)*d-n;
  if(below>above||(below===above&&(low&1)))low++;
  return (signBit+low)>>>0;
}
function calculate(op,a,b){
  if(op==='sub')return calculate('add',a,(b^sign)>>>0);
  const ka=kind(a),kb=kind(b),sa=!!(a&sign),sb=!!(b&sign),negative=sa!==sb;
  const zero=negative?sign:0,inf=zero+0x7f800000;
  if(ka==='nan'||kb==='nan')return 0x7fc00000;
  if(op==='add'){
    if(ka==='inf'&&kb==='inf'&&sa!==sb)return 0x7fc00000;
    if(ka==='inf')return a;if(kb==='inf')return b;
    return nearest(units(a)+units(b),1n,ka==='zero'&&kb==='zero'&&sa&&sb);
  }
  if(op==='mul'){
    if((ka==='inf'&&kb==='zero')||(kb==='inf'&&ka==='zero'))return 0x7fc00000;
    if(ka==='inf'||kb==='inf')return inf;
    return nearest(units(a)*units(b),quantum,negative);
  }
  if((ka==='inf'&&kb==='inf')||(ka==='zero'&&kb==='zero'))return 0x7fc00000;
  if(ka==='inf'||kb==='zero')return inf;
  if(ka==='zero'||kb==='inf')return zero;
  let n=units(a)*quantum,d=units(b);if(d<0n){n=-n;d=-d;}return nearest(n,d,negative);
}
function compare(a,b){
  if(kind(a)==='nan'||kind(b)==='nan')return [0,1,0,0,0,0];
  let order;
  if(kind(a)==='inf'||kind(b)==='inf'){
    if(kind(a)==='inf'&&kind(b)==='inf')order=(a===b)?0:(a&sign)?-1:1;
    else order=kind(a)==='inf'?(a&sign)?-1:1:(b&sign)?1:-1;
  }else order=units(a)<units(b)?-1:units(a)>units(b)?1:0;
  return [order===0,order!==0,order<0,order<=0,order>0,order>=0].map(Number);
}
const pairs=[
 [0,0],[sign,0],[sign,sign],[1,1],[0x7fffff,1],[0x800000,0x7fffff],[0x800001,0x800000],
 [maximum,maximum],[maximum,0x3f800000],[0x3f800000,1],[0x3f800000,0x33800000],
 [0x3f800001,0x33800000],[0x3f800000,0x33800001],[0x3f800000,0x337fffff],
 [1,0x3f000000],[0x800000,0x3f000000],[0x3f800001,0x3f800001],
 [0x3dcccccd,0x40400000],[0xc7000000,0xbf800000],[0,0x7f800000],
 [0x7f800000,0x7f800000],[0x7f800000,0xff800000],[0x7fc12345,0x3f800000],[0x7f812345,0],
 [0x80000001,1],[0x807fffff,0x800000],[0x80800000,0x7fffff],[0x3f800000,0x40400000],
];
let seed=0x21c6f32;const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed>>>0;};
const exponents=[0,1,2,63,126,127,128,200,253,254,255];
for(let i=0;i<32;i++)pairs.push([((random()&0x807fffff)|(exponents[i%exponents.length]<<23))>>>0,((random()&0x807fffff)|(exponents[(i*7+3)%exponents.length]<<23))>>>0]);
const arithmetic=pairs.flatMap(([left,right])=>['add','sub','mul','div'].map(op=>({op,left,right,expected:calculate(op,left,right)})));
const comparison=pairs.map(([left,right])=>({left,right,expected:compare(left,right)}));
const fromInt=[-32768,-32767,-257,-1,0,1,255,256,32766,32767].map(value=>({value,expected:nearest(BigInt(value)*quantum,1n)}));
const conversionBits=[...new Set([...pairs.flat(),0x46ffffff,0x47000000,0xc6ffffff,0xc7000000,0xc70000ff,0xc7000100])];
const toInt=conversionBits.map(bits=>{
 let expected=-32768;if(!['nan','inf'].includes(kind(bits))){const n=units(bits)/quantum;if(n>=-32768n&&n<=32767n)expected=Number(n);}
 return {bits,expected,truth:Number((bits&0x7fffffff)!==0)};
});
const result={oracle:'exact quantum units and bit-pattern binary search',seed:'0x021c6f32',arithmetic,comparison,fromInt,toInt};
const file=path.resolve(__dirname,'../src/scc/__tests__/data/float-vectors.json'),text=JSON.stringify(result,null,2)+'\n';
if(process.argv.includes('--check')){if(fs.readFileSync(file,'utf8')!==text)throw new Error('Float vectors are stale');}
else fs.writeFileSync(file,text);
console.log(`[float-vectors] ${arithmetic.length} arithmetic, ${comparison.length} compare, ${fromInt.length+toInt.length} conversion cases`);
