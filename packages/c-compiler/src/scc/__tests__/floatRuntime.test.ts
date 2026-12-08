import { executeNumeric } from "./support/numericExecution";
import { float32Bytes } from "../float32";
import { float32Binary, float32Compare, float32FromInt, float32ToInt } from "../float32";
import fs from "node:fs";
import path from "node:path";

const vectors = JSON.parse(fs.readFileSync(path.join(__dirname,"data/float-vectors.json"),"utf8")) as {
  arithmetic: Array<{op:"add"|"sub"|"mul"|"div";left:number;right:number;expected:number}>;
  comparison: Array<{left:number;right:number;expected:number[]}>;
  fromInt: Array<{value:number;expected:number}>;
  toInt: Array<{bits:number;expected:number;truth:number}>;
};
const operations = {add:"+",sub:"-",mul:"*",div:"/"} as const;
const chunks = <T>(values:T[],size:number) => Array.from({length:Math.ceil(values.length/size)},(_,i)=>values.slice(i*size,(i+1)*size));
const raw = "union Bits{float value;char bytes[4];};union Bits left;union Bits right;";
const setBits = (name:string,bits:number) => float32Bytes(bits).map((byte,i)=>`${name}.bytes[${i}]=${byte};`).join("");
const integerBytes = (value:number) => [value&255,(value>>8)&255];

const runtime = { platform: "cpm" as const, profile: "lite" as const, features: ["float" as const] };
test.each(["ts-internal", "ts-static-frame"] as const)("software binary32 helpers execute through %s", abi => {
  const result = executeNumeric(`char left[4]={0,0,160,63};char right[4]={0,0,32,192};
char sum[4];char difference[4];char product[4];char quotient[4];char integerFloat[4];int integer;int order;
int main(){mz80_f32_v1_add(sum,left,right);mz80_f32_v1_sub(difference,left,right);mz80_f32_v1_mul(product,left,right);mz80_f32_v1_div(quotient,left,right);mz80_f32_v1_from_int(integerFloat,-32768);integer=mz80_f32_v1_to_int(right);order=mz80_f32_v1_compare(left,right,4);return 0;}`, abi, runtime);
  expect(result.bytes("sum",4)).toEqual(float32Bytes(0xbfa00000));
  expect(result.bytes("difference",4)).toEqual(float32Bytes(0x40700000));
  expect(result.bytes("product",4)).toEqual(float32Bytes(0xc0480000));
  expect(result.bytes("quotient",4)).toEqual(float32Bytes(0xbf000000));
  expect(result.bytes("integerFloat",4)).toEqual(float32Bytes(0xc7000000));
  expect(result.integer("integer")).toBe(-2);expect(result.integer("order")).toBe(1);
});

test.each(["ts-internal", "ts-static-frame"] as const)("C operators, conversions, folding and truth execute through %s", abi => {
  const result = executeNumeric(`volatile float left=1.25f;volatile float right=-2.5f;
float sum;float difference;float product;float quotient;float integerFloat;float folded;float infinity;float nan;float negativeZero;
int integer;int order;int truth;int unordered;
int main(){int value=-32768;sum=left+right;difference=left-right;product=left*right;quotient=left/right;
integerFloat=(float)value;integer=(int)right;order=left>right;folded=0.1f*3.0f;infinity=1.0f/0.0f;nan=infinity-infinity;
truth=nan&&1;unordered=nan!=left;negativeZero=-sum+sum;negativeZero=-negativeZero;return 0;}`, abi, runtime);
  expect(result.bytes("sum",4)).toEqual(float32Bytes(0xbfa00000));
  expect(result.bytes("difference",4)).toEqual(float32Bytes(0x40700000));
  expect(result.bytes("product",4)).toEqual(float32Bytes(0xc0480000));
  expect(result.bytes("quotient",4)).toEqual(float32Bytes(0xbf000000));
  expect(result.bytes("integerFloat",4)).toEqual(float32Bytes(0xc7000000));
  expect(result.bytes("folded",4)).toEqual(float32Bytes(0x3e99999a));
  expect(result.bytes("infinity",4)).toEqual(float32Bytes(0x7f800000));
  expect(result.bytes("nan",4)).toEqual(float32Bytes(0x7fc00000));
  expect(result.bytes("negativeZero",4)).toEqual(float32Bytes(0x80000000));
  expect(result.integer("integer")).toBe(-2);expect(result.integer("order")).toBe(1);
  expect(result.integer("truth")).toBe(1);expect(result.integer("unordered")).toBe(1);
});

