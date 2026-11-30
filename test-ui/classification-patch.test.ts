import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { applyOracleClassifications } from '../scripts/apply-oracle-classifications.ts';
const root=resolve('.'),names=['capture-setup.mjs','check.mjs','classify.mjs','report.mjs'];
function fixture(){
  const work=mkdtempSync(join(tmpdir(),'classification-patch-')),target=join(work,'node_modules/@tanstack/oracles/oracle-gaps');mkdirSync(target,{recursive:true});mkdirSync(join(work,'scripts/oracle-gaps'),{recursive:true});
  for(const name of names)copyFileSync(join(root,'node_modules/@tanstack/oracles/oracle-gaps',name),join(target,name));
  for(const file of ['oracle-classifications.patch','oracle-classification-inputs.json','oracle-mutant-types.mjs','oracle-gaps/allowed-observations.mjs','oracle-gaps/allowed-evidence.mjs','oracle-gaps/mutant-type-worker.mjs'])copyFileSync(join(root,'scripts',file),join(work,'scripts',file));
  const patch=readFileSync(join(work,'scripts/oracle-classifications.patch'),'utf8');
  const git=(args:string[],input=patch)=>spawnSync('git',['apply','--directory=node_modules/@tanstack/oracles',...args],{cwd:work,input,encoding:'utf8'});
  if(git(['--reverse','--check']).status===0)expect(git(['--reverse']).status).toBe(0);
  else expect(git(['--check']).status).toBe(0);
  const dispatch=readFileSync(join(root,'scripts/worker-oracle-dispatch.patch'),'utf8');
  if(git(['--reverse','--check'],dispatch).status===0)expect(git(['--reverse'],dispatch).status).toBe(0);
  return {work,target,git,dispatch};
}
describe('pinned classification extension',()=>{
  it('applies from a clean install and is byte-idempotent',()=>{
    const f=fixture();try{
      applyOracleClassifications(f.work);const once=names.map(name=>readFileSync(join(f.target,name),'utf8'));
      applyOracleClassifications(f.work);expect(names.map(name=>readFileSync(join(f.target,name),'utf8'))).toEqual(once);
      const digest=createHash('sha256').update(readFileSync(join(f.target,'capture-setup.mjs'))).digest('hex');
      expect(readFileSync(join(root,'scripts/oracles-cloudflare.ts'),'utf8')).toContain("const captureDigest = '"+digest+"'");
      expect(readFileSync(join(f.target,'mutant-type-worker.mjs'),'utf8')).toContain('new Worker');
    }finally{rmSync(f.work,{recursive:true,force:true});}
  });
  for(const dispatchFirst of [false,true])it('composes with the CI dispatch patch, dispatch first='+dispatchFirst,()=>{
    const f=fixture();try{
      if(dispatchFirst)expect(f.git([],f.dispatch).status).toBe(0);
      applyOracleClassifications(f.work);
      if(!dispatchFirst)expect(f.git([],f.dispatch).status).toBe(0);
      applyOracleClassifications(f.work);
      const text=readFileSync(join(f.target,'check.mjs'),'utf8');expect(text).toContain('Start the costly files first');expect(text).toContain('createAsyncMutationTypeValidator');
    }finally{rmSync(f.work,{recursive:true,force:true});}
  });
  it('refuses unrecognized framework bytes',()=>{
    const f=fixture();try{
      const file=join(f.target,'classify.mjs');writeFileSync(file,readFileSync(file,'utf8')+'\n// unexpected dependency change\n');
      expect(()=>applyOracleClassifications(f.work)).toThrow('Unrecognized pinned oracle runner input');
    }finally{rmSync(f.work,{recursive:true,force:true});}
  });
});
