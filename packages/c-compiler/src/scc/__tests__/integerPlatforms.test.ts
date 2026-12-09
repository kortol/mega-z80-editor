import fs from 'node:fs';
import path from 'node:path';
import {executeNumeric} from './support/numericExecution';
import {NumericFeature} from '../runtimeFeatures';

const source=fs.readFileSync(path.join(__dirname,'../../../docs/examples/integer-platform-probe.c'),'utf8');
// legacy16 retains its external comparison-helper ABI. C1 supplies its own
// private helpers and must not need this harness library, even without numeric.
const legacyHelpers=fs.readFileSync(path.join(__dirname,'../runtime/lib/search-cpu.scc.asm'),'utf8').replace(/mz80_search_cpu_/g,'.');
const selections:NumericFeature[][]=[[],['fixed'],['bcd'],['float'],['fixed','bcd'],['fixed','float'],['bcd','float'],['fixed','bcd','float']];
const cases=selections.flatMap(features=>(['legacy16','c89-16'] as const).flatMap(integerModel=>(['ts-internal','ts-static-frame'] as const).flatMap(abi=>(['lite','full'] as const).flatMap(profile=>(['cpm','raw'] as const).map(platform=>({features,integerModel,abi,profile,platform}))))));
const measurements:Array<{model:string;abi:string;profile:string;features:string;bytes:number}>=[];

test.each(cases)('integer platform matrix %o',({features,integerModel,abi,profile,platform})=>{
 const result=executeNumeric(source,abi,{platform,profile,features},false,integerModel==='legacy16'?legacyHelpers:undefined,integerModel);
 expect(result.output).toBe('C1OK\n');expect(result.integer('completed')).toBe(1);expect(result.integer('calls')).toBe(1);
 const words=integerModel==='c89-16'?[32767,1,0,65535,65535,4,32767,3]:[0,32768,0,65535,255,4,16383,3];
 expect(result.bytes('results',16)).toEqual(words.flatMap(value=>[value&255,value>>>8]));
 expect(result.map.includes('MZ80_Q16_V1_FROM_INT')).toBe(features.includes('fixed'));
 expect(result.map.includes('MZ80_BCD_V1_FROM_INT')).toBe(features.includes('bcd'));
 expect(result.map.includes('MZ80_F32_V1_FROM_UINT')).toBe(features.includes('float'));
 expect(result.map.includes('MZ80_HEAP_INIT')).toBe(profile==='full');
 if(!features.length)expect(result.map).not.toMatch(/MZ80_F32|MZ80_Q16|MZ80_BCD/);
 if(integerModel==='c89-16')expect(result.map).not.toMatch(/__SCC_DOT_(?:EQ|NE|LT|LE|GT|GE|ASL|ASR)\s*=/);
 if(platform==='cpm')measurements.push({model:integerModel,abi,profile,features:features.join('+')||'none',bytes:result.imageBytes});
});

const sourceCases=([[],['fixed','bcd','float']] as NumericFeature[][]).flatMap(features=>(['legacy16','c89-16'] as const).flatMap(integerModel=>(['ts-internal','ts-static-frame'] as const).flatMap(abi=>(['cpm','raw'] as const).map(platform=>({features,integerModel,abi,platform})))));
test.each(sourceCases)('independent source runtime %o',({features,integerModel,abi,platform})=>{
 const result=executeNumeric(source,abi,{platform,profile:'full',features},true,integerModel==='legacy16'?legacyHelpers:undefined,integerModel);
 expect(result.output).toBe('C1OK\n');expect(result.integer('completed')).toBe(1);
});

afterAll(()=>console.log('[integer-platform-measurements] '+JSON.stringify(measurements)));
