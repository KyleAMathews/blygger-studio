import { env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { measureD1 } from '../test-oracles/d1-work.ts';

it('counts native index and trigger writes, while a batch is one binding call', async () => {
  await env.DB.exec('CREATE TABLE meter_rows(id INTEGER PRIMARY KEY,value INTEGER); CREATE TABLE meter_trigger(value INTEGER); INSERT INTO meter_trigger VALUES(0); CREATE INDEX meter_value ON meter_rows(value);');
  await env.DB.exec('CREATE TRIGGER meter_insert AFTER INSERT ON meter_rows BEGIN UPDATE meter_trigger SET value=value+1; END;');
  const meter = measureD1(env.DB);
  const results = await meter.db.batch([
    meter.db.prepare('INSERT INTO meter_rows VALUES(1,10) RETURNING value'),
    meter.db.prepare('SELECT value FROM meter_trigger'),
  ]);
  expect(meter.totals).toEqual({ calls: 1, returned: 2, read: results.reduce((n, r) => n + r.meta.rows_read, 0), written: results.reduce((n, r) => n + r.meta.rows_written, 0) });
  // One insert plus its index and triggered write must exceed the single row
  // visible to RETURNING. This is local D1's metric, not a billing inference.
  expect(meter.totals.written).toBeGreaterThan(1);
  expect(results[1].results).toEqual([{ value: 1 }]);
  meter.reset();
  expect(await meter.db.prepare('SELECT value FROM meter_rows').first('value')).toBe(10);
  expect(meter.totals.calls).toBe(1);
  expect(meter.totals.read).toBeGreaterThan(0);
  expect(await meter.db.prepare('SELECT id,value FROM meter_rows').raw()).toEqual([[1,10]]);
  expect(meter.totals.calls).toBe(2);
  expect(meter.statements.map(row => row.returned)).toEqual([1,1]);
  meter.reset();
  await meter.db.exec('UPDATE meter_rows SET value=value+1;\nUPDATE meter_rows SET value=value+1;');
  expect(meter.totals.calls).toBe(1);
  // exec omits native index/read metadata; this is a write lower bound only.
  expect(meter.totals.written).toBeGreaterThanOrEqual(2);
});


it('observes UTF-8 value bytes and parameter counts at native bind calls', async () => {
  const meter = measureD1(env.DB);
  const result = await meter.db.prepare('SELECT ? AS first, ? AS second').bind('😀', 'é').all();
  expect(result.results).toEqual([{ first: '😀', second: 'é' }]);
  expect(meter.bindings).toEqual({ maxStringBytes: 4, maxParameters: 2 });
  meter.reset();
  expect(meter.bindings).toEqual({ maxStringBytes: 0, maxParameters: 0 });
});
