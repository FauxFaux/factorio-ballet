import { describe, expect, it } from 'vitest';
import { fluidLayouts, fluidLayoutSelections } from '../../../src/compute/bus-unit/fluids.ts';
import { estimateBus } from '../../../src/compute/bus-unit/lanes.ts';
import { placeMachines } from '../../../src/compute/bus-unit/placement.ts';
import { busSpeeds, searchBus } from '../../../src/compute/bus-unit/search.ts';
import { matrixSolver } from '../../../src/solve/matrix.ts';
import { k2 } from '../../../src/dataset/catalogue/k2.ts';
import { spaceAge } from '../../../src/dataset/catalogue/space-age.ts';
import { createDataset } from '../../../src/dataset/index.ts';
import { noChoice } from '../../../src/data/index.ts';
import { solveCell } from '../../../src/solve/index.ts';
import type { ResourceId } from '../../../src/types.ts';

const ds = createDataset('space-age', await spaceAge());
const machine = ds.data.machines['assembling-machine-2'];

function specification(recipe: string) {
  return { machine, recipe: ds.data.recipes[recipe] };
}

function expectFreeOffsets(plan: ReturnType<typeof estimateBus>) {
  for (const step of plan.steps) {
    if (!step.fluidTaps) continue;
    for (const side of ['north', 'south'] as const) {
      const taps = [
        ...step[side].filter((lane) => lane.tap && lane.offset !== undefined),
        ...step.fluidTaps.filter((tap) => tap.side === side),
      ];
      expect(new Set(taps.map((tap) => tap.offset)).size).toBe(taps.length);
      expect(taps.every((tap) => tap.offset! >= 0 && tap.offset! < 3)).toBe(true);
    }
  }
}

