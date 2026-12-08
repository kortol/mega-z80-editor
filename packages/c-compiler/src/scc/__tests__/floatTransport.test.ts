import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLogger, Z80DebugCore } from "@mz80/core";
import { encodeFloat32Literal, float32Bytes } from "../float32";
import { TsSccCompilerAdapter } from "../tsCompilerAdapter";
import { compileSccProgram } from "../compileProgram";
import { executeNumeric } from "./support/numericExecution";

test.each([
  ["0.0f", 0], ["-0.0f", 0x80000000], ["1.25f", 0x3fa00000], ["-2.5f", 0xc0200000],
  [".5F", 0x3f000000], ["1e-3f", 0x3a83126f], ["1.17549435082228750796873653722224568e-38f", 0x800000],
  ["1.40129846432481707092372958328991613e-45f", 1], ["7.00649232162408535461864791644958065e-46f", 0],
  ["1.000000059604644775390625f", 0x3f800000], ["1.0000000596046447753906250000000000001f", 0x3f800001],
  ["1.000000178813934326171875f", 0x3f800002], ["3.40282346638528859811704183484516925440e38f", 0x7f7fffff],
] as const)("encodes exact decimal %s", (literal, bits) => expect(encodeFloat32Literal(literal)).toBe(bits));
test("rejects double literals and finite literal overflow", () => {
  expect(() => encodeFloat32Literal("1.0")).toThrow("double");
  expect(() => encodeFloat32Literal("3.4028236e38f")).toThrow("overflow");
});

test.each(["ts-internal", "ts-static-frame"] as const)("float storage and value call/return in CP/M: %s", abi => {
  const result = executeNumeric("#include <mz80_float.h>\nfloat original=1.25f;float result;float identity(float value){return value;}int main(){result=identity(original);return 0;}", abi, { platform: "cpm", profile: "lite", features: ["float"] });
  expect(result.bytes("original", 4)).toEqual(float32Bytes(0x3fa00000));
  expect(result.bytes("result", 4)).toEqual(float32Bytes(0x3fa00000));
});

test.each(["ts-internal", "ts-static-frame"] as const)("selected float module also works with source runtime: %s", abi => {
  const result = executeNumeric("#include <stdio.h>\nfloat original=(float)1.25f;float result;float copy(float value){return value;}int main(){result=copy(original);puts(\"FLOAT\");return 0;}", abi, { platform: "cpm", profile: "full", features: ["float"] }, true);
  expect(result.bytes("result", 4)).toEqual(float32Bytes(0x3fa00000));
  expect(result.output).toBe("FLOAT\n");
});

test.each(["ts-internal", "ts-static-frame"] as const)("documented float transport example executes: %s", abi => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../../docs/examples/float-transport.c"), "utf8");
  const result = executeNumeric(source, abi, { platform: "cpm", profile: "lite", features: ["float"] });
  expect(result.bytes("result", 4)).toEqual(float32Bytes(0x3fa00000));
  expect(result.output).toBe("4 bytes\n");
});

test.each(["ts-internal", "ts-static-frame"] as const)("mixed widths, private parameter writes and nested snapshots: %s", abi => {
  const result = executeNumeric(`float original=1.25f;float firstResult;float changedResult;int tag;
float replace(int left,float value,int right){tag=left+right;value=-2.5f;return value;}
float first(float left,float right){return left;}
int main(){int counter=4;while(counter){firstResult=first(original,replace(2,original,3));counter=counter-1;}changedResult=replace(4,original,5);return 0;}`, abi, { platform: "cpm", profile: "lite", features: ["float"] });
  expect(result.bytes("original", 4)).toEqual(float32Bytes(0x3fa00000));
  expect(result.bytes("firstResult", 4)).toEqual(float32Bytes(0x3fa00000));
  expect(result.bytes("changedResult", 4)).toEqual(float32Bytes(0xc0200000));
  expect(result.integer("tag")).toBe(9);
});

test.each(["ts-internal", "ts-static-frame"] as const)("argument snapshot precedes mutation by later argument: %s", abi => {
  const result = executeNumeric(`float original=1.25f;float result;
float mutate(){original=-2.5f;return original;}float first(float left,float right){return left;}
int main(){result=first(original,mutate());return 0;}`, abi, { platform: "cpm", profile: "lite", features: ["float"] });
  expect(result.bytes("original", 4)).toEqual(float32Bytes(0xc0200000));
  expect(result.bytes("result", 4)).toEqual(float32Bytes(0x3fa00000));
});

