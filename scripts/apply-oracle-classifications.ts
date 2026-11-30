/** Reproducible extension of the pinned mutation runner, applied before a run.
 * Keep allowed variations and compiler-invalid programs separate from kills.
 * Refuse a changed upstream patch target instead of silently losing capture.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
export function applyOracleClassifications(root = resolve(import.meta.dirname, '..')) {
  const patch = readFileSync(join(root,'scripts/oracle-classifications.patch'),'utf8');
  const inputs = JSON.parse(readFileSync(join(root,'scripts/oracle-classification-inputs.json'),'utf8')) as {files:Record<string,Record<string,string>>};
  for(const [name,states] of Object.entries(inputs.files)){
    const hash=createHash('sha256').update(readFileSync(join(root,'node_modules/@tanstack/oracles/oracle-gaps',name))).digest('hex');
    if(!Object.values(states).includes(hash))throw new Error('Unrecognized pinned oracle runner input: '+name);
  }
  const base = ['apply','--directory=node_modules/@tanstack/oracles'];
  const check = (extra:string[]) => spawnSync('git',[...base,...extra],{cwd:root,input:patch,encoding:'utf8'});
  if (check(['--reverse','--check']).status !== 0) {
    const clean=check(['--check']);
    if(clean.status!==0)throw new Error('Pinned oracle classification patch does not apply: '+clean.stderr);
    const applied=check([]);
    if(applied.status!==0)throw new Error('Cannot apply oracle classification patch: '+applied.stderr);
  }
  for(const [source,target] of [['scripts/oracle-gaps/mutant-type-worker.mjs','mutant-type-worker.mjs'],['scripts/oracle-gaps/allowed-evidence.mjs','allowed-evidence.mjs'],['scripts/oracle-gaps/allowed-observations.mjs','allowed-observations.mjs'],['scripts/oracle-mutant-types.mjs','mutant-types.mjs']]){
    const file=join(root,'node_modules/@tanstack/oracles/oracle-gaps',target),data=readFileSync(join(root,source),'utf8');
    let current:string|undefined;
    try{current=readFileSync(file,'utf8');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    if(current===data)continue;
    const temp=file+'.'+process.pid+'.tmp';writeFileSync(temp,data);renameSync(temp,file);
  }
}
