import { describe, expect, it } from 'vitest';
import { estimateBus } from '../../../src/compute/bus-unit/lanes.ts';
import { placeMachines } from '../../../src/compute/bus-unit/placement.ts';
import { busSpeeds, searchBus } from '../../../src/compute/bus-unit/search.ts';
import { matrixSolver } from '../../../src/solve/matrix.ts';
import type { SolveRow } from '../../../src/solve/index.ts';
import type { ResourceId } from '../../../src/types.ts';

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
  it('feeds a circuit assembler from both sides with no cable lane', () => {
    const { problem, designs } = search([{ ...circuits[1], count: 1 }, circuits[0]]);
    const [best] = designs;
    expect(best.order).toEqual([1, 0, 1]);
    expect(best.estimates[0]).toMatchObject({ lanes: 3, width: 11, outside: 0 });
    for (const speed of busSpeeds) {
      const plan = estimateBus(problem, best.placement, speed, true);
      expect(plan.steps.map((s) => s.x)).toEqual([0, 4, 8]);
      expect(plan.transfers).toMatchObject(
        [0, 2].map((from) => ({
          from,
          to: 1,
          material: 'item:copper-cable',
          rate: 2.25 * speed,
        })),
      );
      expect(
        plan.steps
          .flatMap((s) => [...s.north, ...s.south])
          .some((l) => l.material === 'item:copper-cable'),
      ).toBe(false);
    }
    // Disabling the right producer's transfer strands the middle machine.
    const invalid = placeMachines(problem, best.order, 'adjacent', [true, false]);
    expect(invalid.feasible).toBe(false);
    expect(
      estimateBus(problem, placeMachines(problem, best.order, 'adjacent', [false, true]), 1, true)
        .transfers,
    ).toMatchObject([{ from: 2, to: 1, rate: 2.25 }]);
    expect(designs.every((d) => d.placement.feasible)).toBe(true);
  });

  it('splits one producer between consumers on its left and right', () => {
    const { problem, designs } = search([
      {
        count: 2,
        rates: new Map([
          ['item:part', -1],
          ['item:product', 1],
        ]),
      },
      {
        rates: new Map([
          ['item:plate', -1],
          ['item:part', 2],
        ]),
      },
    ]);
    const [best] = designs;
    expect(best.order).toEqual([0, 1, 0]);
    const plan = estimateBus(problem, best.placement, 1, true);
    expect(plan.transfers).toMatchObject([
      { from: 1, to: 0, rate: 1 },
      { from: 1, to: 2, rate: 1 },
    ]);
    expect(
      plan.steps.flatMap((s) => [...s.north, ...s.south]).some((l) => l.material === 'item:part'),
    ).toBe(false);
  });

  it('reuses only the residual rate when neighbors compete for an ingredient', () => {
    const { problem } = search([circuits[0], { ...circuits[1], count: 2 }]);
    const order = [0, 0, 1, 0, 1];
    const all = placeMachines(problem, order, 'adjacent');
    expect(all.transfers).toMatchObject([
      { from: 1, to: 2, rate: 3 },
      { from: 3, to: 2, rate: 1.5 },
      { from: 3, to: 4, rate: 1.5 },
    ]);
    const partial = placeMachines(problem, order, 'adjacent', [false, true, true]);
    expect(partial.transfers).toMatchObject([{ from: 3, to: 2, rate: 3 }]);
    expect(partial.feasible).toBe(true);
    expect(partial.machines.map((m) => m.x)).toEqual([0, 3, 6, 10, 13]);
  });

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
    expect(best.order).toEqual([0, 1, 0, 1, 0, 1]);
    expect(best.repeats).toBe(3);
    const plan = estimateBus(problem, best.placement, 1, true);
    expect(plan).toMatchObject({ lanes: 5, width: 21, relocations: 0, outside: 0 });
    expect(plan.cost).toBeLessThan(estimateBus(problem, [1, 0, 1, 0, 1, 0], 1).cost);
    expect(plan.transfers).toEqual(
      [1, 3, 5].map((from) => ({
        from,
        to: from - 1,
        material: 'item:iron-gear-wheel',
        rate: 2,
        offset: 1,
      })),
    );
    expect(plan.steps.map((step) => step.x)).toEqual([0, 4, 7, 11, 14, 18]);
    // At 1× a different order can achieve the same cost with three handoffs.
    const compact = designs.find((d) => d.label === 'Compact at current speed')!;
    expect(compact.order.slice(0, 2)).toEqual([1, 0]);
    expect(compact.placement.transfers.map((t) => t.from)).toEqual([0, 2, 5]);
    expect(compact.repeats).toBe(1);
    expect(compact.estimates[0].width).toBe(21);
    expect(compact.estimates[0].cost).toBeCloseTo(plan.cost);
    expect(compact.score).toBeGreaterThan(best.score);

    for (const speed of busSpeeds) {
      const estimate = estimateBus(problem, best.placement, speed, true);
      if (speed <= 3) expect(estimate.outside).toBe(0);
      for (const transfer of estimate.transfers) {
        expect(transfer.rate).toBe(2 * speed);
        expect(estimate.steps[transfer.to].x - estimate.steps[transfer.from].x).toBe(-4);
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

  it('prefers direct insertion of iron sheets to starting a lane in the freed plastic slot', () => {
    // The Nullius belt cell from the shared bus plan, before utilization is applied.
    const { problem, designs } = search([
      {
        count: 1,
        rates: new Map([
          ['item:nullius-motor-1', -0.1],
          ['item:nullius-iron-gear', -0.2],
          ['item:nullius-iron-sheet', -0.2],
          ['item:nullius-iron-rod', -0.2],
          ['item:transport-belt', 1.5],
        ]),
      },
      {
        rates: new Map([
          ['item:nullius-iron-plate', -0.25],
          ['item:nullius-iron-rod', -0.125],
          ['item:nullius-iron-gear', 0.25],
        ]),
      },
      {
        rates: new Map([
          ['item:nullius-iron-plate', -1],
          ['item:nullius-iron-sheet', 1.2],
        ]),
      },
      {
        rates: new Map([
          ['item:nullius-iron-ingot', -4 / 3],
          ['item:nullius-iron-plate', 1],
        ]),
      },
      {
        rates: new Map([
          ['item:nullius-iron-ingot', -1],
          ['item:nullius-iron-rod', 1.25],
        ]),
      },
      {
        rates: new Map([
          ['item:nullius-iron-wire', -0.125],
          ['item:nullius-iron-plate', -0.0625],
          ['item:nullius-plastic', -0.0625],
          ['item:nullius-iron-rod', -0.0625],
          ['item:nullius-motor-1', 0.0625],
        ]),
      },
      {
        rates: new Map([
          ['item:nullius-iron-rod', -0.75],
          ['item:nullius-iron-wire', 1],
        ]),
      },
    ]);
    const order = [4, 3, 5, 6, 5, 2, 0, 1];
    const belted = placeMachines(problem, order, 'adjacent', [false, true, true, false, true]);
    const direct = placeMachines(problem, order, 'adjacent', [false, true, true, true, true]);
    const sheet = { from: 5, to: 6, material: 'item:nullius-iron-sheet', rate: 0.2 };
    expect(direct.transfers).toContainEqual(expect.objectContaining(sheet));
    expect(designs[0].order).toEqual(order);
    expect(designs[0].placement.transfers).toContainEqual(expect.objectContaining(sheet));

    const baseline = estimateBus(problem, belted, 1, true);
    const plastic = baseline.steps[4].south.find(
      (lane) => lane.material === 'item:nullius-plastic',
    );
    expect(plastic).toMatchObject({ after: 0 });
    expect(baseline.steps[5].south).toContainEqual(
      expect.objectContaining({
        material: sheet.material,
        slot: plastic!.slot,
        before: 0,
        after: 0.2,
      }),
    );
    for (const speed of busSpeeds) {
      const beltPlan = estimateBus(problem, belted, speed);
      const directPlan = estimateBus(problem, direct, speed, true);
      expect(beltPlan.laneStarts).toBe(4);
      expect(directPlan).toMatchObject({
        laneStarts: 3,
        lanes: beltPlan.lanes,
        northWidth: beltPlan.northWidth,
        southWidth: beltPlan.southWidth,
        width: beltPlan.width + 1,
        outside: 0,
      });
      expect(directPlan.cost).toBeLessThan(beltPlan.cost);
      expect(
        directPlan.steps
          .flatMap((step) => [...step.north, ...step.south])
          .some((lane) => lane.material === sheet.material),
      ).toBe(false);
    }
  });

  it('does not reserve a direct insertion card when belts win on advanced circuits', () => {
    const { problem, designs } = search([
      {
        count: 16,
        rates: new Map([
          ['item:electronic-circuit', -0.25],
          ['item:plastic-bar', -0.25],
          ['item:copper-cable', -0.5],
          ['item:advanced-circuit', 0.125],
        ]),
      },
      circuits[1],
      circuits[0],
    ]);
    const order = [2, 2, 1, 0, 2, 1, 2, 2, 1, 2, 0, 2, ...Array<number>(14).fill(0)];
    const full = placeMachines(problem, order, 'adjacent');
    const belt = estimateBus(problem, order, 1);
    expect(full.transfers.filter((t) => t.from < t.to)).toHaveLength(6);
    expect(full.transfers.filter((t) => t.from > t.to)).toHaveLength(3);
    expect(estimateBus(problem, full, 1).cost).toBeGreaterThan(belt.cost);
    const compact = designs.find((d) => d.label === 'Compact at current speed')!;
    expect(compact.estimates[0].cost).toBeLessThanOrEqual(belt.cost);
    expect(compact.placement.kind).toBe('belt');
    expect(designs.every((d) => d.placement.transfers.length === 0)).toBe(true);
  });

  it('can leave gaps belted even beyond the exhaustive search limit', () => {
    const { problem, designs } = search(
      Array.from({ length: 8 }, (_, i): SolveRow => ({
        count: 1,
        rates: new Map<ResourceId, number>([
          [`item:part-${i}`, -1],
          [`item:part-${i + 1}`, 1],
          ['item:extra', -0.1],
        ]),
      })),
    );
    const best = designs.find((d) => d.order.every((row, i) => row === i))!;
    const full = placeMachines(problem, best.order, 'adjacent');
    expect(full.transfers).toHaveLength(7);
    expect(best.placement.transfers.length).toBeGreaterThan(0);
    expect(best.placement.transfers.length).toBeLessThan(7);
    expect(best.estimates[0].cost).toBeLessThan(estimateBus(problem, full, 1).cost);
    expect(best.estimates[0].cost).toBeLessThan(estimateBus(problem, best.order, 1).cost);
  });

  it('places circuits above the cable machines and splits the middle output across the two faces', () => {
    const { problem, designs } = search([circuits[0], { ...circuits[1], count: 2 }]);
    const best = designs.toSorted((a, b) => a.estimates[0].cost - b.estimates[0].cost)[0];
    expect(best.placement.kind).toBe('stacked');
    expect(best.estimates[0].cost).toBeLessThan(estimateBus(problem, best.order, 1).cost);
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
    // Leave the westward link disabled so both consumers still tap the belt.
    const layout = placeMachines(problem, [0, 0, 1, 0, 1], 'adjacent', [true, false, true]);
    const plan = estimateBus(problem, layout, 2, true);
    expect(plan.transfers.map((t) => t.rate)).toEqual([6, 6]);
    const taps = plan.steps.flatMap((s) =>
      [...s.north, ...s.south].filter((l) => l.material === 'item:copper-cable' && l.tap),
    );
    expect(taps.map((t) => t.after - t.before)).toEqual([6, -3, -3]);
  });
});
