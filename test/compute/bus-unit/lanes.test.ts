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
          if (partner) {
            expect(partner.returning).toBe(lane.returning);
            if (lane.tap && partner.tap) expect(partner.tap).toBe(lane.tap);
          }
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

  it('separates battery and copper cable production from ingredient taps in repeated turret blocks', () => {
    const problem: BusProblem = {
      counts: [4, 4, 8, 2],
      inputs: [
        new Map([
          ['item:electronic-circuit', 0.7],
          ['item:battery', 0.42],
          ['item:kr-quartz', 0.175],
          ['item:steel-plate', 0.525],
        ]),
        new Map([
          ['item:wood', 0.324074074074074],
          ['item:iron-plate', 0.324074074074074],
          ['item:copper-cable', 1.296296296296296],
        ]),
        new Map([
          ['fluid:sulfuric-acid', 3.75],
          ['item:iron-plate', 0.1875],
          ['item:copper-plate', 0.1875],
        ]),
        new Map([['item:copper-plate', 1.2002743484224963]]),
      ],
      outputs: [
        new Map([['item:laser-turret', 0.035]]),
        new Map([['item:electronic-circuit', 0.7]]),
        new Map([['item:battery', 0.21]]),
        new Map([['item:copper-cable', 2.592592592592592]]),
      ],
      supply: new Map([
        ['fluid:sulfuric-acid', 30],
        ['item:kr-quartz', 0.7],
        ['item:steel-plate', 2.1],
        ['item:wood', 1.296296296296296],
        ['item:iron-plate', 2.796296296296296],
        ['item:copper-plate', 3.900548696844992],
      ]),
      returns: new Map([['item:laser-turret', 0.14]]),
      utilizations: [1, 0.96, 0.88, 0.89],
      fluidLayouts: [
        [],
        [],
        [
          {
            direction: 'south',
            fluidTaps: [
              {
                material: 'fluid:sulfuric-acid',
                flow: 'input',
                rate: 3.75,
                side: 'south',
                offset: 2,
                boxIndex: 0,
              },
            ],
          },
        ],
        [],
      ],
      laneCapacity: 15,
    };
    const block = [2, 2, 2, 2, 3, 1, 1, 0, 0];
    for (const speed of [1, 1.5, 2, 3, 6]) {
      const estimate = estimateBus(problem, [...block, ...block], speed, true);
      expect(estimate.overflow).toBe(false);
      expect(estimate.steps).toHaveLength(18);
      for (const step of estimate.steps) {
        for (const bank of [step.north, step.south]) {
          for (const lane of bank) {
            const partner = bank.find((other) => other.slot === (lane.slot ^ 1));
            if (lane.tap && partner?.tap) expect(partner.tap).toBe(lane.tap);
          }
        }
      }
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
            const partner = tracks.find(
              (other) => other.side === lane.side && other.slot === (lane.slot ^ 1),
            );
            if (lane.tap && partner?.tap) expect(partner.tap).toBe(lane.tap);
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
    const routed = estimateBus(problem, grouped, 2, true);
    expect(routed.steps.some((step) => step.rearrangementWidth === 1)).toBe(true);
    let x = 0;
    for (const step of routed.steps) {
      x += step.rearrangementWidth;
      expect(step.x).toBe(x);
      x += 3;
    }
    expect(routed.width).toBe(x);
    expect(
      estimateBus(problem, grouped, 3, true).steps.some((step) => step.rearrangementWidth > 3),
    ).toBe(true);
    expect(estimateBus(problem, grouped, 6).nearDrops).toBeGreaterThan(0);
  });

  it('separates input and output taps for the flamethrower turret cell', () => {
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
      for (const step of estimate.steps) {
        for (const bank of [step.north, step.south]) {
          for (const lane of bank) {
            const partner = bank.find((other) => other.slot === (lane.slot ^ 1));
            if (lane.tap && partner?.tap) expect(partner.tap).toBe(lane.tap);
          }
        }
      }
      const engines = estimate.steps.flatMap((step) =>
        [...step.north, ...step.south].filter((lane) => lane.material === 'item:engine-unit'),
      );
      expect(engines).toHaveLength(3);
      const first = engines[0];
      expect(engines.at(-1)).toMatchObject({
        tap: 'input',
        side: first.side,
      });
    }
  });
});
