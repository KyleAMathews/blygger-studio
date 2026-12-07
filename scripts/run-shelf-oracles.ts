/** Run the complete reviewed shelf mutation roster on demand. */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.argv.length > 2) throw new Error('The shelf gate takes no arguments; it runs its complete control roster.');
const directory = 'test/fixtures/shelf-mutants';
const loader = pathToFileURL(resolve('node_modules/@tanstack/oracles/oracle-gaps/authored.mjs'));
const { loadAuthored } = await import(loader.href) as { loadAuthored(directory: string): Array<{ id: string; source: string }> };
const controls = loadAuthored(resolve(directory));
const required = [
  'shelf-reclassifies-success-receipt', 'shelf-success-exposes-hidden-anchors',
  'shelf-confuses-reference-origins', 'shelf-refuses-first-save',
  'shelf-refuses-present-zero-row', 'shelf-unresolved-entry-takes-hidden-slot', 'one-json-bind',
  'shelf-admits-withdrawn-reference', 'shelf-drops-retained-tombstone',
  "review-reclassify-when-hidden-anchors",
  "shelf-dedupes-imports-by-subscription",
  "review-public-tainted-copy-top-level-leak",
  "review-stored-unresolved-read",
  "review-retains-dormant-on-replacement",
  "review-stale-purges-dormant",
  "review-temporal-entry-extras",
  "review-public-taint-mark-leak",
  "review-manage-only-draft-text",
  "shelf-accepts-orphan-imports",
  'shelf-nonatomic-preflight',
  'shelf-private-excerpt-prefix',
  'shelf-private-excerpt-suffix',
  'shelf-private-excerpt-middle',
  'shelf-private-excerpt-encoded',
  'shelf-stale-validator',
  'shelf-validator-ignores-access',
  'shelf-validator-conflates-private',
  'shelf-private-text-equality',
];
for (const id of required) if (!controls.some(control => control.id === id)) throw new Error(`Missing required shelf control: ${id}`);
const output = realpathSync(mkdtempSync(join(tmpdir(), 'blygger-shelf-gaps-')));
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `report_path=${output}\n`);
const child = spawn(process.execPath, ['--import', 'tsx', resolve('scripts/run-oracle-gaps.ts'),
  '--runtime', 'worker', '--files', 'test/shelf.oracle.test.ts',
  '--source', [...new Set(controls.map(control => control.source))].join(','),
  '--mutants', directory, '--only', controls.map(control => `authored:${control.id}`).join(','),
  '--contexts', '2', '--out', output], { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill(signal));
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', (code, signal) => {
  if (code !== 0 || signal) { process.exitCode = code ?? 1; return; }
  try {
    const report = JSON.parse(readFileSync(join(output, 'results.json'), 'utf8')) as {
      results: Array<{ id: string; outcome: string }>;
    };
    const expected = controls.map(control => `authored:${control.id}`);
    if (report.results.length !== expected.length || expected.some(id => {
      const matches = report.results.filter(result => result.id === id);
      return matches.length !== 1 || matches[0].outcome !== 'killed';
    })) throw new Error('Every shelf control must appear exactly once with outcome killed.');
    console.log(`shelf-oracles: verified ${expected.length} killed controls`);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
});
