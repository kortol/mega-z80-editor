import { executeNumeric } from "./support/numericExecution";
import { float32Bytes } from "../float32";
import fs from "node:fs";
import path from "node:path";

const runtime={platform:"cpm" as const,profile:"lite" as const,features:["float" as const]};
const abis=["ts-internal","ts-static-frame"] as const;
const bytes=(text:string)=>Array.from(text+"\0",c=>c.charCodeAt(0));
const raw=(bits:number)=>float32Bytes(bits).join(",");
const decode=(data:number[])=>String.fromCharCode(...data.slice(0,data.indexOf(0)));

// Independent exact decimal oracle using BigInt quotient/remainder throughout.
function scientific(bits:number):string {
  const sign=bits>>>31?"-":"",exponent=(bits>>>23)&255,mantissa=bits&0x7fffff;
  if(exponent===255)return mantissa?"nan":sign+"inf";
  if(!exponent&&!mantissa)return sign+"0";
  let numerator=BigInt(mantissa+(exponent?0x800000:0)),denominator=1n;
  const power=exponent?exponent-150:-149;
  if(power>=0)numerator<<=BigInt(power);else denominator<<=BigInt(-power);
  let decimal=0;
  while(numerator<denominator){numerator*=10n;decimal--;}
  while(numerator>=denominator*10n){denominator*=10n;decimal++;}
  numerator*=100000000n;
  let rounded=numerator/denominator;
  const remainder=numerator%denominator;
  if(remainder*2n>denominator || (remainder*2n===denominator && (rounded&1n)))rounded++;
  if(rounded===1000000000n){rounded=100000000n;decimal++;}
  const digits=String(rounded);
  return sign+digits[0]+"."+digits.slice(1)+"e"+(decimal<0?"-":"+")+String(Math.abs(decimal)).padStart(2,"0");
}

const parseCases:[string,number,number][]=[
  ["0",0,0],["-0e999999999999",0x80000000,0],["+1.25E+0",0x3fa00000,0],
  ["-2.5",0xc0200000,0],["inf",0x7f800000,0],["-inf",0xff800000,0],["nan",0x7fc00000,0],
  ["1.000000059604644775390625",0x3f800000,0],
  ["1.000000059604644775390625"+"0".repeat(110)+"1",0x3f800001,0],
  ["1.000000178813934326171875",0x3f800002,0],
  ["7.00649232162408535461864791644958065640130970938257885878534141944895541342930300743319094181060791015625e-46",0,0],
  ["7.00649232162408535461864791644958065640130970938257885878534141944895541342930300743319094181060791015625"+"0".repeat(40)+"1e-46",1,0],
  ["1.401298464324817e-45",1,0],["1.1754943508222875e-38",0x00800000,0],
  ["3.4028234663852886e38",0x7f7fffff,0],["3.40282356779733661637539395458142568448e38",0,1],
  ["1e100000000000000000000",0,1],["-1e-9999999999999",0x80000000,0],
  ...[""," 1","1 ",".5","1.","1e","1e+","1e2x","0x1p0","+inf","-nan","NaN","1..0","1e999x"].map(text=>[text,0,3] as [string,number,number]),
  ["0".repeat(4097),0,3],["0".repeat(4096),0,0],
  ["0."+"0".repeat(3000)+"1e3001",0x3f800000,0],
];

