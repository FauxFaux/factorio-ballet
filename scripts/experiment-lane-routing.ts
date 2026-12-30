import { readFileSync, writeFileSync } from 'node:fs';
import { solveLaneRouting } from '../src/compute/routing/lane-routing-solver.ts';
import type { LaneRoutingEntity } from '../src/compute/routing/lane-routing.ts';

// Keep the interfaces on rows 1–3 at every height; other rows are available for routing.
const slots = 6;
const empty = '_';
const labels = 'ABCDE';
const expectedCombinations = 12_606;
const height = Number(process.env.LANE_ROUTING_HEIGHT ?? 4);
if (![4, 5, 6].includes(height)) throw new Error('Expected height 4, 5 or 6.');
const suffix = height === 4 ? '' : '-h' + height;
const file = 'src/assets/lane-routing-widths' + suffix + '.json';
const cacheFile = 'docs/lane-routing-primitives' + suffix + '.json';
const inheritedFile =
  height === 4
    ? undefined
    : 'src/assets/lane-routing-widths' + (height === 5 ? '' : '-h5') + '.json';
const inheritedBounds: Record<string, number> = inheritedFile
  ? JSON.parse(readFileSync(inheritedFile, 'utf8'))
  : {};

function normalize(input: string, output: string) {
  const names = [...input].filter((item) => item !== empty);
  return [...output].map((item) => (item === empty ? empty : labels[names.indexOf(item)])).join('');
}

/** At height five, reflection through the middle row swaps both belt rows
 * and lanes. Reassign item names to preserve source-slot normalization. */
function reflectedKey(key: string) {
  const [input, output] = key.split('/').map((slots) => [...slots].reverse().join(''));
  return normalize(input, input) + '/' + normalize(input, output);
}

if (height === 5) {
  for (const [key, width] of Object.entries(inheritedBounds)) {
    inheritedBounds[key] = Math.min(width, inheritedBounds[reflectedKey(key)]);
  }
}

function endpoints(lanes: string, kind: 'source' | 'sink', x: number): LaneRoutingEntity[] {
  return Array.from({ length: 3 }, (_, row): LaneRoutingEntity => {
    const [left, right] = lanes.slice(row * 2, row * 2 + 2);
    return {
      kind,
      x,
      y: row + 1,
      direction: 4,
      items: {
        left: left === empty ? '' : left,
        right: right === empty ? '' : right,
      },
    };
  }).filter((e) => (e.kind === 'source' || e.kind === 'sink') && (e.items.left || e.items.right));
}

const inputs = Array.from({ length: (1 << slots) - 2 }, (_, index) => {
  const mask = index + 1;
  let next = 0;
  return Array.from({ length: slots }, (_, i) => (mask & (1 << i) ? labels[next++] : empty)).join(
    '',
  );
});

const primitives: Record<string, number> = {};
try {
  Object.assign(primitives, JSON.parse(readFileSync(cacheFile, 'utf8')));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}

const tasks: [string, string][] = [];
for (const input of inputs) {
  for (let a = 0; a < slots; a++) {
    for (let b = a + 1; b < slots; b++) {
      if (input[a] === input[b]) continue;
      // Adjacent slots suffice to connect the permutation graph. Include long
      // jumps for sparse configurations and whole-belt movements below.
      if (b !== a + 1 && input.replaceAll(empty, '').length > 2) continue;
      const output = [...input];
      [output[a], output[b]] = [output[b], output[a]];
      tasks.push([input, output.join('')]);
    }
  }
  for (let a = 0; a < slots - 2; a += 2) {
    const output =
      input.slice(0, a) + input.slice(a + 2, a + 4) + input.slice(a, a + 2) + input.slice(a + 4);
    if (input !== output) tasks.push([input, output]);
  }
}

// Without arguments, rebuild from the cache and solve any missing elementary
// transitions. LANE_ROUTING_REFINE=1 tries direct widths up to four, and
// LANE_ROUTING_REFINE=deep spends longer on difficult, small permutations.
// LANE_ROUTING_REFINE=sparse spends longer on up to three occupied lanes.
// LANE_ROUTING_HEIGHT=5 or 6 refines the preceding height's upper bounds.
// Optional arguments are a zero-based shard index and shard count. Run with
// 'assemble' and the same count after all shards finish.
const refine = process.env.LANE_ROUTING_REFINE;
const taller = height > 4;
const deep = refine === 'deep';
const sparse = refine === 'sparse';
const tallerRefinement = taller && deep;
const searchBounds: Record<string, number> = tallerRefinement
  ? JSON.parse(readFileSync(file, 'utf8'))
  : inheritedBounds;
if (taller) {
  tasks.length = 0;
  for (const [key, bound] of Object.entries(searchBounds)) {
    if (bound <= 1 || (height === 5 && key > reflectedKey(key))) continue;
    const [input, output] = key.split('/');
    const changes = [...input].filter((item, index) => item !== output[index]).length;
    if (tallerRefinement && !(bound > 3 && (changes <= 3 || (bound > 8 && changes <= 4)))) continue;
    tasks.push([input, output]);
  }
  // Sparse cuts and smaller bounds are cheaper to solve, so run them first.
  tasks.sort(([a, aa], [b, bb]) => searchBounds[a + '/' + aa] - searchBounds[b + '/' + bb]);
} else if (refine) {
  const bounds: Record<string, number> = JSON.parse(readFileSync(file, 'utf8'));
  tasks.length = 0;
  for (const [key, bound] of Object.entries(bounds)) {
    if (bound <= 2) continue;
    const [input, output] = key.split('/');
    const changes = [...input].filter((item, i) => item !== output[i]).length;
    if (deep && !(bound > 4 && (changes <= 3 || (bound > 12 && changes <= 4)))) continue;
    if (sparse && input.replaceAll(empty, '').length > 3) continue;
    tasks.push([input, output]);
  }
  tasks.sort(([a], [b]) => b.split(empty).length - a.split(empty).length);
}
const shard = Number(process.argv[2] ?? 0);
const shards = Number(process.argv[3] ?? 1);
const shardFile =
  shards === 1 ? cacheFile : '/tmp/lane-routing-primitives' + suffix + '-' + shard + '.json';
