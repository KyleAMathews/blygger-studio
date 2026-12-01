/** Keep every historical reader control live, beside the complete membership
 * operation campaign. Fixture discovery is exhaustive: new JSON files and new
 * controls join automatically. An authored control must be a real law kill;
 * compiler rejection, an allowed choice, or an unowned control is insufficient.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { applyOracleClassifications } from './apply-oracle-classifications.ts';

applyOracleClassifications();
const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
assert.ok(args.length === 0 || args.length === 2 && args[0] === '--out' && args[1], 'Use only --out <directory>');
const output = args.length ? resolve(root, args[1]) : mkdtempSync(join(tmpdir(), 'blygger-reader-controls-'));
assert.ok(!existsSync(output) || readdirSync(output).length === 0, 'Reader evidence directory must be empty');
mkdirSync(output, { recursive: true });
const { loadAuthored } = await import(pathToFileURL(resolve(root, 'node_modules/@tanstack/oracles/oracle-gaps/authored.mjs')).href) as {
  loadAuthored(directory: string): { id: string; source: string }[];
};
const controls = ['test/fixtures/reader-work-mutants', 'test/fixtures/reader-activity-mutants'].flatMap(directory => loadAuthored(resolve(root, directory)));
assert.ok(controls.length, 'Reader controls are missing');
assert.equal(new Set(controls.map(control => control.id)).size, controls.length, 'Duplicate reader control IDs');
const directory = join(output, 'controls'); mkdirSync(directory);
writeFileSync(join(directory, 'controls.json'), JSON.stringify(controls));
const files = [
  'test/reader-work.oracle.test.ts', 'test/reader-history-shape.oracle.test.ts',
  'test/reading-owner-work.oracle.test.ts',
  'test/reader-activity-work.oracle.test.ts', 'test/reader-delta-boundaries.oracle.test.ts',
  'test/reader-cache-validity.oracle.test.ts', 'test/reader-private-generation.oracle.test.ts',
  'test/affected-operation-cursors.oracle.test.ts', 'test/hopper-dependencies.oracle.test.ts',
  'test/private-scope.oracle.test.ts',
];
let active: ReturnType<typeof spawn> | undefined;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => active?.kill(signal));
async function run(args: string[]) {
  await new Promise<void>((accept, reject) => {
    const child = active = spawn(process.execPath, ['--import', 'tsx', ...args], { cwd: root, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code, signal) => { active = undefined; if (code === 0 && signal === null) accept(); else reject(new Error(`Reader campaign exited ${code ?? signal}`)); });
  });
}
console.log(`Reader campaign: complete membership operation and all ${controls.length} authored controls; evidence ${output}`);
await run(['scripts/check-hopper-mutations.ts', '--contexts', '2', '--out', join(output, 'membership')]);
const authoredOutput = join(output, 'authored');
await run(['scripts/run-oracle-gaps.ts', '--runtime', 'worker', '--contexts', '2', '--files', files.join(','),
  '--source', [...new Set(controls.map(control => control.source))].join(','), '--mutants', directory,
  '--only', controls.map(control => 'authored:' + control.id).join(','), '--out', authoredOutput]);
const report = JSON.parse(readFileSync(join(authoredOutput, 'results.json'), 'utf8')) as { results: { id: string; outcome: string }[] };
for (const control of controls) assert.equal(report.results.find(result => result.id === 'authored:' + control.id)?.outcome, 'killed', `Reader control did not receive a law kill: ${control.id}`);
console.log(`Reader campaign complete: ${controls.length} authored law kills, with the complete operation result recorded separately.`);
