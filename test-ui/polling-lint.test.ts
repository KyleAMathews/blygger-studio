import { expect, it } from 'vitest';
import { ESLint } from 'eslint';
import parser from '@typescript-eslint/parser';
// @ts-expect-error The repository-local ESLint rule is JavaScript.
import rule from '../scripts/eslint/focus-aware-polling.mjs';
import { resolve } from 'node:path';

const lint = new ESLint({ overrideConfigFile: true, overrideConfig: [{
  files: ['**/*.ts'], languageOptions: { parser },
  plugins: { studio: { rules: { polling: rule } } }, rules: { 'studio/polling': 'error' },
}] });
const imports = `import { queryCollectionOptions as options } from '@tanstack/query-db-collection';
import { QueryClient } from '@tanstack/query-core';
import { collectionPollingOptions, collectionRefreshOptions } from '../src/ui/query-client.ts';\n`;
const valid = [
  'const client = new QueryClient(); options({ ...collectionPollingOptions, queryClient: client });',
  'function rows(defaults: any) { const client = new QueryClient({ defaultOptions: defaults }); return options({ ...collectionPollingOptions, queryClient: client, refetchIntervalInBackground: false }); }',
  'import { QueryClient as Client } from "@tanstack/query-core"; const client = new Client({ defaultOptions: { queries: { refetchOnWindowFocus: "always" } } }); options({ queryClient: client, refetchInterval: 10 });',
  'options({ refetchInterval: false });',
  'options({ refetchInterval: 0 });',
  'options({ queryKey: ["once"] });',
  'options({ ...collectionPollingOptions });',
  'options({ ...collectionRefreshOptions });',
  'options({ refetchInterval: 10, refetchOnWindowFocus: "always" });',
  'options({ refetchInterval: () => 10, refetchOnWindowFocus: true, refetchIntervalInBackground: false });',
  'options({ ...collectionPollingOptions, refetchIntervalInBackground: false });',
  'const client = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: "always" } } }); options({ queryClient: client, refetchInterval: 10 });',
  'function rows() { return options({ ...collectionPollingOptions }); }',
  'const defaults = { refetchOnWindowFocus: "always" } as const; const make = () => ({ ...defaults, refetchInterval: 10 }); options(make());',
  'const make = (interval: number) => ({ ...collectionPollingOptions, refetchInterval: interval }); options(make(10));',
  'options(Math.random() ? collectionPollingOptions : collectionRefreshOptions);',
  'const client = new QueryClient({ defaultOptions: { queries: { refetchIntervalInBackground: true } } }); options({ ...collectionPollingOptions, queryClient: client, refetchIntervalInBackground: false });',
  'function rows(overrides: object) { return options({ ...overrides, refetchInterval: 10, refetchOnWindowFocus: "always", refetchIntervalInBackground: false }); }',
];
const invalid = [
  'function rows(defaults: any) { const client = new QueryClient({ defaultOptions: defaults }); return options({ ...collectionPollingOptions, queryClient: client }); }',
  'function rows(defaults: any) { const client = new QueryClient({ ...defaults }); return options({ ...collectionPollingOptions, queryClient: client }); }',
  'function rows(defaults: any) { const client = new QueryClient({ defaultOptions: { ...defaults } }); return options({ ...collectionPollingOptions, queryClient: client }); }',
  'import { QueryClient as Client } from "@tanstack/query-core"; const client = new Client({ defaultOptions: { queries: { refetchIntervalInBackground: true } } }); options({ ...collectionPollingOptions, queryClient: client });',
  'options({ refetchInterval: 10 });',
  'options({ ...collectionPollingOptions, refetchOnWindowFocus: false });',
  'options({ ...collectionPollingOptions, refetchIntervalInBackground: true });',
  'options({ refetchIntervalInBackground: true });',
  'const defaults = { refetchOnWindowFocus: false }; options({ ...collectionPollingOptions, ...defaults });',
  'const client = new QueryClient({ defaultOptions: { queries: { refetchIntervalInBackground: true } } }); options({ ...collectionPollingOptions, queryClient: client });',
  'function rows(overrides: object) { return options({ ...collectionPollingOptions, ...overrides }); }',
  'function rows() { return options({ refetchInterval: 10, refetchOnWindowFocus: false }); }',
  'options(Math.random() ? collectionPollingOptions : { refetchInterval: 10 });',
  'const factory = options; factory({ refetchInterval: 10 });',
  'import * as queries from "@tanstack/query-db-collection"; queries.queryCollectionOptions({ refetchInterval: 10 });',
  'const off = true; options({ ...collectionPollingOptions, refetchIntervalInBackground: off });',
];
for (const code of valid) it('accepts ' + code, async () => {
  const [result] = await lint.lintText(imports + code, { filePath: resolve('test-ui/polling-lint-fixture.ts') });
  expect(result.messages).toEqual([]);
});
for (const code of invalid) it('rejects ' + code, async () => {
  const [result] = await lint.lintText(imports + code, { filePath: resolve('test-ui/polling-lint-fixture.ts') });
  expect(result.messages.map(message => message.ruleId)).toEqual(['studio/polling']);
});