if (process.argv[2] !== 'assemble') {
  for (const [index, [input, output]] of tasks.entries()) {
    if (index % shards !== shard) continue;
    const key = input + '/' + output;
    if (!tallerRefinement && (primitives[key] || ((!refine || taller) && key in primitives)))
      continue;
    const solve = (width: number, fixedWidth: boolean, secondsPerWidth: number) =>
      solveLaneRouting(
        {
          width,
          height,
          undergroundReach: 4,
          entities: [...endpoints(input, 'source', -1), ...endpoints(output, 'sink', width)],
        },
        { fixedWidth, secondsPerWidth, feasibilityOnly: true },
      );
    if (taller) {
      // The shorter board is a witness for the initial upper bound. Probe
      // smaller widths with a bounded binary search. A timeout merely changes
      // which width gets the next probe; it does not establish infeasibility.
      let upper = searchBounds[key];
      let lower = 0;
      while (lower + 1 < upper) {
        const candidate = Math.floor((lower + upper) / 2);
        const result = await solve(
          candidate,
          true,
          tallerRefinement ? 1.2 : candidate <= 2 ? 0.12 : candidate <= 4 ? 0.22 : 0.35,
        );
        if ('layout' in result) upper = result.layout.width;
        else lower = candidate;
      }
      if (upper < searchBounds[key]) primitives[key] = upper;
      else if (!(key in primitives)) primitives[key] = 0;
    } else {
      const width = deep || sparse ? 6 : refine ? 4 : 8;
      const result = await solve(width, false, deep || sparse ? 0.4 : refine ? 0.08 : 0.35);
      primitives[key] = 'layout' in result ? result.layout.width : 0;
    }
    writeFileSync(shardFile, JSON.stringify(primitives) + '\n');
  }
  if (shards > 1) process.exit(0);
} else {
  for (let i = 0; i < shards; i++) {
    const shard: Record<string, number> = JSON.parse(
      readFileSync('/tmp/lane-routing-primitives' + suffix + '-' + i + '.json', 'utf8'),
    );
    for (const [key, width] of Object.entries(shard)) {
      if (width && (!primitives[key] || width < primitives[key])) primitives[key] = width;
      else if (!(key in primitives)) primitives[key] = 0;
    }
  }
  writeFileSync(
    cacheFile,
    JSON.stringify(Object.fromEntries(Object.entries(primitives).sort()), null, 2) + '\n',
  );
}

if (taller && tasks.some(([input, output]) => !(input + '/' + output in primitives))) {
  throw new Error(
    `Height ${height} is missing direct probe results. Complete all shards before assembling.`,
  );
}

// A straight interface column connects validated routes. Any underground pair
// crossing that column is farther apart than its pair within either route,
// so shortest-first pairing cannot change. Use shortest paths through the
// transitions to obtain feasible upper bounds.
const edges = new Map<string, { output: string; width: number }[]>();
const known = { ...inheritedBounds };
for (const [key, width] of Object.entries(primitives)) {
  if (!width) continue;
  for (const equivalent of height === 5 ? [key, reflectedKey(key)] : [key]) {
    if (known[equivalent] === undefined || width < known[equivalent]) known[equivalent] = width;
  }
}
for (const [key, width] of Object.entries(known)) {
  if (!width) continue;
  const [input, output] = key.split('/');
  const list = edges.get(input) ?? [];
  list.push({ output, width });
  edges.set(input, list);
}
const widths: Record<string, number> = {};
for (const input of inputs) {
  const distances = new Map([[input, -1]]);
  const pending = new Set([input]);
  while (pending.size) {
    const current = [...pending].reduce((a, b) => (distances.get(a)! <= distances.get(b)! ? a : b));
    pending.delete(current);
    const canonical = normalize(current, current);
    const items = [...current].filter((item) => item !== empty);
    for (const edge of edges.get(canonical) ?? []) {
      const output = [...edge.output]
        .map((item) => (item === empty ? empty : items[labels.indexOf(item)]))
        .join('');
      const distance = distances.get(current)! + 1 + edge.width;
      if (distance >= (distances.get(output) ?? Infinity)) continue;
      distances.set(output, distance);
      pending.add(output);
    }
  }
  for (const [output, width] of distances) widths[input + '/' + output] = Math.max(0, width);
}
const count = Object.keys(widths).length;
if (count !== expectedCombinations)
  throw new Error(
    `Only ${count} of ${expectedCombinations} combinations are reachable from the direct routes.`,
  );
writeFileSync(file, JSON.stringify(Object.fromEntries(Object.entries(widths).sort())) + '\n');
console.log('Height', height, 'lookup entries:', count);
