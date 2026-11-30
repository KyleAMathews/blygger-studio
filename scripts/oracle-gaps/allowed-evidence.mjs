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
    if (!current || typeof current !== 'object' || ancestors.has(current)) throw new Error('Not an acyclic JSON value');
    const array = Array.isArray(current), prototype = Object.getPrototypeOf(current);
    if (!array && prototype !== Object.prototype && prototype !== null) throw new Error('Not a plain JSON object');
    if (array && prototype !== Array.prototype) throw new Error('Not a plain JSON array');
    const descriptors = Object.getOwnPropertyDescriptors(current);
    const keys = Reflect.ownKeys(descriptors);
    if (keys.some(key => typeof key !== 'string')) throw new Error('Symbol key');
    ancestors.add(current);
    try {
      if (array) {
        const length = descriptors.length?.value;
        if (!Number.isSafeInteger(length) || length < 0 || keys.length !== length + 1) throw new Error('Sparse or extended array');
        const items = [];
        for (let index = 0; index < length; index++) {
          const descriptor = descriptors[String(index)];
          if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) throw new Error('Sparse or accessor array');
          items.push(encode(descriptor.value));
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

const nonempty = value => typeof value === 'string' && value.length > 0;
const named = value => nonempty(value) && value.trim().length > 0;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const reproducible = new Set(['fixed seed', 'fixed history', 'case']);
const routes = new Set([...reproducible, 'random seed', 'calibration']);
const record = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const path = value => Array.isArray(value) && value.length > 0 && value.every(nonempty);
const samePath = (left, right) => left.length === right.length && left.every((key, index) => key === right[index]);

function choicesValid(records) {
  if (!Array.isArray(records) || !records.length) return false;
  for (const entry of records) {
    if (!record(entry, ['checkpoint', 'law', 'authority', 'fields', 'choices']) || !named(entry.checkpoint) || !named(entry.law) || !named(entry.authority) || !Array.isArray(entry.fields) || !entry.fields.length || !Array.isArray(entry.choices) || entry.choices.length !== entry.fields.length) return false;
    const prior = [];
    for (let index = 0; index < entry.fields.length; index++) {
      const field = entry.fields[index], choice = entry.choices[index];
      if (!record(field, ['path', 'accepts']) || !path(field.path) || field.accepts !== 'nonempty-string' || !record(choice, ['path', 'accepts', 'value']) || !path(choice.path) || choice.accepts !== field.accepts || !samePath(choice.path, field.path) || !nonempty(choice.value)) return false;
      if (prior.some(other => other.slice(0, Math.min(other.length, field.path.length)).every((key, i) => key === field.path[i]))) return false;
      prior.push(field.path);
    }
  }
  return true;
}

/** Validate complete declarations and their actual accepted values together. */
export function validAllowedChoices(records) {
  try { return encodeLossless(records) !== undefined && choicesValid(records); } catch { return false; }
}

/** A report cannot resolve a choice with missing, forged-shape or partial proof. */
export function validAllowedEvidence(evidence) {
  try {
    if (encodeLossless(evidence) === undefined || !Array.isArray(evidence) || !evidence.length) return false;
    const tests = new Set();
    let hasReproducible = false;
    for (const row of evidence) {
      // A nonempty dense array's length is already a positive safe integer.
      // Exact equality binds the supplied count without a second weaker guard.
      if (!record(row, ['test', 'route', 'invariant', 'observed', 'observations', 'choices']) || !named(row.test) || tests.has(row.test) || !routes.has(row.route) || !digest(row.invariant) || !digest(row.observed) || !choicesValid(row.choices) || row.observations !== row.choices.length) return false;
      tests.add(row.test);
      if (reproducible.has(row.route)) hasReproducible = true;
    }
    return hasReproducible;
  } catch { return false; }
}
