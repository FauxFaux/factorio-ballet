import { describe, expect, it } from 'vitest';
import { estimateBus } from '../../../src/compute/bus-unit/lanes.ts';
import { searchBus } from '../../../src/compute/bus-unit/search.ts';
import { matrixSolver } from '../../../src/solve/matrix.ts';

describe('bus machine counts', () => {
  it('rounds fractional machine counts up while preserving the solved material balance', () => {
    const solution = matrixSolver.solve([
      {
        rates: new Map([
          ['item:plate', -2],
          ['item:part', 3],
        ]),
      },
      {
        count: 2.173,
        rates: new Map([
          ['item:part', -2],
          ['item:product', 1],
        ]),
      },
    ]);
    const result = searchBus(solution, 15);
    expect(result).not.toHaveProperty('reason');
    if ('reason' in result) throw new Error(result.reason);

    const { problem } = result;
    expect(problem.counts).toEqual([2, 3]);
    expect(problem.utilizations[0]).toBeCloseTo(solution.counts[0]! / 2);
    expect(problem.utilizations[1]).toBeCloseTo(2.173 / 3);
    expect(problem.supply.get('item:plate')).toBeCloseTo(-solution.balance.get('item:plate')!);
    expect(problem.returns.get('item:product')).toBeCloseTo(solution.balance.get('item:product')!);
    expect(problem.outputs[0].get('item:part')! * 2).toBeCloseTo(
      problem.inputs[1].get('item:part')! * 3,
    );
    expect(result.designs.length).toBeGreaterThan(0);

    for (const design of result.designs) {
      expect(design.order.filter((row) => row === 0)).toHaveLength(2);
      expect(design.order.filter((row) => row === 1)).toHaveLength(3);
      const estimate = estimateBus(problem, design.placement, 1, true);
      const first = estimate.steps[0];
      const last = estimate.steps.at(-1)!;
      const firstLanes = [...first.north, ...first.south];
      const lastLanes = [...last.north, ...last.south];
      expect(
        firstLanes
          .filter((lane) => lane.material === 'item:plate')
          .reduce((sum, lane) => sum + lane.before, 0),
      ).toBeCloseTo(problem.supply.get('item:plate')!);
      expect(
        firstLanes
          .filter((lane) => lane.material === 'item:product')
          .reduce((sum, lane) => sum + lane.before, 0),
      ).toBeCloseTo(problem.returns.get('item:product')!);
      expect(lastLanes.every((lane) => lane.after < 1e-8)).toBe(true);
    }
  });

  it('treats floating-point noise around a whole count as that whole count', () => {
    const solution = matrixSolver.solve([
      {
        count: 2 + 1e-10,
        rates: new Map([
          ['item:plate', -2],
          ['item:part', 3],
        ]),
      },
    ]);
    const result = searchBus(solution, 15);
    if ('reason' in result) throw new Error(result.reason);
    expect(result.problem.counts).toEqual([2]);
    expect(result.problem.utilizations[0]).toBeCloseTo(1);
  });
});
