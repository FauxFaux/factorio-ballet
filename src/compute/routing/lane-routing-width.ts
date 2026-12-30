import widths from '../../assets/lane-routing-widths.json';
import type { LaneRoutingEntity, LaneRoutingState } from './lane-routing.ts';

const lookup: Record<string, number> = widths;

/** Slots are numbered from the spare routing row outwards, two per belt.
 * Each pair describes the same continuing lane at the two interfaces. */
export function laneRoutingCase(moves: readonly { from: number; to: number }[]) {
  if (moves.length > 5 || moves.some(({ from, to }) => from < 0 || from >= 6 || to < 0 || to >= 6))
    return undefined;
  const input = Array<string>(6).fill('_');
  const output = Array<string>(6).fill('_');
  for (const [index, { from, to }] of moves.toSorted((a, b) => a.from - b.from).entries()) {
    if (input[from] !== '_' || output[to] !== '_') return undefined;
    const label = 'ABCDE'[index];
    input[from] = label;
    output[to] = label;
  }
  const width = lookup[input.join('') + '/' + output.join('')];
  if (width === undefined) return undefined;
  return { input, output, width };
}

export function laneRoutingWidth(
  moves: readonly { from: number; to: number }[],
): number | undefined {
  if (moves.every(({ from, to }) => from === to)) return 0;
  return laneRoutingCase(moves)?.width;
}

/** Recreate the normalized interfaces used by the lookup's solver. */
export function laneRoutingCaseBoard(
  routing: NonNullable<ReturnType<typeof laneRoutingCase>>,
): Required<LaneRoutingState> {
  const { input, output, width } = routing;
  const entities: LaneRoutingEntity[] = [];
  for (const [kind, slots, x] of [
    ['source', input, -1],
    ['sink', output, width],
  ] as const) {
    for (let row = 0; row < 3; row++) {
      const left = slots[2 * row].replace('_', '');
      const right = slots[2 * row + 1].replace('_', '');
      if (left || right)
        entities.push({ kind, x, y: row + 1, direction: 4, items: { left, right } });
    }
  }
  return { width, height: 4, undergroundReach: 4, entities };
}

/** Example moving cuts at the median and maximum lookup width for each lane count. */
export function laneRoutingExamples() {
  const groups = Array.from({ length: 5 }, () => [] as { key: string; width: number }[]);
  for (const [key, width] of Object.entries(lookup)) {
    if (!width) continue;
    const count = key.split('/')[0].replaceAll('_', '').length;
    groups[count - 1].push({ key, width });
  }
  return groups.flatMap((group, index) => {
    group.sort((a, b) => a.width - b.width || a.key.localeCompare(b.key));
    return (['median', 'maximum'] as const).map((kind) => {
      const target =
        group[kind === 'median' ? Math.floor(group.length / 2) : group.length - 1].width;
      const { key, width } = group.find((entry) => entry.width === target)!;
      const [input, output] = key.split('/');
      return {
        id: `${index + 1}-${kind}`,
        lanes: index + 1,
        kind,
        routing: { input: [...input], output: [...output], width },
      };
    });
  });
}
