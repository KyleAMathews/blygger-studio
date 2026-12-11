import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prepareFormattingBaselineRunner } from '../scripts/formatting-baseline-runner.ts';

const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const helpers = ['mutant-type-worker.mjs', 'allowed-evidence.mjs', 'allowed-observations.mjs', 'mutant-types.mjs'];
async function put(root: string, path: string, text: string) { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), text); }
async function snapshot(root: string, prefix = ''): Promise<[string, string][]> {
  const result: [string, string][] = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) result.push(...await snapshot(root, path));
    else result.push([path, hash(await readFile(join(root, path)))]);
  }
  return result.sort(([a], [b]) => a.localeCompare(b));
}
async function fixture(state: 'pristine' | 'classified' | 'dispatch' | 'both') {
  const root = await mkdtemp(join(tmpdir(), 'formatting-runner-'));
  const installed = join(root, 'node_modules/@tanstack/oracles');
  const args = "export const baseline = false;\n// a1\n// a2\n";
  const check = ["export const classification = 'base';", '// c1', '// c2', '// gap1', '// gap2', '// gap3', '// gap4', '// gap5', '// gap6', "export const dispatch = 'base';", '// d1', '// d2', ''].join('\n');
  const patch = "--- a/oracle-gaps/args.mjs\n+++ b/oracle-gaps/args.mjs\n@@ -1,3 +1,3 @@\n-export const baseline = false;\n+export const baseline = true;\n // a1\n // a2\n";
  const classifications = "--- a/oracle-gaps/check.mjs\n+++ b/oracle-gaps/check.mjs\n@@ -1,3 +1,3 @@\n-export const classification = 'base';\n+export const classification = 'classified';\n // c1\n // c2\n";
  const dispatcher = "--- a/oracle-gaps/check.mjs\n+++ b/oracle-gaps/check.mjs\n@@ -10,3 +10,3 @@\n-export const dispatch = 'base';\n+export const dispatch = 'dispatch';\n // d1\n // d2\n";
  await put(installed, 'oracle-gaps/args.mjs', args);
  await put(installed, 'oracle-gaps/check.mjs', check);
  const pristine = await snapshot(installed);
  const spec = { schema: 'blygger-formatting-baseline-runner-v1', pin: '0.0.1', resolved: 'pinned-package', integrity: 'pinned-integrity', patchSha256: hash(patch), files: [{ path: 'oracle-gaps/args.mjs', beforeSha256: hash(args), afterSha256: hash(args.replace('false', 'true')) }], packageFiles: pristine.map(([path, sha256]) => ({ path, sha256 })) };
  await put(root, 'package.json', JSON.stringify({ devDependencies: { '@tanstack/oracles': spec.pin } }));
  await put(root, 'package-lock.json', JSON.stringify({ packages: { 'node_modules/@tanstack/oracles': { version: spec.pin, resolved: spec.resolved, integrity: spec.integrity } } }));
  await put(root, 'scripts/formatting-baseline-runner-manifest.json', JSON.stringify(spec));
  await put(root, 'scripts/formatting-baseline-runner.patch', patch);
  await put(root, 'scripts/oracle-classifications.patch', classifications);
  await put(root, 'scripts/worker-oracle-dispatch.patch', dispatcher);
  for (const target of helpers) {
    const source = target === 'mutant-types.mjs' ? 'scripts/oracle-mutant-types.mjs' : 'scripts/oracle-gaps/' + target;
    await put(root, source, `export const helper = '${target}';\n`);
    if (state === 'classified' || state === 'both') await put(installed, 'oracle-gaps/' + target, await readFile(join(root, source), 'utf8'));
  }
  await put(installed, 'oracle-gaps/check.mjs', check.replace("classification = 'base'", state === 'classified' || state === 'both' ? "classification = 'classified'" : "classification = 'base'").replace("dispatch = 'base'", state === 'dispatch' || state === 'both' ? "dispatch = 'dispatch'" : "dispatch = 'base'"));
  return { root, installed, pristine };
}

describe('isolated formatting baseline derivation', () => {
  it.each(['pristine', 'classified', 'dispatch', 'both'] as const)('derives the same exact baseline from recognized %s content', async state => {
    const f = await fixture(state);
    try {
      const before = await snapshot(f.installed);
      const target = await prepareFormattingBaselineRunner(f.root);
      expect(await readFile(join(target, 'oracle-gaps/args.mjs'), 'utf8')).toContain('baseline = true');
      expect(await readFile(join(target, 'oracle-gaps/check.mjs'), 'utf8')).toContain("classification = 'base'");
      expect(await readFile(join(target, 'oracle-gaps/check.mjs'), 'utf8')).toContain("dispatch = 'base'");
      expect((await snapshot(target)).map(([path]) => path)).toEqual(f.pristine.map(([path]) => path));
      expect(await snapshot(f.installed)).toEqual(before);
      expect(await prepareFormattingBaselineRunner(f.root)).toBe(target);
      expect(await snapshot(f.installed)).toEqual(before);
    } finally { await rm(f.root, { recursive: true, force: true }); }
  });
  it.each(['extra', 'helper', 'source', 'partial', 'pin', 'patch'] as const)('rejects %s tampering without changing the installed package', async fault => {
    const f = await fixture('classified');
    try {
      if (fault === 'extra') await put(f.installed, 'oracle-gaps/unrecognized.mjs', 'not recognized');
      if (fault === 'helper') await put(f.installed, 'oracle-gaps/allowed-evidence.mjs', 'changed helper');
      if (fault === 'source') await put(f.installed, 'oracle-gaps/args.mjs', 'changed unrelated source');
      if (fault === 'partial') await rm(join(f.installed, 'oracle-gaps/allowed-evidence.mjs'));
      if (fault === 'pin') await put(f.root, 'package.json', '{}');
      if (fault === 'patch') await put(f.root, 'scripts/formatting-baseline-runner.patch', 'changed baseline patch');
      const before = await snapshot(f.installed);
      await expect(prepareFormattingBaselineRunner(f.root)).rejects.toThrow();
      expect(await snapshot(f.installed)).toEqual(before);
    } finally { await rm(f.root, { recursive: true, force: true }); }
  });
  it('rejects corruption of an existing derived cache', async () => {
    const f = await fixture('both');
    try {
      const target = await prepareFormattingBaselineRunner(f.root);
      await put(target, 'oracle-gaps/check.mjs', 'corrupt cached runner');
      await expect(prepareFormattingBaselineRunner(f.root)).rejects.toThrow('Existing derived');
    } finally { await rm(f.root, { recursive: true, force: true }); }
  });
});
