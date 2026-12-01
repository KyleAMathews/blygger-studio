/** Bind stored identity scalars separately: JSON aggregates can exceed D1's
 * value limit even when every stored scalar is valid. All callers use tuples
 * of one to three columns.
 */
export type IdentityTuple = readonly [string] | readonly [string, string] | readonly [string, string, string];

export function tupleChunks(rows: readonly IdentityTuple[]) {
  if (!rows.length) return [];
  // IN matches each tuple once, even when references cross chunk boundaries.
  rows = [...new Map(rows.map(row => [JSON.stringify(row), row])).values()];
  const size = Math.floor(100 / rows[0].length);
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, index) => {
    const chunk = rows.slice(index * size, (index + 1) * size);
    return { sql: `(VALUES ${chunk.map(row => '(' + row.map(() => '?').join(', ') + ')').join(', ')})`, values: chunk.flat() };
  });
}

/** One D1 batch, including when a wide page needs several SQL
 * statements. Callers restore page order from their selected identities.
 */
export async function tupleRead<Row>(db: D1Database, rows: readonly IdentityTuple[], sql: (values: string) => string): Promise<{ results: Row[] }> {
  const chunks = tupleChunks(rows);
  if (!chunks.length) return { results: [] };
  const results = await db.batch<Row>(chunks.map(chunk => db.prepare(sql(chunk.sql)).bind(...chunk.values)));
  return { results: results.flatMap(result => result.results) };
}
