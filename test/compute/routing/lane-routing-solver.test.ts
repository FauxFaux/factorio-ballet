import { describe, expect, it } from 'vitest';
import {
  analyzeLaneRouting,
  type LaneRoutingEntity,
} from '../../../src/compute/routing/lane-routing.ts';
import { solveLaneRouting } from '../../../src/compute/routing/lane-routing-solver.ts';

function interfaces(inputs: Record<number, string>, outputs: Record<number, string>, width = 5) {
  const endpoints = (
    rows: Record<number, string>,
    kind: 'source' | 'sink',
    x: number,
  ): LaneRoutingEntity[] =>
    Object.entries(rows).map(([y, pair]) => ({
      x,
      y: Number(y),
      kind,
      direction: 4,
      items: { left: pair[0].replace('_', ''), right: pair[1].replace('_', '') },
    }));
  return {
    width,
    height: 5,
    entities: [...endpoints(inputs, 'source', -1), ...endpoints(outputs, 'sink', width)],
  };
}

describe('solveLaneRouting', () => {
  it.each<{
    inputs: Record<number, string>;
    outputs: Record<number, string>;
    width: number;
    cost: number;
  }>([
    { inputs: { 0: 'AB', 4: 'CD' }, outputs: { 2: 'BA', 4: 'CD' }, width: 2, cost: 20 },
    { inputs: { 0: 'AB', 4: 'CD' }, outputs: { 2: 'BC', 3: 'AD' }, width: 4, cost: 35 },
    {
      inputs: { 0: 'AB', 2: 'CD', 4: 'EF' },
      outputs: { 0: 'AD', 2: 'BE', 4: 'CF' },
      width: 4,
      cost: 42,
    },
    {
      inputs: { 0: 'AB', 2: 'C_', 4: '_D' },
      outputs: { 0: 'BC', 2: 'AD', 4: '__' },
      width: 4,
      cost: 37,
    },
  ])(
    'minimizes width then cost for $inputs to $outputs',
    async ({ inputs, outputs, width, cost }) => {
      const board = interfaces(inputs, outputs);
      const result = await solveLaneRouting(board, { secondsPerWidth: 15 });
      expect(result).toMatchObject({
        status: 'optimal',
        minimumWidthProven: true,
        cost,
        layout: { width },
      });
      if (!('layout' in result)) throw new Error(result.message);
      const checked = analyzeLaneRouting(result.layout.entities);
      expect(checked.satisfied).toBe(true);
      expect(checked.paths).toHaveLength(Object.values(inputs).join('').replaceAll('_', '').length);
      expect(
        result.layout.entities.filter((e) => e.kind === 'sink').every((e) => e.x === width),
      ).toBe(true);
      expect(board.entities.filter((e) => e.kind === 'sink').every((e) => e.x === 5)).toBe(true);
    },
    30000,
  );

  it('keeps duplicate material lanes separate and respects a fixed width', async () => {
    const board = interfaces({ 0: 'AA' }, { 0: 'AA' }, 3);
    const result = await solveLaneRouting({ ...board, height: 1 }, { fixedWidth: true });
    expect(result).toMatchObject({ status: 'optimal', layout: { width: 3 }, cost: 3 });
  });

  it.each([false, true])('routes mixed directions with fixed width %s', async (fixedWidth) => {
    const board = interfaces({ 0: 'AB' }, { 0: 'AB' }, 3);
    const westbound = interfaces({ 1: 'CD' }, { 1: 'CD' }, 3).entities.map(
      (entity): LaneRoutingEntity => ({ ...entity, x: 2 - entity.x, direction: 12 }),
    );
    board.entities.push(...westbound);
    const width = fixedWidth ? 3 : 1;
    const result = await solveLaneRouting({ ...board, height: 2 }, { fixedWidth });
    expect(result).toMatchObject({ status: 'optimal', layout: { width }, cost: width * 2 });
    if (!('layout' in result)) throw new Error(result.message);
    expect(result.layout.entities.slice(0, 4)).toEqual(
      board.entities.map((entity) => (entity.x === 3 ? { ...entity, x: width } : entity)),
    );
    expect(analyzeLaneRouting(result.layout.entities).satisfied).toBe(true);
  });

  it('preserves in-grid interfaces and replaces existing routing', async () => {
    const board = interfaces({ 0: 'A_' }, { 0: 'A_' });
    board.entities[0].x = 1;
    board.entities[1].x = 3;
    board.entities.push({ kind: 'belt', x: 2, y: 0, direction: 8 });
    const result = await solveLaneRouting(board);
    expect(result).toMatchObject({
      status: 'optimal',
      layout: {
        width: 4,
        entities: [
          board.entities[0],
          board.entities[1],
          { kind: 'belt', x: 2, y: 0, direction: 4 },
        ],
      },
    });
  });

  it('rejects mismatched item counts and proves a one-column swap impossible', async () => {
    expect(await solveLaneRouting(interfaces({ 0: 'AA' }, { 0: 'AB' }))).toMatchObject({
      status: 'infeasible',
    });
    expect(await solveLaneRouting(interfaces({ 0: 'AB' }, { 2: 'BA' }, 1))).toMatchObject({
      status: 'infeasible',
    });
  });

  it('honors cancellation before starting a search', async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(
      solveLaneRouting(interfaces({ 0: 'AB' }, { 2: 'BA' }), { signal: abort.signal }),
    ).rejects.toThrow();
  });
});
