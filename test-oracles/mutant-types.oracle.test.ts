/**
 * A mutation receives compiler evidence only from a clean configured project
 * and an exact single-source overlay. This owns createMutationTypeValidator at
 * its returned classification; it never treats a compiler refusal as a kill.
 *
 * createMutationTypeValidator(project).validate(dropRequired) // → compile-invalid
 * createMutationTypeValidator(project).validate(dropOptional) // → valid
 * createMutationTypeValidator(missingConfig).validate(edit) // → unresolved
 *
 * Removing an object property can preserve JavaScript execution while breaking
 * the declared interface. Instrumentation wrappers must not stand in for that
 * uninstrumented project. For every generated small project, required fields
 * and incompatible assigned values reject; optional fields and compatible
 * values compile; dirty baselines, unsupported edits and stale premises remain
 * unresolved. Authority: the user-approved compiler-validity contract and the
 * pinned oracles-design §8 rule that validity follows TypeScript's types.
 *
 * A plain field table predicts assignability without compiler helpers. The
 * grammar varies field count, removed position, trailing commas, shorthand and
 * cross-file interfaces. Inferred and declared return types distinguish legal
 * undefined returns from incompatible ones, without manufacturing comma errors.
 * Each fail-closed premise has a constructor. Counts1–4
 * include single-property and first/middle/last deletion; supplied primitive
 * values distinguish compatible replacements. Zero fields and unknown modes
 * are excluded. A nested chain with a shared source offset gives ambiguous metadata. The native Node driver writes disposable fixture inputs, calls
 * the helper, records status/diagnostic class and file preservation, then
 * removes its directory. No deployed project or solution-build claim follows;
 * this checks ordinary strict TS projects with the pinned project compiler.
 */
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import ts from 'typescript';
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import { createMutationTypeValidator } from '../scripts/oracle-mutant-types.mjs';

const operatorModes = ['if-true', 'if-false', 'optional-property', 'optional-element', 'optional-nested'] as const;
const modes = [...operatorModes, 'drop', 'replace-valid', 'replace-invalid', 'return-valid', 'return-invalid', 'missing-config', 'dirty-baseline', 'mismatch', 'unsupported', 'changed-source', 'changed-config', 'changed-dependency'] as const;
type Plan = { count: number; slot: number; optional: boolean; trailing: boolean; shorthand: boolean; crossFile: boolean; value: number; mode: typeof modes[number] };
const law = 'compiler validity follows the configured project';
const require = createRequire(import.meta.url);
const framework = dirname(require.resolve('@tanstack/oracles/package.json'));
const { instrument } = await import(pathToFileURL(join(framework, 'oracle-gaps/schemata.mjs')).href) as {
  instrument: (compiler: typeof ts, file: string, content: string, source: string) => {
    mutants: { source: string; position: number; operator: string; original: string; replacement: string }[];
  };
};
const isOperatorMode = (mode: Plan['mode']) => operatorModes.some(operator => operator === mode);

