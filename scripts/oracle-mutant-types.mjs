/** Compile one uninstrumented mutation with the adopter's own TypeScript.
 * This is validity evidence, never an oracle kill. No source is written.
 */
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

const digest = text => createHash('sha256').update(text).digest('hex');
const directOperators = new Set(['binary-swap', 'arithmetic-swap', 'drop-not', 'bool-flip', 'value-undefined', 'if-true', 'if-false', 'loop-false', 'delete-call', 'authored']);

function materialize(ts, file, text, mutant) {
  const { position, original, replacement, operator } = mutant;
  if (!Number.isSafeInteger(position) || position < 0 || typeof original !== 'string' || !original.length || typeof replacement !== 'string') return undefined;
  if (operator === 'optional-chain') return materializeOptionalAccess(ts, file, text, position, original, replacement);
  if (text.slice(position, position + original.length) !== original) return undefined;
  if (operator !== 'field-drop') {
    if (!directOperators.has(operator) && operator !== 'return-undefined') return undefined;
    // `void` preserves expression evaluation without introducing TS2695 for a
    // pure expression on the left of a comma operator.
    let changed = replacement;
    if (operator === 'return-undefined') changed = `void (${original})`;
    // The runtime condition evaluates its input before it forces the branch.
    if (operator === 'if-true' || operator === 'if-false') {
      if (replacement !== (operator === 'if-true' ? 'true' : 'false')) return undefined;
      changed = `(void (${original}), ${replacement})`;
    }
    return text.slice(0, position) + changed + text.slice(position + original.length);
  }
  if (replacement !== '') return undefined;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  let property;
  const visit = node => {
    if (node.getStart(source) === position && node.getText(source) === original && (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && ts.isObjectLiteralExpression(node.parent)) property = node;
    if (!property) ts.forEachChild(node, visit);
  };
  visit(source);
  if (!property) return undefined;
  const properties = property.parent.properties, index = properties.indexOf(property);
  // Remove a real comma token, preserving all neighboring comments. A text
  // deletion alone could leave two commas and manufacture a syntax failure.
  const comma = (start, end) => {
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, source.languageVariant, text);
    scanner.setTextPos(start);
    for (let token = scanner.scan(); scanner.getTokenPos() < end && token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
      if (token === ts.SyntaxKind.CommaToken) return [scanner.getTokenPos(), scanner.getTextPos()];
    }
  };
  const after = comma(property.end, properties[index + 1]?.getStart(source) ?? property.parent.end);
  const separator = after ?? (index ? comma(properties[index - 1].end, property.getStart(source)) : undefined);
  if (index < properties.length - 1 && !after) return undefined;
  const cuts = [[property.getStart(source), property.end], ...(separator ? [separator] : [])].sort((a, b) => b[0] - a[0]);
  let result = text;
  for (const [start, end] of cuts) result = result.slice(0, start) + result.slice(end);
  return result;
}