test.each(["ts-internal", "ts-static-frame"] as const)("float parameter address and integer return: %s", abi => {
  const result = executeNumeric(`float original=1.25f;float stored;int code;
int store(float value,int tag){float *pointer;pointer=&value;*pointer=-2.5f;stored=value;return tag;}
int main(){code=store(original,37);return 0;}`, abi, { platform: "cpm", profile: "lite", features: ["float"] });
  expect(result.bytes("original", 4)).toEqual(float32Bytes(0x3fa00000));
  expect(result.bytes("stored", 4)).toEqual(float32Bytes(0xc0200000));
  expect(result.integer("code")).toBe(37);
});

test.each(["ts-internal", "ts-static-frame"] as const)("float pointer increment/decrement uses four-byte stride: %s", abi => {
  const result = executeNumeric("float values[2]={1.25f,-2.5f};float first;float second;int main(){float *pointer;pointer=values;pointer++;second=*pointer;--pointer;first=*pointer;return 0;}", abi, { platform: "cpm", profile: "lite", features: ["float"] });
  expect(result.bytes("first", 4)).toEqual(float32Bytes(0x3fa00000));
  expect(result.bytes("second", 4)).toEqual(float32Bytes(0xc0200000));
});

test.each(["ts-internal", "ts-static-frame"] as const)("conditional and comma results retain float type: %s", abi => {
  const result = executeNumeric("float first;float second;int tag;float select(int flag){return (tag=37,flag?1:1.25f);}int main(){first=select(0);second=select(1);return 0;}", abi, { platform: "cpm", profile: "lite", features: ["float"] });
  expect(result.bytes("first", 4)).toEqual(float32Bytes(0x3fa00000));
  expect(result.bytes("second", 4)).toEqual(float32Bytes(0x3f800000));
  expect(result.integer("tag")).toBe(37);
});

test.each(["ts-internal", "ts-static-frame"] as const)("sizeof(float) works in static initializers: %s", abi => {
  const result = executeNumeric("int globalSize=sizeof(float);int result;int main(){static int localSize=sizeof(float);result=globalSize+localSize;return 0;}", abi, { platform: "cpm", profile: "lite", features: ["float"] });
  expect(result.integer("result")).toBe(8);
});

test.each(([0x7fc12345, 0x7f812345, 0x7f800000, 0x00000001] as const).flatMap(bits => (["ts-internal", "ts-static-frame"] as const).map(abi => ({ abi, bits }))))("transport preserves raw binary32 payload: %o", ({ abi, bits }) => {
  const result = executeNumeric(`union Bits{float value;char bytes[4];};union Bits original={.bytes={${float32Bytes(bits).join(",")}}};float result;
float copy(float value){return value;}int main(){result=copy(original.value);return 0;}`, abi, { platform: "cpm", profile: "lite", features: ["float"] });
  expect(result.bytes("result", 4)).toEqual(float32Bytes(bits));
});

test("internal recursive and indirect float return", () => {
  const result = executeNumeric(`float result;float recur(int depth,float value){if(depth){return recur(depth-1,value);}return value;}
float (*callback)(int,float);int main(){callback=recur;result=callback(4,-0.0f);return 0;}`, "ts-internal", { platform: "cpm", profile: "lite", features: ["float"] });
  expect(result.bytes("result", 4)).toEqual(float32Bytes(0x80000000));
});

test("fixed float parameter, integer varargs and float destination use distinct slots", () => {
  const result = executeNumeric(`#include <stdarg.h>\nfloat result;int tag;
float choose(float fixed,...){va_list list;va_start(list,fixed);tag=va_arg(list,int);va_end(list);return fixed;}
int main(){result=choose(-2.5f,37);return 0;}`, "ts-internal", { platform: "cpm", profile: "lite", features: ["float"] });
  expect(result.bytes("result", 4)).toEqual(float32Bytes(0xc0200000));
  expect(result.integer("tag")).toBe(37);
});

