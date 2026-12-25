import { describe, expect, it } from 'vitest';
import { estimateBus, type BusLane } from '../../../src/compute/bus-unit/lanes.ts';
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

  it('uses an empty far lane for the advanced circuit return along the entire belt', () => {
    const problem: BusProblem = {
      counts: [5, 2, 12],
      inputs: [
        new Map([['item:copper-plate', 1.5]]),
        new Map([
          ['item:iron-plate', 1.5],
          ['item:copper-cable', 4.5],
        ]),
        new Map([
          ['item:electronic-circuit', 0.25],
          ['item:plastic-bar', 0.25],
          ['item:copper-cable', 0.5],
        ]),
      ],
      outputs: [
        new Map([['item:copper-cable', 3]]),
        new Map([['item:electronic-circuit', 1.5]]),
        new Map([['item:advanced-circuit', 0.125]]),
      ],
      supply: new Map([
        ['item:copper-plate', 7.5],
        ['item:iron-plate', 3],
        ['item:plastic-bar', 3],
      ]),
      returns: new Map([['item:advanced-circuit', 1.5]]),
      utilizations: [1, 1, 1],
      laneCapacity: 7.5,
    };
    const grouped = [0, 0, 0, 0, 0, 1, 1, ...Array<number>(12).fill(2)];
    const interleaved = [0, 0, 1, 2, 2, 2, 0, 0, 1, 0, ...Array<number>(9).fill(2)];

    for (const order of [grouped, interleaved]) {
      for (const speed of [1, 1.5, 2, 3, 6]) {
        const estimate = estimateBus(problem, order, speed, true);
        let previous = new Map<string, BusLane>();
        for (const step of estimate.steps) {
          const tracks = [...step.north, ...step.south];
          for (const lane of tracks) {
            if (lane.tap === 'output' && lane.slot % 2 === 0) {
              expect(
                tracks.some((other) => other.side === lane.side && other.slot === lane.slot + 1),
              ).toBe(true);
            }
            if (speed < 6 && lane.material === 'item:advanced-circuit') {
              expect(lane.slot % 2).toBe(1);
            }
            const prior = previous.get(lane.id);
            expect(lane.previous).toBe(prior?.slot);
          }
          previous = new Map(
            tracks.filter((lane) => lane.after > 1e-8).map((lane) => [lane.id, lane]),
          );
        }
      }
    }
    expect(estimateBus(problem, grouped, 6).nearDrops).toBeGreaterThan(0);
  });

  it('keeps an engine-unit belt in place when the turret can use a long inserter', () => {
    // The solved flamethrower turret cell from the shared bus plan.
    const problem: BusProblem = {
      counts: [1, 2, 1, 1],
      utilizations: [0.4, 0.892857142857143, 0.1892857142857143, 0.3475765306122449],
      inputs: [
        new Map([
          ['item:iron-gear-wheel', 0.3600000000000001],
          ['item:pipe', 0.24000000000000005],
          ['item:engine-unit', 0.12000000000000002],
          ['item:steel-plate', 0.4800000000000001],
        ]),
        new Map([
          ['item:iron-plate', 0.05357142857142859],
          ['item:iron-gear-wheel', 0.05357142857142859],
          ['item:pipe', 0.10714285714285718],
        ]),
        new Map([['item:iron-plate', 0.4542857142857144]]),
        new Map([['item:iron-plate', 0.41709183673469397]]),
      ],
      outputs: [
        new Map([['item:flamethrower-turret', 0.024000000000000007]]),
        new Map([['item:engine-unit', 0.06000000000000003]]),
        new Map([['item:pipe', 0.4542857142857144]]),
        new Map([['item:iron-gear-wheel', 0.46714285714285725]]),
      ],
      supply: new Map([
        ['item:steel-plate', 0.4800000000000001],
        ['item:iron-plate', 0.9785204081632656],
      ]),
      returns: new Map([['item:flamethrower-turret', 0.024000000000000007]]),
      laneCapacity: 15,
    };

    for (const speed of [1, 1.5, 2, 3, 6]) {
      const estimate = estimateBus(problem, [3, 2, 1, 1, 0], speed, true);
      expect(estimate.outside).toBe(0);
      expect(estimate.relocations).toBe(0);
      expect(estimate.crossings).toBe(0);
      const engines = estimate.steps.flatMap((step) =>
        [...step.north, ...step.south].filter((lane) => lane.material === 'item:engine-unit'),
      );
      expect(engines).toHaveLength(3);
      const first = engines[0];
      expect(first.slot).toBeGreaterThanOrEqual(2);
      expect(engines.at(-1)).toMatchObject({
        tap: 'input',
        side: first.side,
        slot: first.slot,
        previous: first.slot,
      });
    }
  });
});
