/** Keep compiler work off the runner's event loop and its Miniflare RPC. */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const kind = 'oracle-mutation-type-validator';

// This module is both the facade and its thread entry. The project compiler
// is loaded only here, inside the thread, by the unchanged synchronous helper.
if (!isMainThread && workerData?.kind === kind) {
  const { createMutationTypeValidator } = await import(workerData.helperModule);
  const validator = createMutationTypeValidator({ projectRoot: workerData.projectRoot, tsconfigPath: workerData.tsconfigPath });
  parentPort.on('message', ({ id, mutant }) => {
    try { parentPort.postMessage({ id, result: validator.validate(mutant) }); }
    catch (error) { parentPort.postMessage({ id, error: String(error?.message ?? error) }); }
  });
}

/** One thread and one compiler baseline per session; close before runner exit. */
export function createAsyncMutationTypeValidator({ projectRoot, tsconfigPath = 'tsconfig.json' }) {
  const pending = new Map();
  let worker, failure, closed = false, nextId = 0, closing;
  let config = null;
  try { config = resolve(projectRoot, tsconfigPath); } catch { /* Evidence stays unavailable. */ }
  const unresolved = reason => ({ status: 'unresolved', evidence: { baselineClean: false, compilerVersion: null, config, sourceHash: null, mutatedHash: null, diagnostics: [], reason } });
  const settle = (id, value) => {
    const accept = pending.get(id);
    if (!accept) return;
    pending.delete(id);
    accept(value);
    if (!pending.size) worker?.unref();
  };
  const drain = reason => {
    for (const id of [...pending.keys()]) settle(id, unresolved(reason));
  };
  const failed = reason => {
    failure ??= reason;
    drain(failure);
    // An error generally exits the thread, but explicitly terminate one that
    // sent malformed data or whose message handling failed without exiting.
    void worker?.terminate().catch(() => {});
  };
  try {
    const installed = new URL('./mutant-types.mjs', import.meta.url);
    const helperModule = existsSync(fileURLToPath(installed)) ? installed.href : new URL('../oracle-mutant-types.mjs', import.meta.url).href;
    worker = new Worker(new URL(import.meta.url), { workerData: { kind, helperModule, projectRoot, tsconfigPath } });
    worker.on('message', message => {
      if (!message || !pending.has(message.id)) {
        if (pending.size && !closed) failed('Compiler worker returned an unknown request ID');
        return;
      }
      const result = message.result;
      if (message.error) settle(message.id, unresolved('Compiler worker validation failed: ' + message.error));
      else if (result && ['valid', 'compile-invalid', 'unresolved'].includes(result.status) && result.evidence && Array.isArray(result.evidence.diagnostics)) settle(message.id, result);
      else failed('Compiler worker returned malformed evidence');
    });
    worker.on('error', error => failed('Compiler worker error: ' + error.message));
    worker.on('exit', code => {
      failure ??= closed ? 'Compiler worker closed' : 'Compiler worker exited with code ' + code;
      drain(failure);
    });
    worker.unref();
  } catch (error) { failure = 'Compiler worker unavailable: ' + String(error?.message ?? error); }

  return {
    validate(mutant) {
      if (closed || failure || !worker) return Promise.resolve(unresolved(closed ? 'Compiler validator is closed' : failure ?? 'Compiler worker unavailable'));
      return new Promise(accept => {
        const id = ++nextId;
        pending.set(id, accept);
        worker.ref();
        try { worker.postMessage({ id, mutant }); }
        catch (error) { settle(id, unresolved('Cannot send compiler validation: ' + String(error?.message ?? error))); }
      });
    },
    close() {
      if (!closing) {
        closed = true;
        drain('Compiler validator closed before validation completed');
        worker?.ref();
        closing = worker ? worker.terminate().then(() => {}, () => {}) : Promise.resolve();
      }
      return closing;
    },
  };
}