/** The generated site points at the access expression, not its token. */
function materializeOptionalAccess(ts, file, text, position, original, replacement) {
  if (original !== '?.' || replacement !== '.') return undefined;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const matching = [];
  function visit(node) {
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      && node.questionDotToken && node.getStart(source) === position) matching.push(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  // Multiple links in one chain can share a start offset. Leave those sites to
  // the runtime until the mutation metadata identifies the specific token.
  if (matching.length !== 1) return undefined;
  const [access] = matching;
  const token = access.questionDotToken;
  const separator = ts.isElementAccessExpression(access) ? '' : '.';
  return text.slice(0, token.getStart(source)) + separator + text.slice(token.end);
}

/** Returns { validate(mutant) }; initialization failures are fail-closed data.
 * `ts` may be supplied by a caller that already resolved the project compiler.
 */
export function createMutationTypeValidator({ projectRoot, tsconfigPath = 'tsconfig.json', ts: suppliedTs } = {}) {
  let ts, root, config, parsed, baseline, baselineInputs, initialization;
  let baselineClean = false;
  const configurationInputs = new Map();
  const evidence = (diagnostics = [], extra = {}) => ({ baselineClean, compilerVersion: ts?.version ?? null, config: config ?? null, sourceHash: null, mutatedHash: null, diagnostics, ...extra });
  const diagnostic = value => {
    const point = value.file && typeof value.start === 'number' ? value.file.getLineAndCharacterOfPosition(value.start) : undefined;
    return { code: value.code, category: ts.DiagnosticCategory[value.category], file: value.file?.fileName ?? null, start: value.start ?? null, length: value.length ?? null, ...(point ? { line: point.line + 1, column: point.character + 1 } : {}), message: ts.flattenDiagnosticMessageText(value.messageText, '\n') };
  };
  // Cache only unchanged declaration files, keyed by bytes as well as path.
  // Adopter code is re-read for every program; an edited dependency must never
  // be mistaken for the clean baseline under which a mutant was assessed.
  const declarations = new Map();
  function program(overlay) {
    const host = ts.createCompilerHost(parsed.options);
    const getSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (name, language, onError, fresh) => {
      if (overlay && resolve(name) === overlay.file) return ts.createSourceFile(name, overlay.text, language, true);
      if (!name.endsWith('.d.ts')) return getSourceFile(name, language, onError, fresh);
      const text = host.readFile(name);
      if (text === undefined) return getSourceFile(name, language, onError, fresh);
      const key = digest(text), kept = declarations.get(name);
      if (kept?.key === key) return kept.source;
      const source = ts.createSourceFile(name, text, language, true);
      declarations.set(name, { key, source }); return source;
    };
    return ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options, host });
  }
  try {
    root = realpathSync(resolve(projectRoot));
    config = resolve(root, tsconfigPath);
    ts = suppliedTs ?? createRequire(resolve(root, 'package.json'))('typescript');
    const configRead = name => { const text = ts.sys.readFile(name); configurationInputs.set(resolve(name), text === undefined ? null : digest(text)); return text; };
    const loaded = ts.readConfigFile(config, configRead);
    if (loaded.error) initialization = evidence([diagnostic(loaded.error)], { reason: 'configuration unavailable' });
    else {
      parsed = ts.parseJsonConfigFileContent(loaded.config, { ...ts.sys, readFile: configRead }, dirname(config), undefined, config);
      if (parsed.errors.length) initialization = evidence(parsed.errors.map(diagnostic), { reason: 'configuration invalid' });
      else if (parsed.projectReferences?.length) initialization = evidence([], { reason: 'project references require a solution-build validator' });
      else {
        baseline = program();
        const diagnostics = ts.getPreEmitDiagnostics(baseline);
        baselineClean = diagnostics.length === 0;
        if (diagnostics.length) initialization = evidence(diagnostics.map(diagnostic), { reason: 'baseline is not clean' });
        baselineInputs = baseline.getSourceFiles().map(file => [file.fileName, digest(file.text)]);
      }
    }
  } catch (error) { initialization = evidence([], { reason: String(error?.message ?? error) }); }

  return { validate(mutant) {
    if (initialization) return { status: 'unresolved', evidence: initialization };
    let text, changed;
    try {
      const file = realpathSync(isAbsolute(mutant.source) ? mutant.source : resolve(root, mutant.source));
      const within = relative(root, file);
      if (within === '..' || within.startsWith('..' + sep) || isAbsolute(within) || !baseline.getSourceFile(file)) return { status: 'unresolved', evidence: evidence([], { reason: 'source is outside the configured project' }) };
      text = readFileSync(file, 'utf8');
      for (const [name, hash] of configurationInputs) { const value = ts.sys.readFile(name); if ((value === undefined ? null : digest(value)) !== hash) return { status: 'unresolved', evidence: evidence([], { sourceHash: digest(text), reason: 'configuration changed since baseline' }) }; }
      const currentRoots = ts.parseJsonConfigFileContent(ts.readConfigFile(config, ts.sys.readFile).config, ts.sys, dirname(config), undefined, config);
      if (currentRoots.errors.length || JSON.stringify(currentRoots.fileNames) !== JSON.stringify(parsed.fileNames)) return { status: 'unresolved', evidence: evidence([], { sourceHash: digest(text), reason: 'project files changed since baseline' }) };
      for (const [name, hash] of baselineInputs) if (digest(readFileSync(name, 'utf8')) !== hash) return { status: 'unresolved', evidence: evidence([], { sourceHash: digest(text), reason: 'project changed since baseline' }) };
      changed = materialize(ts, file, text, mutant);
      if (changed === undefined || changed === text) return { status: 'unresolved', evidence: evidence([], { sourceHash: digest(text), reason: 'unsupported or mismatched mutation' }) };
      const diagnostics = ts.getPreEmitDiagnostics(program({ file, text: changed })).map(diagnostic);
      return { status: diagnostics.length ? 'compile-invalid' : 'valid', evidence: evidence(diagnostics, { sourceHash: digest(text), mutatedHash: digest(changed) }) };
    } catch (error) { return { status: 'unresolved', evidence: evidence([], { sourceHash: text === undefined ? null : digest(text), mutatedHash: changed === undefined ? null : digest(changed), reason: String(error?.message ?? error) }) }; }
  } };
}