test.each(["ts-internal", "ts-static-frame"] as const)("compound lvalues and postfix/prefix are evaluated once through %s", abi => {
  const result = executeNumeric(`float value=1.25f;float first;float second;float third;int calls;int size;
float *next(){calls=calls+1;return &value;}
int main(){*next()+=2.0f;first=(*next())++;second=++(*next());third=value--;value*=2;value/=2.0f;size=sizeof(value+1);return 0;}`, abi, runtime);
  expect(result.bytes("first",4)).toEqual(float32Bytes(0x40500000));
  expect(result.bytes("second",4)).toEqual(float32Bytes(0x40a80000));
  expect(result.bytes("third",4)).toEqual(float32Bytes(0x40a80000));
  expect(result.bytes("value",4)).toEqual(float32Bytes(0x40880000));
  expect(result.integer("calls")).toBe(3);expect(result.integer("size")).toBe(4);
});

test.each(["ts-internal","ts-static-frame"] as const)("array assignment expression snapshots the value / %s",abi=>{
  const result=executeNumeric(`float values[2]={1.25f,0.0f};float first;float second;float third;int count;
int main(){int index=0;first=(values[index++]+=0.5f);second=(values[1]=first*2.0f);third=values[1]++;count=index;return 0;}`,abi,runtime);
  expect(result.bytes("values",8)).toEqual([...float32Bytes(0x3fe00000),...float32Bytes(0x40900000)]);
  expect(result.bytes("first",4)).toEqual(float32Bytes(0x3fe00000));expect(result.bytes("second",4)).toEqual(float32Bytes(0x40600000));
  expect(result.bytes("third",4)).toEqual(float32Bytes(0x40600000));expect(result.integer("count")).toBe(1);
});

test.each(["ts-internal","ts-static-frame"] as const)("returned pointer-to-float-array retains row stride / %s",abi=>{
  const result=executeNumeric("float matrix[2][2]={{1.0f,2.0f},{3.0f,3.5f}};float result;float (*rows())[2]{return matrix;}int main(){float (*pointer)[2];pointer=rows();result=pointer[1][1]+0.5f;return 0;}",abi,runtime);
  expect(result.bytes("result",4)).toEqual(float32Bytes(0x40800000));
});

test.each(["ts-internal", "ts-static-frame"] as const)("static initializers use the same binary32 arithmetic through %s",abi=>{
  const result=executeNumeric(`struct Pair{char tag;float value;};struct Pair pair={7,0.1f*3.0f};
float values[2]={1.0f/0.0f,0.0f/0.0f};int truncated=4.9f;float result;int integer;
int main(){static float saved=1.25f+2.5f;static int negative=-2.5f;result=saved;integer=negative;return 0;}`,abi,runtime);
  expect(result.bytes("pair",5)).toEqual([7,...float32Bytes(0x3e99999a)]);
  expect(result.bytes("values",8)).toEqual([...float32Bytes(0x7f800000),...float32Bytes(0x7fc00000)]);
  expect(result.bytes("result",4)).toEqual(float32Bytes(0x40700000));
  expect(result.integer("integer")).toBe(-2);expect(result.integer("truncated")).toBe(4);
});

test("recursive arithmetic and function-pointer operands preserve separate temporaries",()=>{
  const result=executeNumeric(`float result;float indirect;float accumulate(int depth){if(depth){return accumulate(depth-1)+0.5f;}return 0.0f;}
float add(float a,float b){return a+b;}float (*callback)(float,float);
int main(){callback=add;result=accumulate(3);indirect=callback(result,0.25f);return 0;}`,"ts-internal",runtime);
  expect(result.bytes("result",4)).toEqual(float32Bytes(0x3fc00000));expect(result.bytes("indirect",4)).toEqual(float32Bytes(0x3fe00000));
});

test.each(["ts-internal","ts-static-frame"] as const)("short-circuit and unary signs retain IEEE semantics / %s",abi=>{
  const result=executeNumeric(`float zero=-0.0f;float unchanged;float nan;int calls;int result;int byteResult;
int probe(){calls=calls+1;return 1;}
int main(){unchanged=+zero;if(zero&&probe()){result=9;}nan=0.0f/0.0f;if(nan||probe()){result=1;}byteResult=(char)(-2.5f);return 0;}`,abi,runtime);
  expect(result.bytes("unchanged",4)).toEqual(float32Bytes(0x80000000));
  expect(result.integer("calls")).toBe(0);expect(result.integer("result")).toBe(1);expect(result.integer("byteResult")).toBe(254);
});