// An absent required field or a string in a numeric slot is not assignable.
// The remaining non-compiling cases are missing evidence, not mutant rejection.
const model = (p: Plan): 'valid' | 'compile-invalid' | 'unresolved' => {
  switch (p.mode) {
    case 'if-true':
    case 'if-false':
    case 'replace-valid':
    case 'return-valid':
      return 'valid';
    case 'replace-invalid':
    case 'return-invalid':
      return 'compile-invalid';
    case 'optional-property':
    case 'optional-element':
      return p.optional ? 'compile-invalid' : 'valid';
    case 'drop':
      return p.optional ? 'valid' : 'compile-invalid';
    case 'optional-nested':
    case 'missing-config':
    case 'dirty-baseline':
    case 'mismatch':
    case 'unsupported':
    case 'changed-source':
    case 'changed-config':
    case 'changed-dependency':
      return 'unresolved';
  }
};
const histories = {
  arbitrary: fc.record({ count: fc.integer({ min: 1, max: 4 }), slot: fc.integer({ min: 0, max: 3 }), optional: fc.boolean(), trailing: fc.boolean(), shorthand: fc.boolean(), crossFile: fc.boolean(), value: fc.integer({ min: 2, max: 100 }), mode: fc.constantFrom(...modes) }),
  runs: 25, fixedSeeds: [228232], states: [...modes, 'required', 'optional', 'first', 'middle', 'last'],
  constructed: [
    ...modes.map(mode => ({ name: mode, build: (p: Plan): Plan => ({ ...p, mode }), enters: [mode] })),
    { name: 'required first', build: (p: Plan): Plan => ({ ...p, count: 3, slot: 0, optional: false, mode: 'drop' }), enters: ['required', 'first'] },
    { name: 'optional middle', build: (p: Plan): Plan => ({ ...p, count: 3, slot: 1, optional: true, mode: 'drop' }), enters: ['optional', 'middle'] },
    { name: 'last property', build: (p: Plan): Plan => ({ ...p, count: 3, slot: 2, mode: 'drop' }), enters: ['last'] },
  ],
};
oracleProperty({
  id: 'mutant-project-type-validity', owns: ['scripts/oracle-mutant-types.mjs#createMutationTypeValidator'],
  law: { statement: 'For every configured fixture project, exact supported overlays are valid exactly when assignable under the project types; compiler failures on a clean baseline are compile-invalid, and unavailable, stale or unsupported evidence stays unresolved without changing source files.', authority: 'User-authorized compiler-validity contract, 2026-11-30; @tanstack/oracles oracles-design §8: validity follows the types.', limits: 'Ordinary strict TypeScript projects, one edited file and optional imported interface, required/optional numeric fields, representative incompatible values, and generated forced branches and optional accesses. No project references, package-resolution replacement, JS compiler mode or arbitrary TS syntax claim.' },
  histories, model,
  reached: p => [p.mode, ...(p.mode === 'drop' ? [p.optional ? 'optional' : 'required', p.slot % p.count === 0 ? 'first' : p.slot % p.count === p.count - 1 ? 'last' : 'middle'] : [])],
  driver: async (p, observe) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'oracle-mutant-types-')));
    try {
      const slot = p.slot % p.count;
      const shape = `export interface Shape { ${Array.from({ length: p.count }, (_, i) => `p${i}${i === slot && p.optional ? '?' : ''}: number`).join('; ')} }`;
      const properties = Array.from({ length: p.count }, (_, i) => i === slot && p.shorthand && p.mode === 'drop' ? `p${i}` : `p${i}: ${p.value + i}`);
      const prefix = p.crossFile ? "import type { Shape } from './shape';" : shape;
      const returning = p.mode.startsWith('return-');
      const fixtureSource = `${prefix}\n${p.shorthand ? `const p${slot} = ${p.value + slot};` : ''}\nconst take = (value: Shape) => value;\ntake({ ${properties.join(', /* separator */ ')}${p.trailing ? ',' : ''} });\n${returning ? `const result = ${p.value}; export function read()${p.mode === 'return-invalid' ? ': number' : ''} { return result; }` : ''}\n${p.mode === 'dirty-baseline' ? "const bad: number = 'bad';" : ''}\n`;
      const optionalAccess = p.mode.startsWith('optional-');
      const source = !isOperatorMode(p.mode) ? fixtureSource : optionalAccess
        ? p.mode === 'optional-nested'
          ? 'export function read(receiver?: { next?: { field: number } }) { return receiver?.next?.field; }'
          : `export function read(receiver: { field: number }${p.optional ? ' | undefined' : ''}) { return receiver?.${p.mode === 'optional-element' ? "['field']" : 'field'}; }`
        : `const evaluate = () => ${p.value}; export function read() { if (evaluate()) return 'chosen'; return 'other'; }`;
      const config = { compilerOptions: { strict: true, noUnusedLocals: isOperatorMode(p.mode), noEmit: true, types: [], lib: ['es5'], skipLibCheck: true }, files: ['input.ts', 'support.ts', ...(p.crossFile ? ['shape.ts'] : [])] };
      if (p.mode !== 'missing-config') writeFileSync(join(root, 'tsconfig.json'), JSON.stringify(config));
      writeFileSync(join(root, 'input.ts'), source);
      writeFileSync(join(root, 'support.ts'), 'export const dependency = 1;');
      if (p.crossFile) writeFileSync(join(root, 'shape.ts'), shape);
      const validator = createMutationTypeValidator({ projectRoot: root, tsconfigPath: 'tsconfig.json', ts });
      const original = returning ? 'result' : p.mode.startsWith('replace-') ? String(p.value + slot) : properties[slot];
      const start = source.indexOf('take({');
      const position = returning ? source.lastIndexOf('result;') : p.mode.startsWith('replace-') ? source.indexOf(original, source.indexOf(`p${slot}:`, start) + `p${slot}:`.length) : source.indexOf(original, start);
      if (p.mode === 'changed-source') writeFileSync(join(root, 'input.ts'), source + '\n// changed');
      if (p.mode === 'changed-dependency') writeFileSync(join(root, 'support.ts'), 'export const dependency = 2;');
      if (p.mode === 'changed-config') writeFileSync(join(root, 'tsconfig.json'), JSON.stringify({ ...config, compilerOptions: { ...config.compilerOptions, strict: false } }));
      const before = readFileSync(join(root, 'input.ts'), 'utf8');
      const generated = isOperatorMode(p.mode)
        ? instrument(ts, join(root, 'input.ts'), source, 'input.ts').mutants.find(m => m.operator === (optionalAccess ? 'optional-chain' : p.mode))
        : undefined;
      if (isOperatorMode(p.mode) && !generated) throw new Error('The released instrumenter did not emit ' + p.mode);
      const result = validator.validate(generated ?? { source: 'input.ts', position: position + (p.mode === 'mismatch' ? 1 : 0), original, replacement: returning ? 'undefined' : p.mode === 'replace-valid' ? String(p.value + slot + 1) : p.mode === 'replace-invalid' ? "'bad'" : '', operator: p.mode === 'unsupported' ? 'unknown-operator' : returning ? 'return-undefined' : p.mode.startsWith('replace-') ? 'authored' : 'field-drop' });
      observe('classification', { status: result.status, hasDiagnostic: result.evidence.diagnostics.length > 0 });
      observe('evidence', { compiler: result.evidence.compilerVersion === ts.version, config: result.evidence.config === join(root, 'tsconfig.json'), hashes: result.status === 'unresolved' || (result.evidence.sourceHash === createHash('sha256').update(before).digest('hex') && /^[a-f0-9]{64}$/.test(result.evidence.mutatedHash ?? '')), preserved: readFileSync(join(root, 'input.ts'), 'utf8') === before });
    } finally { rmSync(root, { recursive: true, force: true }); }
    observe('complete', true);
  },
  check: (p, trace, expected) => {
    const actual = trace.find(e => e.checkpoint === 'classification')?.value as { status: string; hasDiagnostic: boolean } | undefined;
    return differs('classification', law, actual?.status, expected) ?? (expected === 'compile-invalid' ? differs('classification', law, actual?.hasDiagnostic, true) : null) ?? differs('evidence', law, trace.find(e => e.checkpoint === 'evidence')?.value, { compiler: true, config: true, hashes: true, preserved: true }) ?? differs('complete', law, trace.some(e => e.checkpoint === 'complete'), true) ?? pass;
  },
  calibrations: [
    { name: 'forced branch loses its predicate evaluation', law, history: { constructed: 'if-true' }, corrupt: trace => trace.map(e => e.checkpoint === 'classification' ? { ...e, value: { status: 'compile-invalid', hasDiagnostic: true } } : e) },
    { name: 'required field deletion accepted', law, history: { constructed: 'required first' }, corrupt: trace => trace.map(e => e.checkpoint === 'classification' ? { ...e, value: { status: 'valid', hasDiagnostic: false } } : e) },
    { name: 'missing config accepted', law, history: { constructed: 'missing-config' }, corrupt: trace => trace.map(e => e.checkpoint === 'classification' ? { ...e, value: { status: 'valid', hasDiagnostic: false } } : e) },
  ],
});