describe.each(abis)("binary32 text / %s",abi=>{
  test("array element addresses retain float stride and evaluate index once",()=>{
    const result=executeNumeric(`#include <mz80_float.h>
float values[3]={7.0f,8.0f,9.0f};char text[16];int count;
int main(){int index=1;if(mz80_f32_v1_parse(&values[index++],"1.25"))return 1;if(mz80_f32_v1_format(text,16,&values[index-1]))return 1;count=index;return 0;}`,abi,runtime);
    expect(result.integer("count")).toBe(2);
    expect(result.bytes("values",12)).toEqual([0,0,224,64,0,0,160,63,0,0,16,65]);
    expect(decode(result.bytes("text",16))).toBe("1.25000000e+00");
  });
  test("three-variable equations, pivot swap, residuals and singular detection",()=>{
    const source=fs.readFileSync(path.resolve(__dirname,"../../../docs/examples/float-equations3.c"),"utf8");
    const result=executeNumeric(source,abi,runtime);
    expect(result.integer("passed")).toBe(3);
    expect(result.output).toBe("1.00000000e+00\n2.00000000e+00\n3.00000000e+00\nPIVOT OK\nSINGULAR OK\n");
    expect(result.map).not.toContain("MZ80_F32_V1_PARSE");
  });
  test.each(Array.from({length:Math.ceil(parseCases.length/5)},(_,i)=>i))("parse batch %i",batch=>{
    const cases=parseCases.slice(batch*5,batch*5+5);
    const declarations=cases.map(([text],i)=>`char text${i}[${text.length+1}]={${bytes(text)}};char result${i}[4]={17,34,51,68};int status${i};`).join("\n");
    const program=declarations+"int main(){"+cases.map((_,i)=>`status${i}=mz80_f32_v1_parse(result${i},text${i});`).join("")+"return 0;}";
    const result=executeNumeric(program,abi,runtime);
    cases.forEach(([,bits,status],i)=>{
      expect(result.integer(`status${i}`)).toBe(status);
      expect(result.bytes(`result${i}`,4)).toEqual(status?[17,34,51,68]:float32Bytes(bits));
    });
  });
  const values=[0,0x80000000,0x7f800000,0xff800000,0x7fc01234,1,2,0x007fffff,0x00800000,0x7f7fffff,
    0x3fa00000,0xc0200000,0x3f800001,0x49742402,0x49742406,0x3eaaaaab,0x80000001,0x12345678,0x6543210f];
  test.each(Array.from({length:Math.ceil(values.length/4)},(_,i)=>i))("format exact oracle and bit roundtrip batch %i",batch=>{
    const cases=values.slice(batch*4,batch*4+4);
    const source=cases.map((bits,i)=>`char value${i}[4]={${raw(bits)}};char text${i}[16];char back${i}[4];int status${i};int parsed${i};`).join("\n")+
      "int main(){"+cases.map((_,i)=>`status${i}=mz80_f32_v1_format(text${i},16,value${i});parsed${i}=mz80_f32_v1_parse(back${i},text${i});`).join("")+"return 0;}";
    const result=executeNumeric(source,abi,runtime);
    cases.forEach((bits,i)=>{
      expect(result.integer(`status${i}`)).toBe(0);expect(result.integer(`parsed${i}`)).toBe(0);
      expect(decode(result.bytes(`text${i}`,16))).toBe(scientific(bits));
      expect(result.bytes(`back${i}`,4)).toEqual(float32Bytes(bits===0x7fc01234?0x7fc00000:bits));
    });
  });
  test("capacity, nulls and error atomicity",()=>{
    const result=executeNumeric(`#include <mz80_float.h>
float value=-1.25f;char output[16]={65,66,67,0};int small;int zero;int invalid;int nullInput;int nullOutput;int nullValue;int nullFormat;
int main(){small=mz80_f32_v1_format(output,15,&value);zero=mz80_f32_v1_format(output,0,&value);
invalid=mz80_f32_v1_format(output,-1,&value);nullInput=mz80_f32_v1_parse(&value,0);nullOutput=mz80_f32_v1_parse(0,"1");
nullValue=mz80_f32_v1_format(output,16,0);nullFormat=mz80_f32_v1_format(0,16,&value);return 0;}`,abi,runtime);
    expect(result.bytes("output",4)).toEqual([65,66,67,0]);expect(result.bytes("value",4)).toEqual(float32Bytes(0xbfa00000));
    for(const name of ["small","zero"])expect(result.integer(name)).toBe(4);
    for(const name of ["invalid","nullInput","nullOutput","nullValue","nullFormat"])expect(result.integer(name)).toBe(3);
  });
});

test("source-runtime includes decimal providers",()=>{
  const result=executeNumeric(`#include <mz80_float.h>
#include <stdio.h>
float value;char text[16];int main(){if(mz80_f32_v1_parse(&value,"-0.125"))return 1;if(mz80_f32_v1_format(text,16,&value))return 1;puts(text);return 0;}`,"ts-internal",runtime,true);
  expect(result.output).toBe("-1.25000000e-01\n");
});
