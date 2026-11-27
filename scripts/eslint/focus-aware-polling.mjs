import ts from 'typescript';

const unknown = Symbol('unresolved configuration');
const pollingFields = ['refetchInterval', 'refetchOnWindowFocus', 'refetchIntervalInBackground'];
const configurationFields = new Set([...pollingFields, 'queryClient', 'defaultOptions', 'queries']);
const unknownPolling = () => pollingFields.map(name => [name, unknown]);
const unknownConfiguration = () => [...configurationFields].map(name => [name, unknown]);
const unwrap = node => {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node))) node = node.expression;
  return node;
};

/** Resolve configuration data, never execute application code. Later spreads
 * and properties win, just as they do at the collection's receiving call. */
export default {
  meta: { type: 'problem', schema: [], messages: {
    focus: 'Polling collections must refresh on focus (refetchOnWindowFocus: true or "always") and must not enable refetchIntervalInBackground. Make shared defaults and overrides statically verifiable.',
  } },
  create(context) {
    return { Program() {
      const text = context.sourceCode.text;
      const filename = context.filename;
      const options = { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX, skipLibCheck: true };
      const host = ts.createCompilerHost(options), original = host.getSourceFile.bind(host);
      host.getSourceFile = (path, language, ...args) => path === filename ? ts.createSourceFile(path, text, language, true) : original(path, language, ...args);
      const program = context.sourceCode.parserServices.program ?? ts.createProgram([filename], options, host);
      const checker = program.getTypeChecker(), file = program.getSourceFile(filename);
      function declaration(node) {
        let symbol = checker.getSymbolAtLocation(node);
        if (symbol?.valueDeclaration && ts.isShorthandPropertyAssignment(symbol.valueDeclaration)) symbol = checker.getShorthandAssignmentValueSymbol(symbol.valueDeclaration);
        if (symbol?.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
        return symbol?.valueDeclaration;
      }
      function value(node, seen = new Set(), bindings = new Map()) {
        node = unwrap(node);
        if (!node || seen.has(node)) return [unknown];
        if (bindings.has(node)) return bindings.get(node);
        seen = new Set([...seen, node]);
        if (ts.isConditionalExpression(node)) return [...value(node.whenTrue, seen, bindings), ...value(node.whenFalse, seen, bindings)];
        if (ts.isNumericLiteral(node)) return [Number(node.text)];
        if (ts.isStringLiteralLike(node)) return [node.text];
        if (node.kind === ts.SyntaxKind.TrueKeyword) return [true];
        if (node.kind === ts.SyntaxKind.FalseKeyword) return [false];
        if (node.kind === ts.SyntaxKind.NullKeyword) return [null];
        if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
          if (node.getText() === 'undefined') return [undefined];
          const declared = declaration(ts.isPropertyAccessExpression(node) ? node.name : node);
          if (bindings.has(declared)) return bindings.get(declared);
          if (declared && 'initializer' in declared) return value(declared.initializer, seen, bindings);
          if (ts.isPropertyAccessExpression(node)) return value(node.expression, seen, bindings).map(object => object instanceof Map ? object.get(node.name.text) : unknown);
        }
        if (ts.isObjectLiteralExpression(node)) {
          let objects = [new Map()];
          for (const property of node.properties) {
            if (ts.isSpreadAssignment(property)) {
              objects = objects.flatMap(object => value(property.expression, seen, bindings).map(spread => new Map([...object, ...(spread instanceof Map ? spread : unknownConfiguration())])));
            } else {
              const name = property.name && (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) ? property.name.text : '*';
              if (name !== '*' && !configurationFields.has(name)) continue;
              const expression = ts.isPropertyAssignment(property) ? property.initializer : ts.isShorthandPropertyAssignment(property) ? property.name : undefined;
              objects = objects.flatMap(object => value(expression, seen, bindings).map(entry => new Map([...object, ...(name === '*' ? unknownConfiguration() : [[name, entry]])])));
            }
          }
          return objects;
        }
        if (ts.isNewExpression(node) && isPackageValue(node.expression, 'QueryClient', '@tanstack/query-core')) {
          if (!node.arguments?.length) return [new Map()];
          return value(node.arguments[0], seen, bindings).map(config => {
            if (!(config instanceof Map)) return unknown;
            const defaults = config.get('defaultOptions');
            if (defaults == null) return new Map();
            if (!(defaults instanceof Map)) return unknown;
            const queries = defaults.get('queries');
            return queries == null ? new Map() : queries;
          });
        }
        if (ts.isCallExpression(node)) {
          const fn = declaration(node.expression);
          const callable = fn && ('initializer' in fn ? unwrap(fn.initializer) : fn);
          if (callable && (ts.isFunctionDeclaration(callable) || ts.isArrowFunction(callable) || ts.isFunctionExpression(callable))) {
            const scope = new Map(bindings);
            callable.parameters.forEach((parameter, index) => scope.set(parameter, value(node.arguments[index] ?? parameter.initializer, seen, bindings)));
            if (callable.body && !ts.isBlock(callable.body)) return value(callable.body, seen, scope);
            const returns = [];
            const collect = child => { if (ts.isReturnStatement(child)) returns.push(...value(child.expression, seen, scope)); else if (!ts.isFunctionLike(child)) ts.forEachChild(child, collect); };
            if (callable.body) ts.forEachChild(callable.body, collect);
            if (returns.length) return returns;
          }
        }
        return [unknown];
      }
      function isPackageValue(expression, exported, packageName, seen = new Set()) {
        expression = unwrap(expression);
        if (!expression || seen.has(expression)) return false;
        seen = new Set([...seen, expression]);
        const name = ts.isPropertyAccessExpression(expression) ? expression.name : expression;
        const declared = declaration(name);
        if (declared?.name?.getText() === exported && declared.getSourceFile().fileName.includes('/' + packageName + '/')) return true;
        return !!declared && ts.isVariableDeclaration(declared) && isPackageValue(declared.initializer, exported, packageName, seen);
      }
      function visit(node) {
        if (ts.isCallExpression(node) && isPackageValue(node.expression, 'queryCollectionOptions', '@tanstack/query-db-collection')) {
          const invalid = value(node.arguments[0]).some(config => {
            if (!(config instanceof Map)) return true;
            const defaults = config.has('queryClient') ? config.get('queryClient') : new Map();
            const effective = new Map([...(defaults instanceof Map ? defaults : unknownPolling()), ...config]);
            const interval = effective.get('refetchInterval');
            if (effective.get('refetchIntervalInBackground') !== undefined && effective.get('refetchIntervalInBackground') !== false) return true;
            if (interval === undefined || interval === false || interval === 0) return false;
            return ![true, 'always'].includes(effective.get('refetchOnWindowFocus'));
          });
          if (invalid) { const start = file.getLineAndCharacterOfPosition(node.getStart(file)); context.report({ loc: { line: start.line + 1, column: start.character }, messageId: 'focus' }); }
        }
        ts.forEachChild(node, visit);
      }
      if (file) visit(file);
    } };
  },
};
