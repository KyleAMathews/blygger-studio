/**
 * Allowed-choice proof data must retain every undeclared value and carry a
 * complete bound certificate. This owns the lossless codec and proof validators
 * at their returned strings/booleans, before a mutation report can resolve a gap.
 *
 * encodeLossless(deepLongJson) // → complete deterministic encoding
 * encodeLossless(sparseArray) // → undefined
 * validAllowedEvidence(boundReproducibleProof) // → true
 * validAllowedEvidence(missingPathOrDigest) // → false
 *
 * A truncated diagnostic rendering cannot prove that the rest of a response
 * stayed fixed. For every supported JSON pair, a changed undeclared leaf stays
 * distinguishable at any generated depth or string length; unsupported data
 * receives no partial encoding. For every certificate, declared field paths and
 * domains bind the actual accepted strings, counts bind complete records, valid
 * digests identify the traces, and a known reproducible route supplies a witness.
 * Authority: Kyle Mathews (GitHub KyleAMathews), 2026-11-30 lossless proof repair;
 * the allowed-alternative rule in the pinned oracles-design §8.
 *
 * The model reads semantic input premises, never codec output or a production
 * validator. The driver builds independent JSON trees and certificate records,
 * including missing/invalid premises, then records admission and equality.
 * Constructed histories force long/deep deltas and each malformed proof premise.
 * The codec grammar admits depths1–12, strings0–6000 and shared JSON leaves;
 * unsupported undefined, holes, extra array properties, cycles, accessors,
 * custom prototypes, nonfinite numbers, nonenumerable data and symbols are supplied as fault inputs.
 * Certificate ranges are zero to three rows/records/fields. Zero rows/records/fields are
 * invalid certificates. This is a pure local proof boundary; it does not certify
 * runtime capture wiring, arbitrary predicates, proxies or whole-program truth.
 * Text keeps its full generated domain but is not shrunk character by character:
 * long common prefixes have many interchangeable reductions. Other dimensions
 * still shrink, and a reported text counterexample retains its original bytes.
 */
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import { encodeLossless, validAllowedChoices, validAllowedEvidence } from '../scripts/oracle-gaps/allowed-evidence.mjs';

