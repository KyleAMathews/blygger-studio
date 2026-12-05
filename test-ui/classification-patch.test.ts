import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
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
/** Run the real entry, stopping at a pre-host validation boundary. Dependencies
 * stay linked except the mutable oracle package, which belongs to this fixture.
 */
function formattingEntryFixture() {
  const f = fixture();
  const files = execFileSync('git', ['ls-files', '-z', 'scripts'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  files.push('package.json', 'test-ui/editor-oracles/browser-engine-oracle.ts');
  for (const file of files) {
    const target = join(f.work, file); mkdirSync(dirname(target), { recursive: true }); copyFileSync(join(root, file), target);
  }
  for (const entry of readdirSync(join(root, 'node_modules'), { withFileTypes: true })) {
    if (entry.name === '@tanstack') {
      for (const child of readdirSync(join(root, 'node_modules', entry.name))) if (child !== 'oracles')
        symlinkSync(join(root, 'node_modules', entry.name, child), join(f.work, 'node_modules', entry.name, child), 'dir');
    } else symlinkSync(join(root, 'node_modules', entry.name), join(f.work, 'node_modules', entry.name), entry.isDirectory() ? 'dir' : 'file');
  }
  const snapshot = () => readdirSync(f.target).sort().map(name => [name, createHash('sha256').update(readFileSync(join(f.target, name))).digest('hex')]);
  const run = (args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', join(f.work, 'scripts/formatting-oracles.ts'), ...args], {
    cwd: f.work, encoding: 'utf8', timeout: 15000,
    env: { ...process.env, FORMATTING_BASELINE_SCOPE: undefined, FORMATTING_ORACLE_ENGINE: 'chromium', FORMATTING_ORACLE_BROWSER_ISOLATION: 'shared' },
  });
  return { ...f, snapshot, run };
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
  it('preserves planned dependency bytes before baseline partition validation', () => {
    const f = formattingEntryFixture();
    try {
      const plan = join(f.work, 'plan.json'); writeFileSync(plan, JSON.stringify({ parts: [] }));
      const before = f.snapshot();
      const child = f.run(['--baseline-only', '--baseline-plan', plan, '--baseline-part', 'missing']);
      expect(child.error).toBeUndefined();
      expect(child.status).toBe(1);
      expect(child.stderr).toContain('Unknown baseline partition');
      expect(f.snapshot()).toEqual(before);
    } finally { rmSync(f.work, { recursive: true, force: true }); }
  }, 20000);
  it('still bootstraps mutation mode before browser validation', () => {
    const f = formattingEntryFixture();
    try {
      const before = f.snapshot();
      const child = f.run(['--browser', 'invalid-engine']);
      expect(child.error).toBeUndefined();
      expect(child.status).toBe(1);
      expect(child.stderr).toContain('Browser oracle needs chromium, firefox, or webkit');
      expect(f.snapshot()).not.toEqual(before);
      expect(f.snapshot().map(([name]) => name)).toContain('allowed-evidence.mjs');
    } finally { rmSync(f.work, { recursive: true, force: true }); }
  }, 20000);
});
