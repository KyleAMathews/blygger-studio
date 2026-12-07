import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

type Partition = { id: string; files: string[] };
// Shard counts affect assignment. Each registration keeps its name and seed.
const timings: Record<string, { seconds: number; shards?: number }> = {
  mixed: { seconds: 410, shards: 15 },
  receivers: { seconds: 355, shards: 4 },
  interactions: { seconds: 360, shards: 3 },
  session: { seconds: 295, shards: 3 },
  workflows: { seconds: 430, shards: 3 },
  'held-newline': { seconds: 465, shards: 3 },
  'newline-history': { seconds: 420, shards: 2 },
  navigation: { seconds: 200, shards: 3 },
  'bracket-receiver': { seconds: 205 },
  'code-block': { seconds: 235 },
  draft: { seconds: 35 },
  'escape-layers': { seconds: 315 },
  inline: { seconds: 120 },
  keyboard: { seconds: 235 },
  'line-break': { seconds: 105 },
  links: { seconds: 135 },
  list: { seconds: 220 },
  'valid-input': { seconds: 60 },
};
// The fixed histories make some partitions of the same suite cost more.
// Use both-pass receipts from Check runs 47938988633 and 47942034494.
const partitionTimings: Record<string, number> = {
  'mixed-2': 330,
  'mixed-3': 330,
  'mixed-4': 300,
  'mixed-5': 325,
  'workflows-1': 525,
  'held-newline-3': 305,
};
export const fileId = (file: string) => file.replace(/^test-ui\/editor-/, '').replace(/\.oracle\.test\.ts$/, '');
export const shardCount = (file: string) => timings[fileId(file)]?.shards ?? 1;
const partitionSeconds = (part: Partition) => partitionTimings[part.id] ?? timings[fileId(part.files[0]!)]?.seconds ?? 300;
const matrixJob = (first: readonly string[], companion: readonly string[] = []) => ({
  id: first[0]!, companion: companion[0] ?? '', followup: first[1] ?? '', companionFollowup: companion[1] ?? '',
});

export function groupBaselinePartitions(parts: readonly Partition[], compact = false) {
  if (compact) {
    // Generate the compact matrix with formatting-baseline-optimize.py.
    const schedule = resolve(dirname(fileURLToPath(import.meta.url)), 'formatting-baseline-compact.json');
    const groups = JSON.parse(readFileSync(schedule, 'utf8')) as ReturnType<typeof matrixJob>[];
    const assigned = groups.flatMap(group => Object.values(group)).filter(Boolean);
    const expected = new Set(parts.map(part => part.id));
    // Use the measured layout only for its complete roster. A new or removed
    // partition falls through to the same packing used for other inventories.
    if (assigned.length === parts.length && new Set(assigned).size === parts.length &&
        assigned.every(id => expected.has(id))) return groups;
  }
  // Pack by duration and queue the longest groups first. A daily Check uses
  // fewer two-lane runners than a release fallback.
  const runners = Math.max(1, compact ? Math.ceil(parts.length / 3) : Math.round(parts.length * 3 / 8));
  const lanes = Array.from({ length: runners * 2 }, () => ({ parts: [] as string[], seconds: 0 }));
  for (const part of [...parts].sort((left, right) => partitionSeconds(right) - partitionSeconds(left))) {
    const lane = lanes.filter(current => current.parts.length < 2)
      .reduce((least, current) => current.seconds < least.seconds ? current : least);
    lane.parts.push(part.id);
    lane.seconds += partitionSeconds(part);
  }
  // Pair lanes of similar length to minimize the time a runner sits half idle.
  const active = lanes.filter(lane => lane.parts.length).sort((left, right) => right.seconds - left.seconds);
  const groups = [];
  for (let index = 0; index < active.length; index += 2) {
    groups.push(matrixJob(active[index]!.parts, active[index + 1]?.parts));
  }
  return groups;
}

// The planner still checks the registry and collects the full test roster.
export function baselineFiles(root: string) {
  return readdirSync(resolve(root, 'test-ui')).filter(file => /^editor-.*\.oracle\.test\.ts$/.test(file)).map(file => 'test-ui/' + file).sort();
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const output = process.env.GITHUB_OUTPUT;
  if (!output) throw new Error('Schedule command requires GitHub output ownership');
  const partitions = baselineFiles(process.cwd()).flatMap(file =>
    Array.from({ length: shardCount(file) }, (_, shard) => ({
      id: shardCount(file) === 1 ? fileId(file) : `${fileId(file)}-${shard + 1}`,
      files: [file],
    })),
  );
  const include = groupBaselinePartitions(partitions, process.env.FORMATTING_COMPACT === 'true');
  writeFileSync(output, 'matrix=' + JSON.stringify({ include }) + '\n', { flag: 'a' });
}
