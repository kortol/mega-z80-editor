import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import * as api from '../../index';
import * as core from '@mz80/core';
import {assemble} from '@mz80/assembler';
const {createSuite,allSelections}=require('../../../tools/foreign-platform-cases.cjs');
const fixtures=path.join(__dirname,'fixtures/foreign');
const suite=createSuite({api,core,assemble,fixtureRoot:fixtures});
const cases=(['legacy16','c89-16'] as const).flatMap(integerModel=>(['ts-internal','ts-static-frame'] as const).flatMap(abi=>(['cpm','raw'] as const).flatMap(platform=>(['lite','full'] as const).flatMap(profile=>allSelections.map((features:string[])=>({integerModel,abi,platform,profile,features}))))));
test.each(cases)('foreign platform matrix %o',options=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-platform-test-'));try{
  const probe=suite.buildCase({directory,...options});suite.executeHost(probe);
  expect(probe.report.bss.start+probe.report.bss.size).toBeLessThan(0xCF00);
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
test('scalar-only reference source and ASM are locked',()=>{
 const directory=path.join(fixtures,'z80scc096-scalars');
 const identity=JSON.parse(fs.readFileSync(path.join(directory,'identity.json'),'utf8'));
 const hash=(file:string)=>createHash('sha256').update(fs.readFileSync(path.join(directory,file))).digest('hex');
 expect(hash('probe.c')).toBe(identity.sourceSha256);expect(hash('probe.scc.asm')).toBe(identity.sccAsmSha256);
 expect(createHash('sha256').update(JSON.stringify(api.getForeignReferenceLock())).digest('hex')).toBe(identity.referenceLockSha256);
});
