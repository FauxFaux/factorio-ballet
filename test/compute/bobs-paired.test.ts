import { describe, expect, it } from 'vitest';
import {
  buildBobPairings,
  buildBobPairedPlacement,
  solveBobPairedLayout,
} from '../../src/compute/bobs/paired-solver.ts';
import { bobReachPenalty } from '../../src/compute/bobs/reach-penalty.ts';
import { annealBobBases } from '../../src/compute/bobs/base-annealing.ts';
import { defaultBobPairOptions } from '../../src/compute/bobs/paired-options.ts';
import { defaultBobOptions, type BobProblem } from '../../src/compute/bobs/types.ts';
import { bobTransportData } from '../../src/compute/bobs/problem-data.ts';
import { validateBobLayout } from '../../src/compute/bobs/validate.ts';

const { CpSat, setCloudNoticeEnabled } = await import('cp-sat-wasm');

const simple: BobProblem = {
  machines: [
    {
      id: 'a',
      label: 'A',
      size: { width: 3, height: 3 },
      inputs: { 'item:iron': 1 },
      outputs: { 'item:gear': 1 },
    },
  ],
  inputs: ['item:iron'],
  outputs: ['item:gear'],
};
const options = {
  ...defaultBobOptions(simple),
  ...defaultBobPairOptions,
  maxWidth: 10,
  maxHeight: 6,
  maxTimeInSeconds: 2,
};
setCloudNoticeEnabled(false);