test.each(["ts-internal","ts-static-frame"] as const)("source runtime links arithmetic helpers / %s",abi=>{
  const result=executeNumeric("volatile float left=1.25f;volatile float right=2.5f;float result;int main(){result=(left/right)*2.0f;return 0;}",abi,runtime,true);
  expect(result.bytes("result",4)).toEqual(float32Bytes(0x3f800000));
});

test.each(["ts-internal","ts-static-frame"] as const)("documented simultaneous equations execute / %s",abi=>{
  const source=fs.readFileSync(path.resolve(__dirname,"../../../docs/examples/float-equations.c"),"utf8");
  const result=executeNumeric(source,abi,runtime);
  expect(result.bytes("x",4)).toEqual(float32Bytes(0x3fc00000));expect(result.bytes("y",4)).toEqual(float32Bytes(0x40100000));
  expect(result.output).toBe("EQUATIONS OK\n");
});

test("compiler folding matches independent exact oracle",()=>{
  for(const vector of vectors.arithmetic)expect({vector,actual:float32Binary(operations[vector.op],vector.left,vector.right)}).toEqual({vector,actual:vector.expected});
  for(const vector of vectors.comparison)expect(["==","!=","<","<=",">",">="].map(op=>float32Compare(op,vector.left,vector.right))).toEqual(vector.expected);
  for(const vector of vectors.fromInt)expect(float32FromInt(vector.value)).toBe(vector.expected);
  for(const vector of vectors.toInt)expect(float32ToInt(vector.bits)).toBe(vector.expected);
});

const arithmeticBatches=chunks(vectors.arithmetic,12).flatMap((batch,index)=>(["ts-internal","ts-static-frame"] as const).map(abi=>({batch,index,abi})));
test.each(arithmeticBatches)("IEEE arithmetic batch $index / $abi",({batch,abi})=>{
  const source=raw+`float results[${batch.length}];int main(){`+batch.map((vector,i)=>setBits("left",vector.left)+setBits("right",vector.right)+`results[${i}]=left.value${operations[vector.op]}right.value;`).join("")+"return 0;}";
  const result=executeNumeric(source,abi,runtime);
  expect(result.bytes("results",batch.length*4)).toEqual(batch.flatMap(vector=>float32Bytes(vector.expected)));
});

const comparisonBatches=chunks(vectors.comparison,8).flatMap((batch,index)=>(["ts-internal","ts-static-frame"] as const).map(abi=>({batch,index,abi})));
test.each(comparisonBatches)("IEEE comparison batch $index / $abi",({batch,abi})=>{
  const source=raw+`int results[${batch.length*6}];int main(){`+batch.map((vector,i)=>setBits("left",vector.left)+setBits("right",vector.right)+["==","!=","<","<=",">",">="].map((op,j)=>`results[${i*6+j}]=left.value${op}right.value;`).join("")).join("")+"return 0;}";
  const result=executeNumeric(source,abi,runtime);
  expect(result.bytes("results",batch.length*12)).toEqual(batch.flatMap(vector=>vector.expected.flatMap(integerBytes)));
});

const conversionBatches=chunks(vectors.toInt,16).flatMap((batch,index)=>(["ts-internal","ts-static-frame"] as const).map(abi=>({batch,index,abi})));
test.each(conversionBatches)("IEEE conversion / truth batch $index / $abi",({batch,abi})=>{
  const source=raw+`int results[${batch.length*2}];int main(){`+batch.map((vector,i)=>setBits("left",vector.bits)+`results[${i*2}]=(int)left.value;if(left.value){results[${i*2+1}]=1;}else{results[${i*2+1}]=0;}`).join("")+"return 0;}";
  const result=executeNumeric(source,abi,runtime);
  expect(result.bytes("results",batch.length*4)).toEqual(batch.flatMap(vector=>[...integerBytes(vector.expected),...integerBytes(vector.truth)]));
});

test.each(["ts-internal","ts-static-frame"] as const)("int16 conversion boundaries / %s",abi=>{
  const source=`float results[${vectors.fromInt.length}];int main(){int input;`+vectors.fromInt.map((vector,i)=>`input=${vector.value};results[${i}]=(float)input;`).join("")+"return 0;}";
  expect(executeNumeric(source,abi,runtime).bytes("results",vectors.fromInt.length*4)).toEqual(vectors.fromInt.flatMap(vector=>float32Bytes(vector.expected)));
});
