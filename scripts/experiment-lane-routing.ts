import { writeFileSync } from 'node:fs';
import { solveLaneRouting } from '../src/compute/routing/lane-routing-solver.ts';
import type { LaneRoutingEntity } from '../src/compute/routing/lane-routing.ts';

// Each string describes consecutive rows; dots are absent interfaces, underscores empty lanes.
const cases = [
  ['single-straight', 'A_ .. ..', 'A_ .. ..'],
  ['single-flip', 'A_ .. ..', '_A .. ..'],
  ['single-shift', 'A_ .. ..', '.. .. A_'],
  ['single-shift-flip', 'A_ .. ..', '.. .. _A'],
  ['merge-adjacent', 'A_ B_ ..', 'AB .. ..'],
  ['merge-gap', 'A_ .. B_', 'AB .. ..'],
  ['merge-wide-gap', 'A_ .. .. .. B_', 'AB .. .. .. ..'],
  ['merge-reversed', 'A_ .. B_', 'BA .. ..'],
  ['merge-opposite-lanes', 'A_ .. _B', 'AB .. ..'],
  ['merge-middle', 'A_ .. B_', '.. AB ..'],
  ['swap-rows', 'A_ .. B_', 'B_ .. A_'],
  ['swap-rows-and-lanes', 'A_ .. B_', '_B .. _A'],
  ['two-flips', 'A_ .. B_', '_A .. _B'],
  ['swap-packed', 'AB .. ..', 'BA .. ..'],
  ['split', 'AB .. ..', 'A_ .. B_'],
  ['three', 'A_ B_ C_ ..', 'CA .. B_ ..'],
  ['four', 'AB .. CD .. ..', '.. BC .. AD ..'],
  ['five', 'AB .. CD .. E_', 'EA .. BC .. D_'],
  ['six', 'AB .. CD .. EF', 'AD .. BE .. CF'],
];

const results = [];
for (const [name, input, output] of cases) {
  const width = 8;
  const height = input.split(' ').length;
  const endpoints = (rows: string, kind: 'source' | 'sink', x: number): LaneRoutingEntity[] =>
    rows.split(' ').flatMap((pair, y) =>
      pair === '..'
        ? []
        : [
            {
              kind,
              x,
              y,
              direction: 4,
              items: { left: pair[0].replace('_', ''), right: pair[1].replace('_', '') },
            },
          ],
    );
  const state = {
    width,
    height,
    undergroundReach: 4,
    entities: [...endpoints(input, 'source', -1), ...endpoints(output, 'sink', width)],
  };
  const started = performance.now();
  const deadline = started + 30_000;
  const attempts = [];
  for (let candidate = 1; candidate <= width && performance.now() < deadline; candidate++) {
    const board = {
      ...state,
      width: candidate,
      entities: state.entities.map((e) => (e.kind === 'sink' ? { ...e, x: candidate } : e)),
    };
    const result = await solveLaneRouting(board, {
      fixedWidth: true,
      secondsPerWidth: Math.min(5, (deadline - performance.now()) / 1000),
    });
    attempts.push({ width: candidate, status: result.status });
    if ('layout' in result) {
      results.push({
        name,
        input,
        output,
        attempts,
        elapsedSeconds: (performance.now() - started) / 1000,
        ...result,
        minimumWidthProven: attempts.slice(0, -1).every((a) => a.status === 'infeasible'),
      });
      break;
    }
  }
  if (results.at(-1)?.name !== name)
    results.push({
      name,
      input,
      output,
      attempts,
      elapsedSeconds: (performance.now() - started) / 1000,
    });
  writeFileSync('docs/lane-routing-results.json', JSON.stringify(results, null, 2) + '\n');
  console.log(name, attempts);
}
