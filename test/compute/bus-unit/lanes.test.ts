import { describe, expect, it } from 'vitest';
import { estimateBus } from '../../../src/compute/bus-unit/lanes.ts';
import type { BusProblem } from '../../../src/compute/bus-unit/search.ts';
import type { ResourceId } from '../../../src/types.ts';

describe('bus lane allocation', () => {
  it('feeds machines from both sides and keeps opposing flows on separate belts', () => {
    const ingredients: ResourceId[] = ['item:a', 'item:b', 'item:c', 'item:d', 'item:e', 'item:f'];
    const problem: BusProblem = {
      counts: [2],
      inputs: [new Map(ingredients.map((id) => [id, 1]))],
      outputs: [new Map([['item:product', 1]])],
      supply: new Map(ingredients.map((id) => [id, 2])),
      returns: new Map([['item:product', 2]]),
      utilizations: [1],
      laneCapacity: 7.5,
    };
    const result = estimateBus(problem, [0, 0], 1, true);

    expect(result.outside).toBe(0);
    expect(result.lanes).toBe(7);
    for (const step of result.steps) {
      expect(step.north.some((lane) => lane.tap === 'input')).toBe(true);
      expect(step.south.some((lane) => lane.tap === 'input')).toBe(true);
      for (const bank of [step.north, step.south]) {
        for (const lane of bank) {
          const partner = bank.find((other) => other.slot === (lane.slot ^ 1));
          if (partner) expect(partner.returning).toBe(lane.returning);
        }
      }
      const taps = [...step.north, ...step.south].filter((lane) => lane.tap === 'input');
      expect(taps.map((lane) => lane.material).sort()).toEqual(ingredients);
      expect(taps.every((lane) => lane.slot < 4 && lane.before - lane.after === 1)).toBe(true);
    }

    const [first, second] = result.steps;
    const prior = [...first.north, ...first.south];
    for (const lane of [...second.north, ...second.south]) {
      const previous = prior.find((track) => track.id === lane.id);
      expect(previous).toMatchObject({ side: lane.side, slot: lane.previous, after: lane.before });
    }
  });
});
