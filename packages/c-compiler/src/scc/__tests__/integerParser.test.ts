import {parseProgram} from '../tsFrontendParser';
import {analyzeProgram} from '../tsFrontendSemantic';
const parse=(source:string)=>parseProgram(source,undefined,{integerModel:'c89-16'});
test('canonical integer metadata survives declarations and typedef qualifiers',()=>{
 const program=parse('typedef unsigned short Count; unsigned int word; signed char byte; const Count saved; char plain; int main(){return 0;}');
 expect(program.integerModel).toBe('c89-16');
 expect(program.globals.map(g=>g.type)).toMatchObject([
  {kind:'scalar',name:'int',integerType:'unsigned int'},
  {kind:'scalar',name:'char',integerType:'signed char'},
  {kind:'scalar',name:'int',integerType:'unsigned short',qualifiers:{isConst:true}},
  {kind:'scalar',name:'char',integerType:'char'},
 ]);
});
test('pointer layers, arrays and row pointers retain the integer leaf type',()=>{
 const program=parse('unsigned short **ptr; signed char bytes[3]; unsigned int matrix[2][3]; signed char (*rows)[3]; int main(){return 0;}');
 expect(program.globals[0].type).toMatchObject({kind:'pointer',pointee:{kind:'pointer',pointeeIntegerType:'unsigned short'}});
 expect(program.globals[1].type).toMatchObject({kind:'array',elementIntegerType:'signed char'});
 expect(program.globals[2].type).toMatchObject({kind:'array',elementIntegerType:'unsigned int',dimensions:[3]});
 expect(program.globals[3].type).toMatchObject({kind:'pointer',pointee:{kind:'arrayPointer',elementIntegerType:'signed char'}});
});
test('parameters, returns, locals, fields and function pointers retain types',()=>{
 const program=parse('struct R{unsigned int key;signed char tag;}; unsigned short value(unsigned int count,signed char *text){unsigned char local;return 0;} int (*compare)(unsigned short *,signed char *); int main(){return 0;}');
 expect(program.aggregates[0].fields.map(f=>f.type)).toMatchObject([{integerType:'unsigned int'},{integerType:'signed char'}]);
 expect(program.functions[0].returnType).toMatchObject({integerType:'unsigned short'});
 expect(program.functions[0].params.map(p=>p.type)).toMatchObject([{integerType:'unsigned int'},{pointeeIntegerType:'signed char'}]);
 expect(program.globals[0].type).toMatchObject({kind:'functionPointer',params:[{pointeeIntegerType:'unsigned short'},{pointeeIntegerType:'signed char'}]});
});
test.each([['65535U',65535,'unsigned int'],['0x8000',32768,'unsigned int'],['0177777',65535,'unsigned int'],['32767',32767,'int']] as const)('typed literal %s',(text,value,integerType)=>{
 expect(parse(`unsigned int value=${text};int main(){return 0;}`).globals[0].initializer).toMatchObject({kind:'expr',expr:{kind:'const',value,integerType}});
});
test.each(['32768','65536U','08','1L'])('invalid literal %s is diagnosed',text=>expect(()=>parse(`int value=${text};int main(){return 0;}`)).toThrow());
test('typed AST enters canonical C1 semantic analysis',()=>{
 const source='unsigned int value;int main(){return 0;}';
 expect(analyzeProgram(parse(source),source).integerModel).toBe('c89-16');
});
test('integer-only prototypes retain signedness, including abstract pointers',()=>{
 const program=parse('unsigned short api(unsigned int, signed char *); int main(){return 0;}');
 expect(program.functionDeclarations).toMatchObject([{name:'api',returnType:{integerType:'unsigned short'},params:[{type:{integerType:'unsigned int'}},{type:{pointeeIntegerType:'signed char'}}]}]);
});
test('pointer arrays and callback typedefs preserve nested integer metadata',()=>{
 const program=parse('typedef unsigned short (*Callback)(signed char *,unsigned int); unsigned int *slots[2]; Callback callback; int main(){return 0;}');
 expect(program.globals[0].type).toMatchObject({kind:'array',elementValueType:{kind:'pointer',pointeeIntegerType:'unsigned int'}});
 expect(program.globals[1].type).toMatchObject({kind:'functionPointer',returnType:{integerType:'unsigned short'},params:[{pointeeIntegerType:'signed char'},{integerType:'unsigned int'}]});
});
test('local casts and arithmetic operands carry their original integer types',()=>{
 const program=parse('int main(){unsigned short count=65535U;return (signed char)count+1U;}');
 const nodes:Record<string,unknown>[]=[];
 const visit=(value:unknown):void=>{if(!value||typeof value!=='object')return;nodes.push(value as Record<string,unknown>);Object.values(value).forEach(visit);};
 visit(program.functions[0].body);
 expect(nodes).toContainEqual(expect.objectContaining({kind:'scalar',integerType:'unsigned short'}));
 expect(nodes).toContainEqual(expect.objectContaining({kind:'scalar',integerType:'signed char'}));
 expect(nodes).toContainEqual(expect.objectContaining({kind:'const',value:65535,integerType:'unsigned int'}));
 expect(nodes).toContainEqual(expect.objectContaining({kind:'const',value:1,integerType:'unsigned int'}));
});
test('unknown models are rejected',()=>expect(()=>parseProgram('int main(){return 0;}',undefined,{integerModel:'typo' as 'c89-16'})).toThrow(/Unknown integer model/));
test('legacy AST and aliases remain unchanged',()=>{
 const source='unsigned int value;int main(){return 0;}';
 const program=parseProgram(source);
 expect(program.integerModel).toBeUndefined();expect(program.globals[0].type).toEqual({kind:'scalar',name:'int'});
 expect(()=>analyzeProgram(program,source)).not.toThrow();
});