describe('Bob fixed pairings', () => {
  it('balances gross fan-in and fan-out before considering geometry', async () => {
    const problem: BobProblem = {
      machines: [
        ...Array.from({ length: 3 }, (_, i) => ({
          id: `cable:${i}`,
          label: 'Cable',
          size: { width: 3, height: 3 },
          inputs: { 'item:copper': 1.5 },
          outputs: { 'item:cable': 3 },
        })),
        ...Array.from({ length: 2 }, (_, i) => ({
          id: `circuit:${i}`,
          label: 'Circuit',
          size: { width: 3, height: 3 },
          inputs: { 'item:cable': 4.5, 'item:iron': 1.5 },
          outputs: { 'item:circuit': 1.5 },
        })),
      ],
      inputs: ['item:copper', 'item:iron'],
      outputs: ['item:circuit'],
    };
    const built = buildBobPairings(problem, { ...options, maxInserters: 11 });
    const solved = await CpSat.solve(built.model, { maxTimeInSeconds: 2, numWorkers: 1 });
    expect(solved.hasSolution).toBe(true);
    const pairs = built.read(solved);
    expect(pairs).toHaveLength(11);
    const data = bobTransportData(problem);
    for (const port of data.ports) {
      const rate = pairs
        .filter((p) => (port.side === 'input' ? p.to : p.from) === port.node)
        .reduce((n, p) => n + (p.rates[port.resource] ?? 0), 0);
      expect(rate).toBeCloseTo(port.rate, 6);
    }
    for (const id of ['circuit:0', 'circuit:1'])
      expect(
        pairs.filter((p) => p.to === id && p.rates['item:cable']).length,
      ).toBeGreaterThanOrEqual(2);
  });

  it('puts inputs left and outputs right by default while retaining the any-edge option', async () => {
    const pairs = [
      { from: 'source:item:iron', to: 'a', rates: { 'item:iron': 1 } },
      { from: 'a', to: 'sink:item:gear', rates: { 'item:gear': 1 } },
    ];
    const built = buildBobPairedPlacement(simple, pairs, options);
    const solved = await CpSat.solve(built.model, { maxTimeInSeconds: 2, numWorkers: 1 });
    expect(solved.hasSolution).toBe(true);
    const layout = built.read(solved);
    expect(layout.nodes.find((n) => n.kind === 'source')!.position.x).toBe(0);
    const sink = layout.nodes.find((n) => n.kind === 'sink')!;
    expect(sink.position.x + sink.size.width).toBe(layout.width);
    // Four source chests cannot share a left edge only three tiles tall.
    const crowded: BobProblem = {
      machines: [
        {
          id: 'a',
          label: 'A',
          size: { width: 3, height: 3 },
          inputs: { 'item:a': 1, 'item:b': 1, 'item:c': 1, 'item:d': 1 },
          outputs: {},
        },
      ],
      inputs: ['item:a', 'item:b', 'item:c', 'item:d'],
      outputs: [],
    };
    const deliveries = crowded.inputs.map((resource) => ({
      from: `source:${resource}`,
      to: 'a',
      rates: { [resource]: 1 },
    }));
    for (const boundaryEdges of ['any', 'left-right'] as const) {
      const narrow = buildBobPairedPlacement(crowded, deliveries, {
        ...options,
        maxWidth: 7,
        maxHeight: 3,
        boundaryEdges,
      });
      const answer = await CpSat.solve(narrow.model, { maxTimeInSeconds: 2, numWorkers: 1 });
      expect(answer.hasSolution).toBe(boundaryEdges === 'any');
    }
  });

  it('supports one-tile-wide boundary regions with a variable minimum height', async () => {
    const problem: BobProblem = {
      ...simple,
      machines: [{ ...simple.machines[0], inputs: {}, outputs: {} }],
    };
    for (const minBoundaryHeight of [1, 2, 3]) {
      const built = buildBobPairedPlacement(problem, [], { ...options, minBoundaryHeight });
      if (minBoundaryHeight === 2) {
        // A minimum of two must also admit three, rather than forcing exactly two.
        for (const node of built.nodes.filter((n) => n.definition.kind !== 'assembler'))
          built.model.add(node.h.eq(3));
      }
      const result = await CpSat.solve(built.model, { maxTimeInSeconds: 2, numWorkers: 1 });
      expect(result.hasSolution).toBe(true);
      const layout = built.read(result);
      for (const node of layout.nodes.filter((n) => n.kind !== 'assembler')) {
        expect(node.size.width).toBe(1);
        expect(node.size.height).toBeGreaterThanOrEqual(minBoundaryHeight);
        if (minBoundaryHeight === 1) expect(node.size.height).toBe(1);
        if (minBoundaryHeight === 2) expect(node.size.height).toBe(3);
        expect(node.position.x).toBe(node.kind === 'source' ? 0 : layout.width - 1);
      }
      expect(validateBobLayout(problem, layout, { minBoundaryHeight })).toEqual([]);
    }
    const impossible = buildBobPairedPlacement(problem, [], {
      ...options,
      minBoundaryHeight: 3,
      maxHeight: 2,
    });
    expect(
      (await CpSat.solve(impossible.model, { maxTimeInSeconds: 2, numWorkers: 1 })).hasSolution,
    ).toBe(false);
  });

  it('can grow an I/O region to shorten connections and legalize arms along its full height', async () => {
    const problem: BobProblem = {
      machines: ['a', 'b'].map((id) => ({
        id,
        label: id,
        size: { width: 1, height: 1 },
        inputs: { 'item:iron': 1 },
        outputs: {},
      })),
      inputs: ['item:iron'],
      outputs: [],
    };
    const pairs = problem.machines.map((m) => ({
      from: 'source:item:iron',
      to: m.id,
      rates: { 'item:iron': 1 },
    }));
    const built = buildBobPairedPlacement(problem, pairs, {
      ...options,
      maxWidth: 3,
      maxHeight: 7,
      minBoundaryHeight: 2,
    });
    for (let i = 0; i < 2; i++) {
      built.model.add(built.nodes[i].x.eq(2));
      built.model.add(built.nodes[i].y.eq(i * 6));
      built.model.add(built.arms[i].base.x.eq(1));
      built.model.add(built.arms[i].base.y.eq(i * 6));
    }
    const result = await CpSat.solve(built.model, { maxTimeInSeconds: 2, numWorkers: 1 });
    expect(result.hasSolution).toBe(true);
    const relaxed = built.read(result);
    expect(relaxed.nodes.find((n) => n.kind === 'source')!.size).toEqual({ width: 1, height: 7 });
    expect(relaxed.inserters[1].pickup).toEqual({ x: 0, y: 6 });
    const legalized = await annealBobBases(relaxed, 1);
    expect(legalized).toBeDefined();
    expect(validateBobLayout(problem, legalized!, { minBoundaryHeight: 2 })).toEqual([]);
  });

  it('validates the whole boundary-region footprint and its bottom boundary', () => {
    const problem: BobProblem = {
      ...simple,
      machines: [{ ...simple.machines[0], size: { width: 1, height: 1 }, inputs: {}, outputs: {} }],
    };
    const layout = {
      width: 3,
      height: 4,
      inserters: [],
      nodes: bobTransportData(problem).nodes.map((n) => ({
        ...n,
        size: n.kind === 'assembler' ? { width: 1, height: 1 } : { width: 1, height: 2 },
        position:
          n.kind === 'assembler'
            ? { x: 0, y: 0 }
            : n.kind === 'source'
              ? { x: 1, y: 2 }
              : { x: 2, y: 0 },
      })),
    };
    expect(validateBobLayout(problem, layout, { minBoundaryHeight: 2 })).toEqual([]);
    expect(validateBobLayout(problem, layout)).toContain('Chest must occupy one tile');
    expect(
      validateBobLayout(problem, layout, { minBoundaryHeight: 3 }).some((e) =>
        e.includes('minimum I/O height'),
      ),
    ).toBe(true);
    layout.nodes[0].position = { x: 1, y: 3 };
    expect(validateBobLayout(problem, layout, { minBoundaryHeight: 2 })).toContain(
      'Overlap at 1,3',
    );
  });

  it('rejects invalid minimum I/O heights', () => {
    for (const minBoundaryHeight of [0, -1, 1.5, NaN, Infinity])
      expect(() => buildBobPairedPlacement(simple, [], { ...options, minBoundaryHeight })).toThrow(
        'Minimum I/O height',
      );
  });

  it('prefers equal reaches on a fixed connection without lengthening their sum', async () => {
    const problem: BobProblem = {
      machines: [
        {
          id: 'a',
          label: 'A',
          size: { width: 5, height: 1 },
          inputs: {},
          outputs: { 'item:x': 1 },
        },
        {
          id: 'b',
          label: 'B',
          size: { width: 5, height: 1 },
          inputs: { 'item:x': 1 },
          outputs: {},
        },
      ],
      inputs: [],
      outputs: [],
    };
    const pair = { from: 'a', to: 'b', rates: { 'item:x': 1 } };
    const solve = async (balanceWeight: number, baseX?: number) => {
      const built = buildBobPairedPlacement(problem, [pair], {
        ...options,
        maxWidth: 15,
        maxHeight: 1,
        breakSymmetry: false,
        balanceWeight,
        overreachWeight: 0,
      });
      built.nodes.forEach((node, i) => {
        built.model.add(node.x.eq(i * 10));
        built.model.add(node.y.eq(0));
      });
      if (baseX !== undefined) built.model.add(built.arms[0].base.x.eq(baseX));
      const result = await CpSat.solve(built.model, { maxTimeInSeconds: 2, numWorkers: 1 });
      expect(result.hasSolution).toBe(true);
      return { layout: built.read(result), score: result.objectiveValue! };
    };
    const balanced = await solve(1);
    expect(balanced.layout.inserters[0].position).toEqual({ x: 7, y: 0 });
    const unbalanced = await solve(1, 5);
    expect(balanced.score).toBeLessThan(unbalanced.score);
    const disabledBalanced = await solve(0, 7);
    const disabledUnbalanced = await solve(0, 5);
    expect(disabledBalanced.score).toBe(disabledUnbalanced.score);
    // Even a strong balance reward must not fake equal reaches by selecting
    // a deeper endpoint inside a machine instead of its nearest footprint tile.
    const strong = await solve(10, 5);
    expect(strong.layout.inserters[0].pickup).toEqual({ x: 4, y: 0 });
    expect(strong.layout.inserters[0].dropoff).toEqual({ x: 10, y: 0 });
    expect(strong.score).toBeGreaterThan(unbalanced.score);
  });

  it('prefers legal reaches over a smaller perimeter and retains overreach as a soft constraint', async () => {
    const problem: BobProblem = {
      machines: [
        {
          id: 'a',
          label: 'A',
          size: { width: 1, height: 1 },
          inputs: {},
          outputs: { 'item:x': 1 },
        },
        {
          id: 'b',
          label: 'B',
          size: { width: 1, height: 1 },
          inputs: { 'item:x': 1 },
          outputs: {},
        },
        { id: 'c', label: 'C', size: { width: 1, height: 1 }, inputs: {}, outputs: {} },
      ],
      inputs: [],
      outputs: [],
    };
    const solve = async (overreachWeight: number, compactOnly = false) => {
      const built = buildBobPairedPlacement(
        problem,
        [{ from: 'a', to: 'b', rates: { 'item:x': 1 } }],
        {
          ...options,
          maxWidth: 7,
          maxHeight: 6,
          balanceWeight: 0,
          breakSymmetry: false,
          overreachWeight,
        },
      );
      const coordinates = [
        ...built.nodes.flatMap((n) => [n.x, n.y]),
        built.arms[0].base.x,
        built.arms[0].base.y,
      ];
      const compact = [0, 0, 6, 0, 2, 0, 1, 0]; // reaches 1 and 5; 7×1
      const roomy = [0, 0, 3, 3, 0, 5, 1, 2]; // reaches 3 and 3; 4×6
      built.model.addAllowedAssignments(coordinates, compactOnly ? [compact] : [compact, roomy]);
      const answer = await CpSat.solve(built.model, { maxTimeInSeconds: 2, numWorkers: 1 });
      expect(answer.hasSolution).toBe(true);
      return built.read(answer);
    };
    const old = await solve(0),
      preferred = await solve(defaultBobPairOptions.overreachWeight);
    expect([old.width, old.height]).toEqual([7, 1]);
    expect([preferred.width, preferred.height]).toEqual([4, 6]);
    const forced = await solve(defaultBobPairOptions.overreachWeight, true);
    expect([forced.width, forced.height]).toEqual([7, 1]);
  });

  it('doubles overreach costs then continues increasing without a distance cutoff', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((d) => bobReachPenalty(d, 12))).toEqual([
      0, 0, 0, 1, 3, 7, 15,
    ]);
    expect([5, 6, 7, 8, 9].map((d) => bobReachPenalty(d, 2))).toEqual([3, 7, 11, 15, 19]);
    expect(bobReachPenalty(3, 10000)).toBe(0);
    expect(bobReachPenalty(5, 10000)).toBe(3);
  });

  it('rejects invalid or overflowing reach weights without silently limiting reach', () => {
    for (const overreachWeight of [-1, 0.5, NaN, Infinity])
      expect(() => buildBobPairedPlacement(simple, [], { ...options, overreachWeight })).toThrow(
        'Overreach weight',
      );
    for (const overreachDoublings of [0, -1, 1.5, NaN, Infinity])
      expect(() => buildBobPairedPlacement(simple, [], { ...options, overreachDoublings })).toThrow(
        'Reach doubling tiles',
      );
    expect(() =>
      buildBobPairedPlacement(
        simple,
        [{ from: 'source:item:iron', to: 'a', rates: { 'item:iron': 1 } }],
        { ...options, overreachWeight: Number.MAX_SAFE_INTEGER },
      ),
    ).toThrow('safe integer precision');
  });

  it('rejects invalid balance weights', () => {
    for (const balanceWeight of [-1, 0.5, NaN, Infinity]) {
      expect(() => buildBobPairedPlacement(simple, [], { ...options, balanceWeight })).toThrow(
        'Balance weight',
      );
    }
  });

  it('allocates parallel bases using the exposed pairing capacity', async () => {
    const built = buildBobPairings(simple, { ...options, pairingCapacity: 0.5, maxInserters: 4 });
    const solved = await CpSat.solve(built.model, { maxTimeInSeconds: 2, numWorkers: 1 });
    expect(solved.hasSolution).toBe(true);
    expect(built.read(solved)).toHaveLength(4);
    expect(
      built
        .read(solved)
        .every((p) => Object.values(p.rates).reduce<number>((n, r) => n + r!, 0) <= 0.5),
    ).toBe(true);
  });

  it('keeps the relaxed snapshot and validates the legalized result', async () => {
    const result = await solveBobPairedLayout(simple, options);
    expect(result.status).toBe('feasible');
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts![0].layout.transport).toBe('relaxed');
    expect(result.attempts![0].layout.inserters.map((a) => [a.from, a.to, a.rates])).toEqual(
      result.layout!.inserters.map((a) => [a.from, a.to, a.rates]),
    );
    expect(validateBobLayout(simple, result.layout!)).toEqual([]);
  }, 10_000);

  it('retains unknown feasibility when a fixed topology exceeds the inserter budget', async () => {
    const result = await solveBobPairedLayout(simple, { ...options, maxInserters: 1 });
    expect(result.status).toBe('unknown');
    expect(result.layout).toBeUndefined();
  });

  it('does not constrain relaxed placement to legal reach and refuses to legalize impossible endpoints', async () => {
    const pairs = [{ from: 'source:item:iron', to: 'a', rates: { 'item:iron': 1 } }];
    const built = buildBobPairedPlacement(simple, pairs, options);
    const solved = await CpSat.solve(built.model, { maxTimeInSeconds: 2, numWorkers: 1 });
    expect(solved.hasSolution).toBe(true);
    const layout = built.read(solved);
    const source = layout.nodes.find((n) => n.kind === 'source')!;
    source.position = { x: 0, y: 0 };
    layout.nodes.find((n) => n.id === 'a')!.position = { x: 20, y: 0 };
    layout.width = 24;
    expect(await annealBobBases(layout, 1)).toBeUndefined();
  });

  it('anneals colliding bases while preserving fixed pair flows', async () => {
    const problem: BobProblem = {
      machines: ['a', 'b'].map((id) => ({
        id,
        label: id,
        size: { width: 1, height: 1 },
        inputs: { 'item:iron': 1 },
        outputs: {},
      })),
      inputs: ['item:iron'],
      outputs: [],
    };
    const nodes = bobTransportData(problem).nodes.map((n) => ({
      ...n,
      position: n.id === 'a' ? { x: 2, y: 0 } : n.id === 'b' ? { x: 2, y: 2 } : { x: 0, y: 0 },
    }));
    const arms = ['a', 'b'].map((to) => ({
      from: 'source:item:iron',
      to,
      rates: { 'item:iron': 1 },
      position: { x: 1, y: 1 },
      pickup: { x: 0, y: 0 },
      dropoff: { x: 2, y: 0 },
      capacity: 0,
    }));
    const result = await annealBobBases(
      { width: 4, height: 4, nodes, inserters: arms, transport: 'relaxed' },
      1,
    );
    expect(result).toBeDefined();
    expect(new Set(result!.inserters.map((a) => `${a.position.x},${a.position.y}`)).size).toBe(2);
    expect(result!.nodes).toEqual(nodes);
    expect(validateBobLayout(problem, result!)).toEqual([]);
  });

  it('honors cancellation before pairing and during base refinement', async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(solveBobPairedLayout(simple, options, abort.signal)).rejects.toThrow();
    await expect(
      annealBobBases({ width: 1, height: 1, nodes: [], inserters: [] }, 1, abort.signal),
    ).rejects.toThrow();
  });
});
