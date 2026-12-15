const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const core=require('@mz80/core'),{assemble}=require('@mz80/assembler'),api=require('../dist');
const {createSuite,allSelections}=require('./foreign-platform-cases.cjs');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'mz80-a4-platform-'));
const suite=createSuite({api,core,assemble,fixtureRoot:path.join(__dirname,'../src/scc/__tests__/fixtures/foreign')});
if(process.argv.includes('--write')&&(process.argv.includes('--smoke')||!process.argv.includes('--measure')))throw new Error('--write requires a complete --measure run');
const measurements=[];let passed=0;
try{
 for(const integerModel of ['legacy16','c89-16'])for(const abi of ['ts-internal','ts-static-frame'])for(const platform of ['cpm','raw'])for(const profile of ['lite','full'])for(const features of allSelections){
  if(process.argv.includes('--smoke')&&!(profile==='lite'&&features.length===3))continue;
  const name=[integerModel,abi,platform,profile,features.join('+')||'none'].join('-');
  const probe=suite.buildCase({directory:path.join(root,name),integerModel,abi,platform,profile,features});
  const result=suite.executeHost(probe,{measureStack:process.argv.includes('--measure')});
  measurements.push({...probe.measurements,...(result.executedStackBytes===undefined?{}:{executedStackBytes:result.executedStackBytes})});passed++;
  console.log('[foreign-platform] passed '+name);
 }
 if(process.argv.includes('--write'))fs.writeFileSync(path.join(__dirname,'../docs/scc-external-host-measurements.json'),JSON.stringify({profile:api.FOREIGN_ABI_PROFILE,method:'Configured startup; TEXT/DATA/BSS from link map. Executed stack from main entry to termination, including callees and runtime; sample-specific, not a static upper bound.',rows:measurements},null,2)+'\n');
 console.log('[foreign-platform-measurements] '+JSON.stringify(measurements));
 console.log(`[foreign-platform] ${passed} cases passed: configured startup, poisoned BSS, DATA/pointers, typed bridges, callback policy, numeric and register destruction`);
}finally{if(process.env.MZ80_FOREIGN_KEEP_TEMPS==='1')console.log('[foreign-platform] retained '+root);else fs.rmSync(root,{recursive:true,force:true});}
