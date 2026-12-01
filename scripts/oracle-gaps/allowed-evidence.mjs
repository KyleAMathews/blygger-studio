import { z } from 'zod';
/** Lossless proof data. Unsupported values never receive a partial encoding. */
export function encodeLossless(value) {
  const ancestors = new Set();
  const encode = current => {
    if (current === null) return 'null';
    if (typeof current === 'string') return 's' + JSON.stringify(current);
    if (typeof current === 'boolean') return current ? 'true' : 'false';
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new Error('Nonfinite number');
      return 'n' + (Object.is(current, -0) ? '-0' : String(current));
    }
    if (typeof current !== 'object' || ancestors.has(current)) throw new Error('Not an acyclic JSON value');
    const array = Array.isArray(current), prototype = Object.getPrototypeOf(current);
    if (!array && prototype !== Object.prototype && prototype !== null) throw new Error('Not a plain JSON object');
    if (array && prototype !== Array.prototype) throw new Error('Not a plain JSON array');
    const descriptors = Object.getOwnPropertyDescriptors(current);
    const keys = Reflect.ownKeys(descriptors);
    if (keys.some(key => typeof key !== 'string')) throw new Error('Symbol key');
    ancestors.add(current);
    try {
      if (array) {
        const length = descriptors.length.value;
        if (keys.length !== length + 1) throw new Error('Sparse or extended array');
        const items = [];
        for (let index = 0; index < length; index++) {
          const descriptor = descriptors[String(index)];
          if (!descriptor.enumerable) throw new Error('Sparse or accessor array');
          items.push(encode(Object.getOwnPropertyDescriptor(descriptor, 'value').value));
        }
        return 'a[' + items.join(',') + ']';
      }
      const fields = keys.sort().map(key => {
        const descriptor = descriptors[key];
        if (!Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) throw new Error('Accessor or nonenumerable field');
        return JSON.stringify(key) + ':' + encode(descriptor.value);
      });
      return (prototype === null ? 'o0{' : 'o{') + fields.join(',') + '}';
    } finally { ancestors.delete(current); }
  };
  try { return encode(value); } catch { return undefined; }
}

// Certificates have one schema at this choke point. Runtime capture and
// report validation use this same closed set of declared string domains.
function proofSchemas() {
  const nonempty = z.string().min(1);
  const named = z.string().refine(value => value.trim().length > 0);
  const digest = z.string().regex(/^[a-f0-9]{64}$/);
  const domains = z.enum(['nonempty-string', 'string']);
  const pathSchema = z.array(nonempty).min(1);
  const fieldSchema = z.strictObject({ path: pathSchema, accepts: domains });
  const choiceSchema = fieldSchema.extend({ value: z.string() });
  const recordSchema = z.strictObject({ checkpoint: named, law: named, authority: named,
    fields: z.array(fieldSchema).min(1), choices: z.array(choiceSchema).min(1) }).superRefine((record, ctx) => {
    const expected = record.fields.map(field => ({ path: field.path, accepts: field.accepts }));
    const actual = record.choices.map(choice => ({ path: choice.path, accepts: choice.accepts }));
    const paths = record.fields.map(field => field.path);
    if (JSON.stringify(expected) !== JSON.stringify(actual) || record.choices.some(choice => choice.accepts === 'nonempty-string' && !choice.value.length) ||
        paths.some((path, index) => paths.slice(0, index).some(prior => prior.slice(0, Math.min(prior.length, path.length)).every((key, i) => key === path[i])))) ctx.addIssue('Invalid choice');
  });
  const choicesSchema = z.array(recordSchema).min(1);
  const reproducible = new Set(['fixed seed', 'fixed history', 'case']);
  const rowSchema = z.strictObject({ test: named, route: z.enum(['fixed seed', 'fixed history', 'case', 'random seed', 'calibration']),
    invariant: digest, observed: digest, observations: z.number().int().positive(), choices: choicesSchema })
    .refine(row => row.observations === row.choices.length);
  const evidenceSchema = z.array(rowSchema).min(1).refine(rows => new Set(rows.map(row => row.test)).size === rows.length && rows.some(row => reproducible.has(row.route)));

  return { choicesSchema, evidenceSchema };
}

/** Validate complete declarations and their actual accepted values together. */
export function validAllowedChoices(records) {
  try { return encodeLossless(records) !== undefined && proofSchemas().choicesSchema.safeParse(records).success; } catch { return false; }
}
/** A report cannot resolve a choice with missing, forged-shape or partial proof. */
export function validAllowedEvidence(evidence) {
  try { return encodeLossless(evidence) !== undefined && proofSchemas().evidenceSchema.safeParse(evidence).success; } catch { return false; }
}