test("float prototype and definition link across translation units; mismatched legacy ABI is rejected", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mz80-float-link-"));
  try {
    const adapter = new TsSccCompilerAdapter(), logger = createLogger("quiet");
    const provider = path.join(dir, "provider.c"), caller = path.join(dir, "caller.c"), output = path.join(dir, "probe.com");
    fs.writeFileSync(provider, "float echo(float value){return value;}");
    const library = adapter.compileToRel(logger, { inputFile: provider, tempDir: dir, runtimeFeatures: ["float"] });
    fs.writeFileSync(caller, "typedef float Number;float echo(Number);float result;int main(){result=echo(-2.5f);return 0;}");
    const options = { inputFile: caller, outputFile: output, tempDir: dir, runtime: { platform: "cpm" as const, profile: "lite" as const, features: ["float" as const] }, libraries: [library.relFile], com: true, map: true };
    compileSccProgram(logger, options, { compilerAdapter: adapter });
    const core = new Z80DebugCore(false); core.setCpm22Enabled(true); core.setAllowOutOfImage(true); core.loadImage(fs.readFileSync(output), 0x100); core.setEntry(0x100);
    expect(core.run(200000).reason).toBe("BDOS 0: terminate");
    const map = fs.readFileSync(path.join(dir, "probe.map"), "utf8");
    expect(core.readMemory(Number.parseInt(/^RESULT\s*= \$([0-9a-f]+)/im.exec(map)![1], 16), 4)).toEqual(float32Bytes(0xc0200000));
    fs.writeFileSync(provider, "int echo(int value){return value;}");
    adapter.compileToRel(logger, { inputFile: provider, tempDir: dir, runtimeFeatures: ["float"] });
    expect(() => compileSccProgram(logger, options, { compilerAdapter: adapter })).toThrow("ABI mismatch");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("internal arrays, packed aggregate fields and aggregate return consumers", () => {
  const result = executeNumeric(`struct Packed{char lead;float value;char tail;};
struct Packed packed={65,1.25f,66};
float grid[2][2]={{1.25f,-2.5f},{0.0f,-0.0f}};float result;int size;
struct Packed copy(struct Packed item){return item;}
int main(){struct Packed local={67,-2.5f,68};float values[2]={1.25f,-0.0f};float *pointer;
pointer=values;pointer=pointer+1;result=*pointer;packed=copy(local);grid[1][0]=packed.value;size=sizeof(float)+sizeof(packed);return 0;}`, "ts-internal", { platform: "cpm", profile: "lite", features: ["float"] });
  expect(result.bytes("result", 4)).toEqual(float32Bytes(0x80000000));
  expect(result.bytes("packed", 6)).toEqual([67, ...float32Bytes(0xc0200000), 68]);
  expect(result.bytes("grid", 16)).toEqual([ ...float32Bytes(0x3fa00000), ...float32Bytes(0xc0200000), ...float32Bytes(0xc0200000), ...float32Bytes(0x80000000)]);
  expect(result.integer("size")).toBe(10);
});

function compile(source: string, features: Array<"float"> = ["float"]): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mz80-float-diagnostic-"));
  try {
    const inputFile = path.join(dir, "probe.c"); fs.writeFileSync(inputFile, source);
    new TsSccCompilerAdapter().compileToRel(createLogger("quiet"), { inputFile, tempDir: dir, runtimeFeatures: features });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
test("float is opt-in", () => expect(() => compile("float value;int main(){return 0;}", [])).toThrow("must be selected"));
test.each(["%", "&", "<<"])("float rejects integer-only operator %s", op => expect(() => compile(`float value;int main(){value=value${op}1.0f;return 0;}`)).toThrow("integer"));
test("unprototyped float call rejects unsupported double promotion", () => expect(() => compile("int main(){unknown(1.0f);return 0;}")).toThrow("promotion"));
test.each([
  "int main(){float values[2];values[1.0f]=0.0f;return 0;}",
  "#include <stdarg.h>\nint var(int fixed,...){va_list list;float value;va_start(list,fixed);value=va_arg(list,float);return 0;}int main(){return 0;}",
  "int var(int fixed,...){return fixed;}int main(){return var(1,1.0f);}",
  "float identity(float value){return value;}float (*pointer)(int);int main(){pointer=identity;return 0;}",
  "float value=1.0;int main(){return 0;}",
  "double value;int main(){return 0;}",
  "float echo(float value);float echo(int value){return 1.0f;}int main(){return 0;}",
  "float value;int main(){switch(value){case 1:return 0;}return 1;}",
  "float value;int main(){value=(float)\"text\";return 0;}",
  "int main(){const float value=1.0f;value++;return 0;}",
])("rejects unsupported or invalid float operation: %s", source => expect(() => compile(source)).toThrow());
test("unused float typedef still requires feature selection", () => expect(() => compile("typedef float number;int main(){return 0;}", [])).toThrow("must be selected"));
