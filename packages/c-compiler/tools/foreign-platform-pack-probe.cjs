/* This consumer is copied outside the checkout and resolves installed packages. */
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const api=require('@mz80/c-compiler'),core=require('@mz80/core'),{assemble}=require('@mz80/assembler');
const {createSuite}=require('./foreign-platform-cases.cjs');
const selected=(process.argv[2]||'fixed,bcd,float').split(',').filter(x=>x!=='none');
assert.deepEqual(api.availableNumericFeatures(),selected);
const suite=createSuite({api,core,assemble,fixtureRoot:path.join(__dirname,'foreign-fixtures')});
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-foreign-installed-'));let count=0;
try {
 for(const integerModel of ['legacy16','c89-16'])for(const abi of ['ts-internal','ts-static-frame'])for(const platform of ['cpm','raw'])for(const features of selected.length?[[],selected]:[[]]){
  const probe=suite.buildCase({directory:path.join(directory,String(count++)),integerModel,abi,platform,features});suite.executeHost(probe);
 }
 console.log(`[foreign-installed] ${count} CP/M/raw cases passed; numeric=${selected.join(',')||'none'}`);
} finally {fs.rmSync(directory,{recursive:true,force:true});}
