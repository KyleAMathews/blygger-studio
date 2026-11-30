import { encodeLossless, validAllowedChoices, validAllowedEvidence } from './allowed-evidence.mjs';
/** Accepted choices are explicit contract data, never a mutant allowlist.
 * Raw observations remain intact. Only a declared own JSON field can vary;
 * the complete remaining trace and all ordinary assertions must agree.
 */
const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const routes = new Set(['fixed seed', 'fixed history', 'case']);
const domains = new Set(['nonempty-string']);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function copyJson(value, ancestors = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (!value || typeof value !== 'object' || ancestors.has(value)) throw new Error('Not acyclic JSON data');
  if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error('Not a JSON object');
  if (Array.isArray(value) && (Object.keys(value).length !== value.length || Array.from({length:value.length},(_,i)=>i).some(i=>!owns(value,String(i))))) throw new Error('Not a dense JSON array');
  ancestors.add(value);
  const copy = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value));
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (!descriptor.enumerable) continue;
    if (!owns(descriptor, 'value')) throw new Error('Accessor is not observation data');
    Object.defineProperty(copy, key, { value: copyJson(descriptor.value, ancestors), enumerable: true, writable: true, configurable: true });
  }
  ancestors.delete(value);
  return copy;
}
/** Invalid declarations or rejected field values produce no certificate. */
export function normaliseAllowedObservation(value, declaration) {
  try {
    if (!declaration || typeof declaration.law !== 'string' || !declaration.law.trim() || typeof declaration.authority !== 'string' || !declaration.authority.trim() || !Array.isArray(declaration.fields) || !declaration.fields.length) return undefined;
    if (encodeLossless(value) === undefined) return undefined;
    const normalised = copyJson(value), fields = [], seen = [];
    for (const field of declaration.fields) {
      if (!field || !domains.has(field.accepts) || !Array.isArray(field.path) || !field.path.length || field.path.some(key => typeof key !== 'string' || !key.length)) return undefined;
      const path = [...field.path];
      if (seen.some(prior => prior.slice(0, Math.min(prior.length, path.length)).every((key, i) => key === path[i]))) return undefined;
      seen.push(path);
      let parent = normalised;
      for (const key of path.slice(0, -1)) {
        if (!parent || typeof parent !== 'object' || !owns(parent, key)) return undefined;
        parent = parent[key];
      }
      const key = path[path.length - 1];
      if (!parent || typeof parent !== 'object' || !owns(parent, key)) return undefined;
      const actual = parent[key];
      if (typeof actual !== 'string' || actual.length === 0) return undefined;
      fields.push({ path, accepts: field.accepts, value: actual });
      Object.defineProperty(parent, key, { value: { oracleAcceptedDomain: field.accepts }, enumerable: true, writable: true, configurable: true });
    }
    return { value: normalised, declaration: { law: declaration.law, authority: declaration.authority, fields: fields.map(({ path, accepts }) => ({ path, accepts })) }, choices: fields };
  } catch { return undefined; }
}
/** All changed rows need matching certificates, not merely a passing check. */
export function recogniseAllowedVariation(changedTests, rows, baseline) {
  if (!changedTests.length || changedTests.some(key => baseline.nondeterministic.has(key))) return undefined;
  const evidence = [];
  for (const key of changedTests) {
    const before = baseline.firstRows.get(key), after = rows.get(key);
    if (!before || !after || before.state !== 'pass' || after.state !== 'pass' || !before.observedExact || before.observedExact === after.observedExact || before.hash !== after.hash || !digest(before.assertedExact) || before.assertedExact !== after.assertedExact || !before.allowedCount || before.allowedCount !== after.allowedCount || !before.allowedInvariant || before.allowedInvariant !== after.allowedInvariant || !validAllowedChoices(after.allowedChoices) || !validAllowedChoices(before.allowedChoices)) return undefined;
    evidence.push({ test: key, route: after.route, invariant: after.allowedInvariant, observed:after.observedExact, observations: after.allowedCount, choices: after.allowedChoices });
  }
  if (!evidence.some(row => routes.has(row.route)) || !validAllowedEvidence(evidence)) return undefined;
  return evidence;
}
