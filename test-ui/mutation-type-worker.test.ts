import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAsyncMutationTypeValidator } from '../scripts/oracle-gaps/mutant-type-worker.mjs';

const mutation = { source: 'input.ts', position: 0, operator: 'field-drop', original: 'name: 1', replacement: '' };
describe('compiler worker protocol', () => {
  it('settles several request IDs with unresolved missing-project evidence', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'compiler-worker-protocol-')));
    const validator = createAsyncMutationTypeValidator({ projectRoot: root, tsconfigPath: 'missing.json' });
    try {
      const results = await Promise.all(Array.from({ length: 3 }, (_, position) => validator.validate({ ...mutation, position })));
      expect(results).toHaveLength(3);
      for (const result of results) {
        expect(result.status).toBe('unresolved');
        expect(result.evidence.config).toBe(join(root, 'missing.json'));
        expect(result.evidence.baselineClean).toBe(false);
      }
    } finally { await validator.close(); rmSync(root, { recursive: true, force: true }); }
  });
  it('settles pending and future requests when closed, and closes idempotently', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'compiler-worker-close-')));
    const validator = createAsyncMutationTypeValidator({ projectRoot: root });
    try {
      const pending = [validator.validate(mutation), validator.validate(mutation)];
      const closing = validator.close();
      expect(validator.close()).toBe(closing);
      for (const result of await Promise.all(pending)) {
        expect(result.status).toBe('unresolved');
        expect(result.evidence.reason).toContain('closed');
      }
      await closing;
      expect((await validator.validate(mutation)).status).toBe('unresolved');
    } finally { await validator.close(); rmSync(root, { recursive: true, force: true }); }
  });
  it('settles an uncloneable request without leaving the worker busy', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'compiler-worker-send-')));
    const validator = createAsyncMutationTypeValidator({ projectRoot: root });
    try {
      const result = await validator.validate({ ...mutation, source: (() => {}) as unknown as string });
      expect(result.status).toBe('unresolved');
      expect(result.evidence.reason).toContain('Cannot send');
      expect((await validator.validate(mutation)).status).toBe('unresolved');
    } finally { await validator.close(); rmSync(root, { recursive: true, force: true }); }
  });
});
