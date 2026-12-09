import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {assemble} from '@mz80/assembler';import {createLogger,link,Z80DebugCore} from '@mz80/core';
import {parseProgram} from '../tsFrontendParser';import {analyzeProgram} from '../tsFrontendSemantic';
import {lowerSourceProgram} from '../tsFrontendLowering';import {emitProgram} from '../tsProgram';
import {translateSccAsm} from '../translateAsm';import {getBundledRuntimeArtifacts} from '../runtimeArtifacts';
const compile=(source:string)=>analyzeProgram(parseProgram(source,undefined,{integerModel:'c89-16'}),source,undefined,{integerTransportOnly:true});
function execute(source:string,abi:'ts-internal'|'ts-static-frame') {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-c1-transport-'));
 try {
  const spec=lowerSourceProgram(compile(source),'integer-transport',source,undefined,abi);
  const assembly=path.join(root,'probe.asm'),object=path.join(root,'probe.rel'),output=path.join(root,'probe.com');
  fs.writeFileSync(assembly,translateSccAsm(emitProgram(spec)));
  expect(assemble(createLogger('quiet'),assembly,object,{relVersion:2}).errors).toEqual([]);
  const runtime=getBundledRuntimeArtifacts({platform:'cpm',profile:'lite'});
  link([runtime.crtRelPath,object],output,{com:true,orgText:'100H',map:true});
  const core=new Z80DebugCore(false);core.setCpm22Enabled(true);core.setAllowOutOfImage(true);core.loadImage(fs.readFileSync(output),256);core.setEntry(256);
  expect(core.run(1000000).reason).toBe('BDOS 0: terminate');
  const map=fs.readFileSync(path.join(root,'probe.map'),'utf8');
  const read=(name:string)=>core.readMemory(parseInt(new RegExp(`^${name}\\s*= \\$([0-9a-f]+)`,'im').exec(map)![1],16),2);
  return read;
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
test.each(['ts-internal','ts-static-frame'] as const)('C1 scalar byte transport reaches CP/M through %s',abi=>{
 const read=execute(`signed char signedByte=255;unsigned char unsignedByte=255;char plainByte=255;
int signedResult;int unsignedResult;int plainResult;int castResult;unsigned int word=65535U;unsigned int copied;
signed char identity(signed char input){return input;}
int main(){signed char local=128;signedResult=identity(signedByte);unsignedResult=unsignedByte;plainResult=plainByte;castResult=(signed char)local;copied=word;return 0;}`,abi);
 expect(read('signedResult')).toEqual([255,255]);expect(read('unsignedResult')).toEqual([255,0]);expect(read('plainResult')).toEqual([255,0]);
 expect(read('castResult')).toEqual([128,255]);expect(read('copied')).toEqual([255,255]);
});
test('bound scalar and pointer types retain C1 metadata',()=>{
 const bound=compile('unsigned short value; signed char *pointer; int main(){return 0;}');
 expect(bound.globals[0].type).toMatchObject({integerType:'unsigned short',width:2});
 expect(bound.globals[1].type).toMatchObject({pointeeIntegerType:'signed char'});
});
test.each(['ts-internal','ts-static-frame'] as const)('arrays, pointer decay and dereference retain byte signs / %s',abi=>{
 const read=execute('signed char values[3]={127,128,255};unsigned char bytes[2]={128,255};signed char *pointer;int first;int second;int third;int positive;int indirect;int address;int main(){pointer=values;first=values[0];second=values[1];third=values[2];positive=bytes[1];indirect=*pointer;pointer=&values[2];address=*pointer;return 0;}',abi);
 expect(read('first')).toEqual([127,0]);expect(read('second')).toEqual([128,255]);expect(read('third')).toEqual([255,255]);
 expect(read('positive')).toEqual([255,0]);expect(read('indirect')).toEqual([127,0]);expect(read('address')).toEqual([255,255]);
});
test.each(['ts-internal','ts-static-frame'] as const)('packed field load and pointer access retain integer metadata / %s',abi=>{
 const read=execute('struct R{char tag;signed char value;unsigned short word;};struct R row={65,255,65535U};struct R *pointer;int signedResult;unsigned int wordResult;int viaPointer;int main(){pointer=&row;signedResult=row.value;wordResult=row.word;viaPointer=pointer->value;return 0;}',abi);
 expect(read('signedResult')).toEqual([255,255]);expect(read('wordResult')).toEqual([255,255]);expect(read('viaPointer')).toEqual([255,255]);
});
test.each(['ts-internal','ts-static-frame'] as const)('direct addresses and array parameters preserve signed loads / %s',abi=>{
 const read=execute('signed char value=255;signed char values[2]={128,255};struct R{char tag;signed char byte;signed char bytes[2];};struct R row={65,255,{128,255}};int a;int b;int c;int d;int e;int param(signed char *items){return items[1];}int main(){a=*(&value);b=*(&values[0]);c=*(&row.byte);d=param(values);e=row.bytes[0];return 0;}',abi);
 expect(read('a')).toEqual([255,255]);expect(read('b')).toEqual([128,255]);expect(read('c')).toEqual([255,255]);expect(read('d')).toEqual([255,255]);expect(read('e')).toEqual([128,255]);
});
test.each(['ts-internal','ts-static-frame'] as const)('stores, pointer fields and word arrays preserve C1 transport / %s',abi=>{
 const read=execute('signed char value;struct R{char tag;signed char *pointer;};struct R row;signed char bytes[2];unsigned int words[2]={32768U,65535U};int a;int b;unsigned int high;unsigned int maximum;int main(){row.pointer=&value;*row.pointer=255;a=*row.pointer;bytes[1]=128;b=bytes[1];high=words[0];maximum=words[1];return 0;}',abi);
 expect(read('a')).toEqual([255,255]);expect(read('b')).toEqual([128,255]);expect(read('high')).toEqual([0,128]);expect(read('maximum')).toEqual([255,255]);
});
test('automatic arrays and records execute through internal ABI',()=>{
 const read=execute('struct R{char tag;signed char value;};int a;int b;int main(){signed char bytes[2]={128,255};struct R local={65,255};a=bytes[0];b=local.value;return 0;}','ts-internal');
 expect(read('a')).toEqual([128,255]);expect(read('b')).toEqual([255,255]);
});
test('array parameters preserve signedness through internal ABI',()=>{
 const source='signed char bytes[2]={128,255};int result;int read(signed char items[]){return items[1];}int main(){result=read(bytes);return 0;}';
 expect(execute(source,'ts-internal')('result')).toEqual([255,255]);
 expect(()=>execute(source,'ts-static-frame')).toThrow(/ts-static-frame/);
});
test.each(['ts-internal','ts-static-frame'] as const)('explicit pointer casts change byte interpretation / %s',abi=>{
 const read=execute('signed char byte=255;signed char *pointer;int signedResult;int unsignedResult;int main(){pointer=&byte;signedResult=*((signed char *)pointer);unsignedResult=*((unsigned char *)pointer);return 0;}',abi);
 expect(read('signedResult')).toEqual([255,255]);expect(read('unsignedResult')).toEqual([255,0]);
});
test.each(['ts-internal','ts-static-frame'] as const)('signed byte cast evaluates its call once / %s',abi=>{
 const source='unsigned int word=65535U;unsigned int saved;int result;unsigned int take(){saved=word;word=0;return saved;}int main(){result=(signed char)take();return 0;}';
 const read=execute(source,abi);
 expect(read('result')).toEqual([255,255]);expect(read('saved')).toEqual([255,255]);expect(read('word')).toEqual([0,0]);
});
test.each(['ts-internal','ts-static-frame'] as const)('all 256 signed byte patterns execute / %s',abi=>{
 const values=Array.from({length:256},(_,i)=>i);
 const source='signed char cell;'+values.map(i=>`int value${i};`).join('')+'int main(){'+values.map(i=>`cell=${i};value${i}=cell;`).join('')+'return 0;}';
 const read=execute(source,abi);
 for(const value of values)expect(read(`value${value}`)).toEqual([value,value>=128?255:0]);
});
test.each(['unsigned int value;int main(){return value<1U;}','int main(){return 65535U/2U;}','int main(){return 32768U>>15;}'])('Slice 2 arithmetic is accepted: %s',source=>expect(()=>compile(source)).not.toThrow());

test.each(['ts-internal','ts-static-frame'] as const)('multidimensional signed/unsigned transport / %s',abi=>{
 const read=execute('signed char bytes[2][2][2]={{{127,128},{255,1}},{{2,3},{4,255}}};unsigned short words[2][2]={{32768U,65535U},{1,2}};int a;int b;int c;unsigned int d;int main(){a=bytes[0][0][1];b=bytes[0][1][0];bytes[1][1][0]=128;c=bytes[1][1][0];d=words[0][1];return 0;}',abi);
 expect(read('a')).toEqual([128,255]);expect(read('b')).toEqual([255,255]);expect(read('c')).toEqual([128,255]);expect(read('d')).toEqual([255,255]);
});

test.each(['ts-internal','ts-static-frame'] as const)('pointer-to-array parameter retains C1 signs / %s',abi=>{
 const read=execute('signed char bytes[2][2][2]={{{127,128},{255,1}},{{2,3},{4,255}}};int result;int read(signed char (*items)[2][2]){return items[1][1][1];}int main(){result=read(bytes);return 0;}',abi);
 expect(read('result')).toEqual([255,255]);
});

test.each(['ts-internal','ts-static-frame'] as const)('multidimensional field and initialized row pointers / %s',abi=>{
 const read=execute('struct R{char tag;signed char cells[2][2];};struct R row={65,{{128,255},{1,2}}};signed char bytes[2][2]={{128,255},{1,2}};signed char (*pointer)[2]=bytes;int a;int b;int c;int main(){a=row.cells[0][0];b=pointer[0][1];row.cells[1][0]=255;c=row.cells[1][0];return 0;}',abi);
 expect(read('a')).toEqual([128,255]);expect(read('b')).toEqual([255,255]);expect(read('c')).toEqual([255,255]);
});

test('automatic and static local arrays, typedefs and array parameters / internal',()=>{
 const read=execute('typedef signed char Byte;int a;int b;int c;int read(Byte items[][2][2]){return items[0][1][1];}int main(){Byte local[1][2][2]={{{1,128},{2,255}}};static Byte saved[1][2]={{128,255}};a=read(local);b=saved[0][0];c=local[0][0][1];return 0;}','ts-internal');
 expect(read('a')).toEqual([255,255]);expect(read('b')).toEqual([128,255]);expect(read('c')).toEqual([128,255]);
});

test.each([
 'signed char rows[2][2];unsigned char (*p)[2];int main(){p=rows;return 0;}',
 'signed char rows[2][2];signed char (*p)[3];int main(){p=rows;return 0;}',
 'signed char rows[2][2];unsigned char (*p)[2]=rows;int main(){return 0;}',
 'signed char rows[2][2];int read(unsigned char items[][2]){return 0;}int main(){return read(rows);}',
 'int read(signed char items[][2]);int read(signed char items[][3]);int main(){return 0;}',
])('multidimensional pointer incompatibility is diagnosed: %s',source=>expect(()=>compile(source)).toThrow(/C1/));

test.each([
 'signed char rows[2][2];int main(){return rows[0+1][0];}',
 'signed char rows[2][2];int main(){return rows[0][0+1];}',
 'signed char rows[2][2];int main(){return (rows+1)[0][0];}',
])('Slice 2 permits typed arithmetic in subscripts: %s',source=>expect(()=>compile(source)).not.toThrow());

test.each(['ts-internal','ts-static-frame'] as const)('all scalar element types retain four-dimensional transport / %s',abi=>{
 const cases=[['char',255,0],['signed char',255,255],['unsigned char',255,0],['short',65535,255],['unsigned short',65535,255],['int',32768,128],['unsigned int',65535,255]] as const;
 const declarations=cases.map(([type,value],i)=>`${type} cells${i}[1][1][1][1]={{{{${value}U}}}};unsigned int result${i};`).join('');
 const body=cases.map((_,i)=>`result${i}=cells${i}[0][0][0][0];`).join('');
 const read=execute(declarations+`int main(){${body}return 0;}`,abi);
 cases.forEach(([,value,high],i)=>expect(read(`result${i}`)).toEqual([value&255,high]));
});

test('aggregate and object-pointer multidimensional elements / internal',()=>{
 const source='signed char byte=255;struct R{signed char byte;unsigned short word;};struct R rows[1][1][1]={{{{255,65535U}}}};signed char *pointers[1][1]={{&byte}};int a;int b;unsigned int c;int main(){a=rows[0][0][0].byte;b=*pointers[0][0];c=rows[0][0][0].word;return 0;}';
 const read=execute(source,'ts-internal');
 expect(read('a')).toEqual([255,255]);expect(read('b')).toEqual([255,255]);expect(read('c')).toEqual([255,255]);
 expect(()=>execute(source,'ts-static-frame')).toThrow(/ts-static-frame/);
});

test.each(['ts-internal','ts-static-frame'] as const)('object-pointer multidimensional elements / %s',abi=>{
 expect(execute('signed char byte=255;signed char *rows[1][1]={{&byte}};int result;int main(){result=*rows[0][0];return 0;}',abi)('result')).toEqual([255,255]);
});

test('multidimensional function pointer elements retain signatures and relocation / internal',()=>{
 const read=execute('signed char identity(signed char input){return input;}signed char (*callbacks[1][1])(signed char)={{&identity}};int result;int main(){result=callbacks[0][0](255);return 0;}','ts-internal');
 expect(read('result')).toEqual([255,255]);
});

test.each(['ts-internal','ts-static-frame'] as const)('effectful subscript is evaluated once / %s',abi=>{
 const read=execute('signed char rows[2][2]={{1,2},{3,255}};int calls;int result;int next(){if(calls){calls=2;}else{calls=1;}return 1;}int main(){result=rows[next()][1];return 0;}',abi);
 expect(read('result')).toEqual([255,255]);expect(read('calls')).toEqual([1,0]);
});

test('const multidimensional elements cannot be written',()=>{
 expect(()=>compile('const signed char rows[1][1]={{255}};int main(){rows[0][0]=1;return 0;}')).toThrow(/const/);
 expect(()=>compile('const signed char rows[1][1]={{255}};signed char (*pointer)[1];int main(){pointer=rows;return 0;}')).toThrow(/C1/);
 expect(()=>compile('signed char rows[1][1]={{255}};const signed char (*pointer)[1];int main(){pointer=rows;return 0;}')).not.toThrow();
});

test('array parameter spelling has the same row-pointer signature',()=>{
 expect(()=>compile('int read(signed char items[][2][3]);int read(signed char (*items)[2][3]){return items[0][1][2];}int main(){return 0;}')).not.toThrow();
 expect(()=>compile('int read(const signed char items[][2][3]);int read(const signed char (*items)[2][3]){return items[0][1][2];}int main(){return 0;}')).not.toThrow();
});

test('multidimensional callback initializer checks every element',()=>{
 expect(()=>compile('signed char a(signed char x){return x;}unsigned char b(unsigned char x){return x;}signed char (*callbacks[1][2])(signed char)={{&a,&b}};int main(){return 0;}')).toThrow(/C1/);
});

test.each(['ts-internal','ts-static-frame'] as const)('row and final-element address consumers preserve C1 types / %s',abi=>{
 const read=execute('signed char rows[2][2]={{1,2},{128,255}};signed char *element;signed char (*row)[2];int a;int b;int main(){row=&rows[1];element=&rows[1][1];a=*element;b=(*row)[0];return 0;}',abi);
 expect(read('a')).toEqual([255,255]);expect(read('b')).toEqual([128,255]);
});

test.each(['ts-internal','ts-static-frame'] as const)('static row, final-element, field and one-past address relocations / %s',abi=>{
 const read=execute('signed char rows[2][2][2]={{{1,2},{3,4}},{{128,255},{5,6}}};signed char (*plane)[2][2]=&rows[1];signed char (*row)[2]=&rows[1][0];signed char *leaf=&rows[1][0][1];signed char (*decayed)[2]=rows[1];signed char *end=&rows[1][0][2];struct R{char tag;signed char cells[2][2];};struct R record={65,{{1,2},{128,255}}};signed char *field=&record.cells[1][1];int a;int b;int c;int d;int e;int main(){a=(*plane)[0][0];b=(*row)[1];c=*leaf;d=decayed[0][0];e=*field;return 0;}',abi);
 expect(read('a')).toEqual([128,255]);expect(read('b')).toEqual([255,255]);expect(read('c')).toEqual([255,255]);expect(read('d')).toEqual([128,255]);expect(read('e')).toEqual([255,255]);
});

const storageTypes=['char','signed char','unsigned char','short','unsigned short','int','unsigned int'] as const;
test.each(storageTypes.flatMap(type=>(['ts-internal','ts-static-frame'] as const).map(abi=>({type,abi}))))('storage audit / $type / $abi',({type,abi})=>{
 const byte=type.includes('char'),value=byte?255:65535,expected=[255,type==='char'||type==='unsigned char'?0:255];
 const names=['global','fileStatic','automatic','blockStatic','param','field','union','pointer','nested','array','staticArray','fieldArray','qualified'];
 const source=`typedef ${type} T;T global=${value}U;static T hidden=${value}U;volatile T input=${value}U;const T fixed=${value}U;
T rows[1][1]={{${value}U}};T *pointer=&global;T **nested=&pointer;
struct R{char tag;T value;T rows[1][1];};struct R record={65,${value}U,{{${value}U}}};union U{T value;char raw[2];};union U both={${value}U};
${names.map(name=>`unsigned int result_${name};`).join('')}
T identity(T value){return value;}int main(){T local=${value}U;static T saved=${value}U;static T localRows[1][1]={{${value}U}};
result_global=global;result_fileStatic=hidden;result_automatic=local;result_blockStatic=saved;result_param=identity(input);
result_field=record.value;result_union=both.value;result_pointer=*pointer;result_nested=**nested;result_array=rows[0][0];
result_staticArray=localRows[0][0];result_fieldArray=record.rows[0][0];result_qualified=fixed;return 0;}`;
 const read=execute(source,abi);for(const name of names)expect({name,bytes:read(`result_${name}`)}).toEqual({name,bytes:expected});
});

test.each(storageTypes)('automatic arrays, row arguments, casts and packed copy / %s',type=>{
 const value=type.includes('char')?255:65535,expected=[255,type==='char'||type==='unsigned char'?0:255];
 const source=`typedef ${type} T;struct R{char tag;T value;};unsigned int result;unsigned int copied;unsigned int casted;
T take(T rows[][1]){return rows[0][0];}int main(){T rows[1][1]={{${value}U}};struct R a={65,${value}U};struct R b;b=a;
result=take(rows);copied=b.value;casted=(T)${value}U;return 0;}`;
 const read=execute(source,'ts-internal');for(const name of ['result','copied','casted'])expect(read(name)).toEqual(expected);
 expect(()=>execute(source,'ts-static-frame')).toThrow(/ts-static-frame/);
});

test.each(['ts-internal','ts-static-frame'] as const)('static locals bind relocated names and nested addresses / %s',abi=>{
 const read=execute('struct P{signed char *pointer;};int result;int viaField;int casted=(signed char)255;int main(){static signed char rows[2][2]={{1,2},{128,255}};static signed char *leaf=&rows[1][1];static signed char (*row)[2]=&rows[1];static struct P holder={&rows[1][0]};result=*leaf;viaField=*holder.pointer;return 0;}',abi);
 expect(read('result')).toEqual([255,255]);expect(read('viaField')).toEqual([128,255]);expect(read('casted')).toEqual([255,255]);
});

test.each([
 'int input;int invalid=input;int main(){return 0;}',
 'int main(){int input;static int invalid=input;return 0;}',
 'int main(){signed char input;static signed char *invalid=&input;return 0;}',
 'const signed char rows[2][2];signed char *invalid=&rows[1][1];int main(){return 0;}',
 'signed char rows[2][2];unsigned char *invalid=&rows[1][1];int main(){return 0;}',
 'signed char rows[2][2];signed char (*invalid)[3]=&rows[1];int main(){return 0;}',
 'signed char rows[2][2];int index;signed char *invalid=&rows[index][1];int main(){return 0;}',
])('storage audit rejects invalid static initializers: %s',source=>expect(()=>compile(source)).toThrow(/C1/));

test.each(['ts-internal','ts-static-frame'] as const)('string, pointer casts and whole-array storage / %s',abi=>{
 const read=execute('char *text="AB";struct S{char *text;};struct S record={"CD"};char *texts[1]={"EF"};signed char cells[2][2]={{1,2},{128,255}};signed char (*whole)[2][2]=&cells;unsigned char *bits=(unsigned char *)&cells[1][1];signed char *null=(signed char *)0;int a;int b;int c;int d;int e;int main(){static char *local="GH";signed char (*automatic)[2][2];automatic=&cells;a=text[1];b=record.text[1];c=texts[0][1];d=local[1];e=(*automatic)[1][0];return 0;}',abi);
 for(const [name,value] of [['a',66],['b',68],['c',70],['d',72]] as const)expect(read(name)).toEqual([value,0]);expect(read('e')).toEqual([128,255]);
});

test.each(storageTypes.flatMap(type=>(['ts-internal','ts-static-frame'] as const).map(abi=>({type,abi}))))('auto/register, zero-fill, store and static-for transport / $type / $abi',({type,abi})=>{
 const value=type.includes('char')?255:65535,expected=[255,type==='char'||type==='unsigned char'?0:255];
 const read=execute(`typedef ${type} T;T zero;unsigned int stored;unsigned int regResult;unsigned int loopResult;int flag=1;int main(){auto T local=${value}U;register T reg=local;zero=reg;stored=zero;regResult=reg;for(static T cursor=${value}U;flag;){loopResult=cursor;flag=0;}return 0;}`,abi);
 for(const name of ['stored','regResult','loopResult'])expect(read(name)).toEqual(expected);
});

test('local and parameter callback storage keeps C1 signatures / internal',()=>{
 const read=execute('signed char identity(signed char value){return value;}int invoke(signed char (*callback)(signed char)){return callback(255);}int a;int b;int main(){signed char (*automatic)(signed char)=&identity;static signed char (*saved)(signed char)=&identity;a=invoke(automatic);b=saved(255);return 0;}','ts-internal');
 expect(read('a')).toEqual([255,255]);expect(read('b')).toEqual([255,255]);
});

test.each([
 'const signed char value=255;signed char *pointer;int main(){pointer=&value;return 0;}',
 'const signed char values[1]={255};signed char *pointer;int main(){pointer=values;return 0;}',
 'const signed char values[1]={255};signed char *pointer;int main(){pointer=&values[0];return 0;}',
 'struct R{const signed char value;};struct R record={255};signed char *pointer;int main(){pointer=&record.value;return 0;}',
 'signed char *pointer;int main(){const signed char local=255;pointer=&local;return 0;}',
 'unsigned char *text="ABC";int main(){return 0;}',
 'int main(){signed char (*bad)(signed char);static unsigned char (*saved)(unsigned char)=bad;return 0;}',
])('storage qualifiers and callback diagnostics: %s',source=>expect(()=>compile(source)).toThrow(/C1/));

test.each(['ts-internal','ts-static-frame'] as const)('static pointer bit casts and sizeof preserve integer meaning / %s',abi=>{
 const read=execute('signed char cells[2][2];void *maximum=(void *)(unsigned short)65535U;void *negativeByte=(void *)(signed char)255;unsigned int size=sizeof cells;unsigned int rowSize=sizeof cells[0];unsigned int a;unsigned int b;int main(){a=(unsigned int)maximum;b=(unsigned int)negativeByte;return 0;}',abi);
 expect(read('a')).toEqual([255,255]);expect(read('b')).toEqual([255,255]);expect(read('size')).toEqual([4,0]);expect(read('rowSize')).toEqual([2,0]);
});

test.each(storageTypes.flatMap(type=>(['ts-internal','ts-static-frame'] as const).map(abi=>({type,abi}))))('register parameters retain canonical identity / $type / $abi',({type,abi})=>{
 const value=type.includes('char')?255:65535;
 const read=execute(`${type} identity(register ${type} value){return value;}unsigned int result;int main(){result=identity(${value}U);return 0;}`,abi);
 expect(read('result')).toEqual([255,type==='char'||type==='unsigned char'?0:255]);
});

test('register address and inherited const row diagnostics',()=>{
 expect(()=>compile('int main(){register signed char value;signed char *pointer;pointer=&value;return 0;}')).toThrow(/register/);
 expect(()=>compile('struct R{signed char cells[2][2];};const struct R record; signed char (*row)[2]=&record.cells[1];int main(){return 0;}')).toThrow(/C1/);
});

test.each(storageTypes)('callback storage audit / %s',type=>{
 const value=type.includes('char')?255:65535;
 const source=`typedef ${type} T;T identity(T value){return value;}T (*global)(T)=&identity;T (*array[1][1])(T)={{&identity}};
struct R{T (*callback)(T);};struct R record={&identity};union U{int marker;T (*callback)(T);};union U both={.callback=&identity};
int invoke(T (*callback)(T)){return callback(${value}U);}unsigned int a;unsigned int b;unsigned int c;unsigned int d;unsigned int e;unsigned int f;
int main(){T (*automatic)(T)=&identity;static T (*saved)(T)=&identity;a=global(${value}U);b=array[0][0](${value}U);c=record.callback(${value}U);d=both.callback(${value}U);e=invoke(automatic);f=saved(${value}U);return 0;}`;
 const read=execute(source,'ts-internal');for(const name of ['a','b','c','d','e','f'])expect(read(name)).toEqual([255,type==='char'||type==='unsigned char'?0:255]);
 expect(()=>execute(source,'ts-static-frame')).toThrow(/ts-static-frame/);
});

test.each(storageTypes)('compound literal storage audit / %s',type=>{
 const value=type.includes('char')?255:65535,expected=[255,type==='char'||type==='unsigned char'?0:255];
 const read=execute(`typedef ${type} T;T *global=(T[1]){${value}U};unsigned int a;unsigned int b;unsigned int c;int main(){T *local=(T[1]){${value}U};a=*global;b=*local;c=(T){${value}U};return 0;}`,'ts-internal');
 for(const name of ['a','b','c'])expect(read(name)).toEqual(expected);
});

test.each(storageTypes)('aggregate and callback return consumers / %s',type=>{
 const value=type.includes('char')?255:65535,expected=[255,type==='char'||type==='unsigned char'?0:255];
 const source=`typedef ${type} T;struct R{char tag;T value;};union U{T value;char bytes[2];};
struct R echo(struct R value){return value;}union U echoUnion(union U value){return value;}
T identity(T value){return value;}T (*factory())(T){return &identity;}
unsigned int a;unsigned int b;unsigned int c;int main(){struct R original={65,${value}U};struct R copy=echo(original);union U first={${value}U};union U second=echoUnion(first);T (*callback)(T)=factory();a=copy.value;b=second.value;c=callback(${value}U);return 0;}`;
 const read=execute(source,'ts-internal');for(const name of ['a','b','c'])expect(read(name)).toEqual(expected);
 expect(()=>execute(source,'ts-static-frame')).toThrow(/ts-static-frame/);
});

test.each(['ts-internal','ts-static-frame'] as const)('sizeof static initializers query automatic storage without capturing its value / %s',abi=>{
 const read=execute('unsigned short rows[2][3];unsigned int size=sizeof 65535U;unsigned int callSize=sizeof take();int calls;int a;int b;int c;int take(){calls=1;return 0;}int main(){unsigned short local;unsigned short (*pointer)[3];static int scalarSize=sizeof local;static int rowSize=sizeof rows[1];static int pointedSize=sizeof *pointer;a=scalarSize;b=rowSize;c=pointedSize;return 0;}',abi);
 expect(read('size')).toEqual([2,0]);expect(read('callSize')).toEqual([2,0]);expect(read('calls')).toEqual([0,0]);expect(read('a')).toEqual([2,0]);expect(read('b')).toEqual([6,0]);expect(read('c')).toEqual([6,0]);
});

test.each([
 'int variadic(int marker,...){return 0;}int main(){return 0;}',
 'int variadic(int marker,...);int main(){return variadic(0,255);}',
 'int variadic(int marker,...);int (*pointer)(int,...)=&variadic;int main(){return pointer(0,255);}',
])('variadic transport compiles for the internal ABI: %s',source=>expect(()=>compile(source)).not.toThrow());
