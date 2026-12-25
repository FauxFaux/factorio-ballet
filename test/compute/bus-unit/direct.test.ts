import { describe, expect, it } from 'vitest';
import { estimateBus } from '../../../src/compute/bus-unit/lanes.ts';
import { placeMachines } from '../../../src/compute/bus-unit/placement.ts';
import { busSpeeds, searchBus } from '../../../src/compute/bus-unit/search.ts';
import { matrixSolver } from '../../../src/solve/matrix.ts';
import type { SolveRow } from '../../../src/solve/index.ts';

function search(rows: SolveRow[]) {
  const result = searchBus(matrixSolver.solve(rows), 15);
  if ('reason' in result) throw new Error(result.reason);
  return result;
}

const circuits: SolveRow[] = [
  {
    rates: new Map([
      ['item:copper-plate', -1.5],
      ['item:copper-cable', 3],
    ]),
  },
  {
    rates: new Map([
      ['item:iron-plate', -1.5],
      ['item:copper-cable', -4.5],
      ['item:electronic-circuit', 1.5],
    ]),
  },
];

describe('direct insertion', () => {
  it('pairs each gear assembler with its belt assembler while preserving the west interface', () => {
    const { problem, designs } = search([
      {
        count: 3,
        rates: new Map([
          ['item:iron-plate', -2],
          ['item:iron-gear-wheel', -2],
          ['item:transport-belt', 4],
        ]),
      },
      {
        rates: new Map([
          ['item:iron-plate', -4],
          ['item:iron-gear-wheel', 2],
        ]),
      },
    ]);
    const [best] = designs;
    expect(best.order).toEqual([1, 0, 1, 0, 1, 0]);
    expect(best.repeats).toBe(3);
    const plan = estimateBus(problem, best.placement, 1, true);
    expect(plan).toMatchObject({ lanes: 5, width: 21, relocations: 0, outside: 0 });
    expect(plan.cost).toBeLessThan(estimateBus(problem, best.order, 1).cost);
    expect(plan.transfers).toEqual(
      [0, 2, 4].map((from) => ({
        from,
        to: from + 1,
        material: 'item:iron-gear-wheel',
        rate: 2,
        offset: 1,
      })),
    );
    expect(plan.steps.map((step) => step.x)).toEqual([0, 4, 7, 11, 14, 18]);
    for (const speed of busSpeeds) {
      const estimate = estimateBus(problem, best.placement, speed, true);
      if (speed <= 3) expect(estimate.outside).toBe(0);
      for (const transfer of estimate.transfers) {
        expect(transfer.rate).toBe(2 * speed);
        expect(estimate.steps[transfer.to].x - estimate.steps[transfer.from].x).toBe(4);
      }
      let iron = 18 * speed,
        belts = 12 * speed;
      for (const step of estimate.steps) {
        const lanes = [...step.north, ...step.south];
        expect(lanes.some((l) => l.material === 'item:iron-gear-wheel')).toBe(false);
        expect(lanes.filter((l) => !l.returning).reduce((n, l) => n + l.before, 0)).toBe(iron);
        expect(lanes.filter((l) => l.returning).reduce((n, l) => n + l.before, 0)).toBe(belts);
        iron -= (step.row ? 4 : 2) * speed;
        if (!step.row) belts -= 4 * speed;
      }
    }
  });

  it('places circuits above the cable machines and splits the middle output across the two faces', () => {
    const { problem, designs } = search([circuits[0], { ...circuits[1], count: 2 }]);
    const best = designs.toSorted((a, b) => a.estimates[0].cost - b.estimates[0].cost)[0];
    expect(best.placement.kind).toBe('stacked');
    expect(
      designs.some((d) => d.placement.kind !== 'stacked' && d.order.join() === best.order.join()),
    ).toBe(true);
    for (const speed of busSpeeds) {
      const plan = estimateBus(problem, best.placement, speed, true);
      expect(plan.width).toBe(9);
      expect(plan.steps.map((s) => [s.x, s.y])).toEqual([
        [0, 0],
        [3, 0],
        [6, 0],
        [1, -4],
        [5, -4],
      ]);
      expect(plan.transfers.map((t) => [t.from, t.to, t.rate / speed])).toEqual([
        [0, 3, 3],
        [1, 3, 1.5],
        [1, 4, 1.5],
        [2, 4, 3],
      ]);
      for (const transfer of plan.transfers) {
        const x = plan.steps[transfer.from].x + transfer.offset;
        expect(x - plan.steps[transfer.to].x).toBeOneOf([0, 1, 2]);
      }
      for (const step of plan.steps) {
        expect(
          step.north.every(
            (l) => l.material === 'item:iron-plate' || l.material === 'item:electronic-circuit',
          ),
        ).toBe(true);
        expect(step.south.every((l) => l.material === 'item:copper-plate')).toBe(true);
        expect(step.north.some((l) => l.tap)).toBe(step.row === 1);
        expect(step.south.some((l) => l.tap)).toBe(step.row === 0);
      }
    }
  });

  it('keeps residual cable on a belt through a stack embedded in a longer bus', () => {
    const { problem } = search([
      ...circuits,
      {
        count: 12,
        rates: new Map([
          ['item:electronic-circuit', -0.25],
          ['item:plastic-bar', -0.25],
          ['item:copper-cable', -0.5],
          ['item:advanced-circuit', 0.125],
        ]),
      },
    ]);
    const order = [0, 0, 0, 0, 0, 1, 1, ...Array<number>(12).fill(2)];
    const layout = placeMachines(problem, order, 'stacked');
    const plan = estimateBus(problem, layout, 1, true);
    // Copper, iron, cable, plastic and both circuit types overlap under the stack.
    expect(plan.lanes).toBe(6);
    for (const step of plan.steps.slice(2, 7)) {
      const cable = [...step.north, ...step.south].filter(
        (l) => l.material === 'item:copper-cable',
      );
      expect(cable).toMatchObject([{ before: 6, after: 6 }]);
    }
    const last = plan.steps.at(-1)!;
    expect([...last.north, ...last.south].every((l) => l.after === 0)).toBe(true);
  });

  it('belts the remainder when the two adjacent machines have different rates', () => {
    const { problem } = search([circuits[0], { ...circuits[1], count: 2 }]);
    const layout = placeMachines(problem, [0, 0, 1, 0, 1], 'adjacent');
    const plan = estimateBus(problem, layout, 2, true);
    expect(plan.transfers.map((t) => t.rate)).toEqual([6, 6]);
    const taps = plan.steps.flatMap((s) =>
      [...s.north, ...s.south].filter((l) => l.material === 'item:copper-cable' && l.tap),
    );
    expect(taps.map((t) => t.after - t.before)).toEqual([6, -3, -3]);
  });
});