type Plan = {
  text: string; depth: number; changed: boolean;
  undefinedValue: boolean; hole: boolean; arrayExtra: boolean; cycle: boolean;
  accessor: boolean; customPrototype: boolean; nonfinite: boolean; nonenumerable: boolean; symbol: boolean;
  rows: number; records: number; fields: number; authority: boolean; checkpoint: boolean; lawNamed: boolean; rawDigest: boolean;
  bound: boolean; pathPresent: boolean; domain: boolean; value: boolean;
  disjoint: boolean; digestLength: number; hex: boolean; countDelta: number;
  integerCount: boolean; routePresent: boolean; knownRoute: boolean; reproducible: boolean; uniqueTests: boolean;
};
const law = 'lossless complete allowed-choice evidence';
const defects = ['undefinedValue', 'hole', 'arrayExtra', 'cycle', 'accessor', 'customPrototype', 'nonfinite', 'nonenumerable', 'symbol'] as const;
const premises = ['authority', 'checkpoint', 'lawNamed', 'bound', 'pathPresent', 'domain', 'value', 'disjoint', 'hex', 'rawDigest', 'integerCount', 'routePresent', 'knownRoute', 'reproducible', 'uniqueTests'] as const;
// The data model is a conjunction of the stated proof premises. It does not
// parse a serialized result or reuse the implementation's traversal/schema.
function model(p: Plan) {
  const encoded = defects.every(key => !p[key]);
  const choices = p.records > 0 && p.fields > 0 && ['authority', 'checkpoint', 'lawNamed', 'bound', 'pathPresent', 'domain', 'value', 'disjoint'].every(key => p[key as keyof Plan] === true);
  const proof = choices && p.rows > 0 && premises.every(key => p[key]) && p.digestLength === 64 && p.countDelta === 0;
  return { encoded, different: encoded && p.changed, deterministic: true, choices, proof, getters: 0 };
}
function good(p: Plan): Plan {
  return { ...p, ...Object.fromEntries(defects.map(key => [key, false])), ...Object.fromEntries(premises.map(key => [key, true])), rows: Math.max(1, p.rows), records: Math.max(1, p.records), fields: Math.max(1, p.fields), digestLength: 64, countDelta: 0 } as Plan;
}
const histories = {
  arbitrary: fc.record({
    text: fc.noShrink(fc.string({ maxLength: 6000 })), depth: fc.integer({ min: 1, max: 12 }), changed: fc.boolean(),
    undefinedValue: fc.boolean(), hole: fc.boolean(), arrayExtra: fc.boolean(), cycle: fc.boolean(), accessor: fc.boolean(), customPrototype: fc.boolean(), nonfinite: fc.boolean(), nonenumerable: fc.boolean(), symbol: fc.boolean(),
    rows: fc.integer({ min: 0, max: 3 }), records: fc.integer({ min: 0, max: 3 }), fields: fc.integer({ min: 0, max: 3 }),
    authority: fc.boolean(), checkpoint: fc.boolean(), lawNamed: fc.boolean(), rawDigest: fc.boolean(), bound: fc.boolean(), pathPresent: fc.boolean(), domain: fc.boolean(), value: fc.boolean(), disjoint: fc.boolean(),
    digestLength: fc.constantFrom(0, 63, 64, 65), hex: fc.boolean(), countDelta: fc.constantFrom(-1, 0, 1), integerCount: fc.boolean(), routePresent: fc.boolean(), knownRoute: fc.boolean(), reproducible: fc.boolean(), uniqueTests: fc.boolean(),
  }),
  runs: 100, fixedSeeds: [228232],
  // The same model/driver/check can replay this long-prefix boundary directly,
  // before a generated campaign attempts to shrink its violated comparison.
  fixed: [{ name: 'long fixed data', history: good({ text: 'x'.repeat(5000), depth: 1, changed: true, rows: 1, records: 1, fields: 1 } as Plan) }],
  states: ['accepted', 'long-delta', 'deep-delta', 'unchanged', 'empty-rows', 'mixed-routes', 'empty-records', 'empty-fields', 'digest-length', 'count-mismatch', ...defects, ...premises],
  constructed: [
    { name: 'accepted', build: (p: Plan): Plan => good(p), enters: ['accepted'] },
    { name: 'long delta', build: (p: Plan): Plan => ({ ...good(p), text: 'x'.repeat(5000), changed: true }), enters: ['long-delta'] },
    { name: 'deep delta', build: (p: Plan): Plan => ({ ...good(p), depth: 12, changed: true }), enters: ['deep-delta'] },
    { name: 'unchanged', build: (p: Plan): Plan => ({ ...good(p), changed: false }), enters: ['unchanged'] },
    { name: 'empty rows', build: (p: Plan): Plan => ({ ...good(p), rows: 0 }), enters: ['empty-rows'] },
    { name: 'mixed routes', build: (p: Plan): Plan => ({ ...good(p), rows: 3 }), enters: ['mixed-routes'] },
    { name: 'empty records', build: (p: Plan): Plan => ({ ...good(p), records: 0 }), enters: ['empty-records'] },
    { name: 'empty fields', build: (p: Plan): Plan => ({ ...good(p), fields: 0 }), enters: ['empty-fields'] },
    { name: 'short digest', build: (p: Plan): Plan => ({ ...good(p), digestLength: 63 }), enters: ['digest-length'] },
    { name: 'count mismatch', build: (p: Plan): Plan => ({ ...good(p), countDelta: 1 }), enters: ['count-mismatch'] },
    ...defects.map(key => ({ name: key, build: (p: Plan): Plan => ({ ...good(p), [key]: true }), enters: [key] })),
    ...premises.map(key => ({ name: key, build: (p: Plan): Plan => ({ ...good(p), rows: 3, [key]: false }), enters: [key] })),
  ],
};
oracleProperty({
  id: 'allowed-evidence-validity', owns: ['scripts/oracle-gaps/allowed-evidence.mjs'],
  law: { statement: 'For every supported JSON pair and certificate, preserve all finite undeclared data without truncation, certify only exact declared path/domain bindings and complete digest/count/route evidence, and fail closed for unsupported values or missing proof premises.', authority: 'Kyle Mathews (GitHub KyleAMathews), 2026-11-30 shared lossless proof repair; pinned oracles-design §8 allowed alternatives.', limits: 'Pure codec and schema boundary, depths1–12, strings0–6000, up to3 certificate rows/records/fields and representative unsupported structures. No capture integration, proxies, arbitrary accepted predicates or whole-program semantic proof.' },
  histories, model,
  reached: (p: Plan) => [
    ...(model(p).proof ? ['accepted'] : []), ...(p.changed && p.text.length > 4000 && model(p).encoded ? ['long-delta'] : []), ...(p.changed && p.depth > 8 && model(p).encoded ? ['deep-delta'] : []), ...(!p.changed ? ['unchanged'] : []),
    ...(p.rows === 0 ? ['empty-rows'] : []), ...(p.rows > 1 && p.reproducible && model(p).proof ? ['mixed-routes'] : []), ...(p.records === 0 ? ['empty-records'] : []), ...(p.fields === 0 ? ['empty-fields'] : []), ...(p.digestLength !== 64 ? ['digest-length'] : []), ...(p.countDelta !== 0 ? ['count-mismatch'] : []), ...defects.filter(key => p[key]), ...premises.filter(key => !p[key]),
  ],
  driver: (p, observe) => {
    let getters = 0;
    const make = (suffix: string, reverse = false) => {
      let fixed: unknown = p.text + suffix;
      for (let level = 0; level < p.depth; level++) fixed = { nested: fixed };
      // The declared message already has the same accepted-domain marker in
      // both trees: only a supposedly fixed, undeclared leaf may differ.
      const result: Record<string | symbol, unknown> = reverse ? { fixed, allowedMessage: { accepted: 'nonempty-string' } } : { allowedMessage: { accepted: 'nonempty-string' }, fixed };
      if (p.undefinedValue) result.unavailable = undefined;
      if (p.hole) result.sparse = new Array(2);
      if (p.arrayExtra) { const array = [1] as number[] & { extra?: number }; array.extra = 2; result.extra = array; }
      if (p.cycle) result.circular = result;
      if (p.accessor) Object.defineProperty(result, 'getter', { enumerable: true, get: () => { getters++; return 1; } });
      if (p.customPrototype) result.classInstance = new Date(0);
      if (p.nonfinite) result.number = Infinity;
      if (p.nonenumerable) Object.defineProperty(result, 'hiddenData', { value: 1, enumerable: false });
      if (p.symbol) result[Symbol('not-json')] = 1;
      return result;
    };
    const before = make('0'), after = make(p.changed ? '1' : '0'), again = make('0', true);
    const first = encodeLossless(before), second = encodeLossless(after);
    const records = Array.from({ length: p.records }, (_, recordIndex) => {
      const fields: Record<string, unknown>[] = Array.from({ length: p.fields }, (_, index) => ({ path: ['body', 'message' + index], accepts: p.domain ? 'nonempty-string' : 'anything' }));
      if (!p.disjoint) fields.push({ path: ['body', 'message0'], accepts: 'nonempty-string' }, { path: ['body', 'message0'], accepts: 'nonempty-string' });
      return {
        checkpoint: p.checkpoint ? 'response ' + recordIndex : '', law: p.lawNamed ? law : ' ', authority: p.authority ? 'approved human-message freedom' : ' ', fields,
        choices: fields.map((field, index) => ({ ...(p.pathPresent ? { path: p.bound ? field.path : ['wrong', 'message' + index] } : {}), accepts: field.accepts, value: p.value ? 'human message' : '' })),
      };
    });
    const rowCount = p.uniqueTests ? p.rows : Math.max(2, p.rows);
    const proof = Array.from({ length: rowCount }, (_, index) => ({ test: 'fixture > ' + (p.uniqueTests ? index : 0), ...(p.routePresent || index < rowCount - 1 ? { route: !p.knownRoute && index === rowCount - 1 ? 'unknown' : p.reproducible && index === 0 ? 'fixed seed' : 'random seed' } : {}), invariant: (p.hex ? 'a' : 'z').repeat(p.digestLength), observed: p.rawDigest ? 'b'.repeat(p.digestLength) : 'not-a-digest', observations: p.records + p.countDelta + (p.integerCount ? 0 : 0.5), choices: records }));
    observe('proof', { encoded: first !== undefined && second !== undefined, different: first !== undefined && second !== undefined && first !== second, deterministic: first === encodeLossless(again), choices: validAllowedChoices(records), proof: validAllowedEvidence(proof), getters });
  },
  check: (_p, trace, expected) => differs('proof', law, trace.filter(e => e.checkpoint === 'proof').map(e => e.value), [expected]) ?? pass,
  calibrations: [
    { name: 'truncate a long undeclared leaf', law, history: { constructed: 'long delta' }, corrupt: trace => trace.map(e => ({ ...e, value: { ...(e.value as object), different: false } })) },
    { name: 'accept an unbound choice', law, history: { constructed: 'bound' }, corrupt: trace => trace.map(e => ({ ...e, value: { ...(e.value as object), proof: true } })) },
  ],
});