describe('bus fluid connections', () => {
  it('reserves the same centered lubricant input on all ten electric engine assemblers at every speed', async () => {
    const entries = ['electric-engine-unit', 'engine-unit', 'pipe', 'iron-gear-wheel'].map(
      (recipe, row) => ({
        recipe,
        machine: 'assembling-machine-2',
        count: row === 0 ? 10 : undefined,
      }),
    );
    const dataset = createDataset('k2', await k2());
    const chosen = noChoice(dataset);
    const solution = solveCell(dataset, dataset.data, { entries }, 0, chosen);
    const result = searchBus(
      solution,
      15,
      entries.map((entry) => ({
        machine: dataset.data.machines[entry.machine],
        recipe: dataset.data.recipes[entry.recipe],
      })),
    );
    if ('reason' in result) throw new Error(result.reason);
    expect(result.problem.counts).toEqual([10, 10, 1, 1]);
    expect(result.problem.supply.get('fluid:lubricant')).toBeCloseTo(11.25);
    expect(result.problem.supply.get('item:iron-plate')).toBeCloseTo(3);
    expect(result.problem.supply.get('item:electronic-circuit')).toBeCloseTo(1.5);
    expect(result.problem.returns.get('item:electric-engine-unit')).toBeCloseTo(0.75);
    expect(result.designs.length).toBeGreaterThan(0);
    for (const design of result.designs) {
      const baseline = estimateBus(result.problem, design.placement, 1, true);
      expect(baseline.outside).toBe(0);
      const baselineTaps = baseline.steps.flatMap((step) => step.fluidTaps ?? []);
      expect(baselineTaps).toHaveLength(10);
      const side = baselineTaps[0].side;
      for (const speed of busSpeeds) {
        const plan = estimateBus(result.problem, design.placement, speed, true);
        expect(plan.overflow).toBe(false);
        const taps = plan.steps.flatMap((step) => step.fluidTaps ?? []);
        expect(taps).toHaveLength(10);
        expect(
          plan.steps.filter((step) => step.fluidTaps).every((step) => step.direction === side),
        ).toBe(true);
        for (const tap of taps) {
          expect(tap).toMatchObject({
            material: 'fluid:lubricant',
            flow: 'input',
            offset: 1,
            side,
            boxIndex: 0,
          });
          expect(tap.rate).toBeCloseTo(1.125 * speed);
        }
        expect(
          plan.steps
            .flatMap((step) => [...step.north, ...step.south])
            .every((lane) => lane.material.startsWith('item:')),
        ).toBe(true);
        expect(plan.transfers.every((transfer) => transfer.material.startsWith('item:'))).toBe(
          true,
        );
        expectFreeOffsets(plan);
      }
    }
  });

  it('keeps sulfuric acid on one bank between its chemical plant and processing unit', () => {
    const entries = [
      'processing-unit',
      'advanced-circuit',
      'electronic-circuit',
      'copper-cable',
      'sulfuric-acid',
    ].map((recipe, row) => ({
      recipe,
      machine: row === 4 ? 'chemical-plant' : 'assembling-machine-2',
      count: row === 0 ? 1 : undefined,
    }));
    const solution = solveCell(ds, ds.data, { entries }, 0, noChoice(ds));
    const result = searchBus(
      solution,
      15,
      entries.map((entry) => ({
        machine: ds.data.machines[entry.machine],
        recipe: ds.data.recipes[entry.recipe],
      })),
    );
    if ('reason' in result) throw new Error(result.reason);
    expect(result.problem.counts).toEqual([1, 2, 2, 2, 1]);
    expect(result.problem.outputs[4].get('fluid:sulfuric-acid')).toBeCloseTo(0.375);
    expect(result.designs.length).toBeGreaterThan(0);
    for (const design of result.designs) {
      for (const speed of busSpeeds) {
        const plan = estimateBus(result.problem, design.placement, speed, true);
        const acid = plan.steps
          .flatMap((step) => step.fluidTaps ?? [])
          .filter((tap) => tap.material === 'fluid:sulfuric-acid');
        expect(acid).toHaveLength(2);
        expect(new Set(acid.map((tap) => tap.side)).size).toBe(1);
        expect(plan.splitFluids).toBe(0);
        expectFreeOffsets(plan);
      }
    }
    // Compare rotations for the exact belt-only order from the reported plan.
    const order = [4, 3, 3, 2, 2, 1, 1, 0];
    const alternatives = fluidLayoutSelections(result.problem.fluidLayouts).map((selection) =>
      estimateBus(
        result.problem,
        placeMachines(result.problem, order, 'belt', undefined, selection),
        1,
        true,
      ),
    );
    const aligned = alternatives.filter((plan) => plan.splitFluids === 0);
    const split = alternatives.filter((plan) => plan.splitFluids === 1);
    expect(aligned).toHaveLength(2);
    expect(split).toHaveLength(2);
    expect(aligned.every((plan) => plan.outside === 0)).toBe(true);
    expect(split.every((plan) => plan.outside === 0)).toBe(true);
    expect(Math.min(...aligned.map((plan) => plan.cost))).toBeLessThan(
      Math.min(...split.map((plan) => plan.cost)),
    );
  });

  it('rotates off-center input and output ports together and keeps their physical offsets', () => {
    const recipe = ds.data.recipes['lubricant'];
    const chemicalPlant = ds.data.machines['chemical-plant'];
    const inputs = new Map<ResourceId, number>([['fluid:heavy-oil', 10]]);
    const outputs = new Map<ResourceId, number>([['fluid:lubricant', 10]]);
    const options = fluidLayouts(inputs, outputs, { machine: chemicalPlant, recipe });
    expect(options).toHaveLength(2);
    expect(options.map((option) => option.direction)).toEqual(['north', 'south']);
    const [north, south] = options;
    for (const [i, tap] of north.fluidTaps.entries()) {
      expect(south.fluidTaps[i]).toMatchObject({
        material: tap.material,
        flow: tap.flow,
        side: tap.side === 'north' ? 'south' : 'north',
        offset: 2 - tap.offset,
      });
      expect(tap.offset).not.toBe(1);
    }
  });

  it('allows fluid producers east of their consumers without a belt or direct transfer', () => {
    const entries = ['lubricant-barrel', 'empty-lubricant-barrel'].map((recipe) => ({
      recipe,
      machine: 'assembling-machine-2',
    }));
    // Only the dependency through lubricant is relevant to this synthetic rate fixture.
    const solution = matrixSolver.solve([
      {
        count: 1,
        rates: new Map<ResourceId, number>([
          ['fluid:lubricant', -1000],
          ['item:lubricant-barrel', 1],
        ]),
      },
      {
        count: 1,
        rates: new Map<ResourceId, number>([
          ['item:empty-barrel', -1],
          ['fluid:lubricant', 1000],
        ]),
      },
    ]);
    const result = searchBus(
      solution,
      15,
      entries.map((entry) => specification(entry.recipe)),
    );
    if ('reason' in result) throw new Error(result.reason);
    for (const preferred of ['north', 'south'] as const) {
      const placement = placeMachines(result.problem, [0, 1], 'adjacent', undefined, preferred);
      expect(placement.feasible).toBe(true);
      expect(placement.transfers).toHaveLength(0);
      const plan = estimateBus(result.problem, placement, 6, true);
      expect(plan.overflow).toBe(false);
      expect(plan.lanes).toBe(2);
      expect(plan.steps.map((step) => step.fluidTaps)).toMatchObject([
        [{ material: 'fluid:lubricant', flow: 'input', side: preferred, rate: 6000, offset: 1 }],
        [{ material: 'fluid:lubricant', flow: 'output', side: preferred, rate: 6000, offset: 1 }],
      ]);
      expectFreeOffsets(plan);
    }
  });

  it('reports missing geometry instead of inventing fluid port locations', () => {
    const entries = [{ recipe: 'electric-engine-unit', count: 1, machine: 'assembling-machine-2' }];
    const solution = solveCell(ds, ds.data, { entries }, 0, noChoice(ds));
    expect(searchBus(solution, 15)).toHaveProperty(
      'reason',
      expect.stringContaining('fluid ports'),
    );
  });
});

it('counts an item tap beyond the remaining face tiles as an access violation', () => {
  const inputs = new Map<ResourceId, number>([
    ['fluid:lubricant', 1],
    ['item:a', 1],
    ['item:b', 1],
    ['item:c', 1],
    ['item:d', 1],
    ['item:e', 1],
    ['item:f', 1],
  ]);
  const outputs = new Map<ResourceId, number>();
  const problem = {
    counts: [1],
    utilizations: [1],
    laneCapacity: 7.5,
    inputs: [inputs],
    outputs: [outputs],
    supply: inputs,
    returns: outputs,
    fluidLayouts: [fluidLayouts(inputs, outputs, specification('electric-engine-unit'))],
  };
  const plan = estimateBus(problem, [0], 1, true);
  expect(plan.outside).toBeGreaterThan(0);
  const step = plan.steps[0];
  expect(step.fluidTaps).toMatchObject([{ side: 'north', offset: 1 }]);
  const lanes = [...step.north, ...step.south];
  expect(lanes.filter((lane) => lane.tap === 'input')).toHaveLength(6);
  expect(lanes.filter((lane) => lane.offset !== undefined)).toHaveLength(5);
  expectFreeOffsets(plan);
});
