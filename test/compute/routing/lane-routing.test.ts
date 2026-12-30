import { describe, expect, it } from 'vitest';
import type { BeltDirection, SplitterLine } from '../../../src/bp/belt-model.ts';
import {
  analyzeLaneRouting,
  laneRoutingFootprint,
  laneRoutingPlacementError,
  type LaneRoutingEntity,
} from '../../../src/compute/routing/lane-routing.ts';

function endpoint(
  kind: 'source' | 'sink',
  x: number,
  y: number,
  left: string,
  right: string,
  direction: BeltDirection = 4,
): LaneRoutingEntity {
  return { kind, x, y, direction, items: { left, right } };
}

function belt(x: number, y: number, direction: BeltDirection = 4): LaneRoutingEntity {
  return { kind: 'belt', x, y, direction };
}

function underground(
  kind: 'underground-input' | 'underground-output',
  x: number,
  y: number,
  direction: BeltDirection = 4,
): LaneRoutingEntity {
  return { kind, x, y, direction };
}

describe('lane routing', () => {
  it('preserves the left and right lanes on straight belts and around ordinary turns', () => {
    const result = analyzeLaneRouting([
      endpoint('source', -1, 1, 'A', 'B'),
      belt(0, 1),
      belt(1, 1, 0),
      endpoint('sink', 1, 0, 'A', 'B', 0),
    ]);
    expect(result.satisfied).toBe(true);
    expect(result.paths.map(({ trace }) => trace.connections.map(({ kind }) => kind))).toEqual([
      ['forward', 'turn', 'forward'],
      ['forward', 'turn', 'forward'],
    ]);
    expect(result.sinks.map(({ received }) => received)).toEqual([['A'], ['B']]);
  });

  it('feeds the near lane at a T-junction and marks two full lanes merging as a conflict', () => {
    const entities = [
      endpoint('source', -1, 2, 'A', ''),
      belt(0, 2),
      belt(1, 2),
      endpoint('source', 1, 3, 'B', '', 0),
      endpoint('sink', 2, 2, 'A', 'B'),
    ];
    const result = analyzeLaneRouting(entities);
    expect(result.satisfied).toBe(true);
    expect(result.paths[1].trace.connections[0]).toMatchObject({
      kind: 'sideload',
      from: { entityNumber: 3, lane: 'left' },
      to: { entityNumber: 2, lane: 'right' },
    });

    const merged = analyzeLaneRouting([
      ...entities.slice(0, 3),
      endpoint('source', 1, 3, 'B', 'B', 0),
      entities[4],
    ]);
    expect(merged.satisfied).toBe(false);
    expect(merged.sinks[1]).toMatchObject({ received: ['B', 'B'], satisfied: false });
    expect(merged.conflicts[0]).toMatchObject({ entityNumber: 2, lane: 'right' });
  });

  it('sideloads only the exposed lane of underground inputs and outputs and preserves tunnelling lanes', () => {
    const entities = [
      underground('underground-input', 1, 2),
      underground('underground-output', 3, 2),
      endpoint('source', 1, 3, 'B', 'C', 0),
      endpoint('source', 3, 1, 'D', '', 8),
      endpoint('sink', 4, 2, 'D', 'B'),
      belt(2, 2, 0),
    ];
    const result = analyzeLaneRouting(entities, 1);
    expect(result.sinks.every(({ satisfied }) => satisfied)).toBe(true);
    expect(result.satisfied).toBe(false);
    expect(
      result.paths.map(({ item, trace }) => [item, trace.connections.map(({ kind }) => kind)]),
    ).toEqual([
      ['B', ['sideload', 'underground', 'forward']],
      ['C', []],
      ['D', ['sideload', 'forward']],
    ]);
    expect(result.graph.undergroundPairs).toEqual([
      { inputEntityNumber: 0, outputEntityNumber: 1, span: 3 },
    ]);
    entities[2] = endpoint('source', 1, 3, 'B', '', 0);
    expect(analyzeLaneRouting(entities, 1).satisfied).toBe(true);
    expect(analyzeLaneRouting(entities, 0).sinks[1].received).toEqual([]);
  });

  it.each([
    [1, 'left'],
    [1, 'right'],
    [2, 'left'],
    [2, 'right'],
  ] as const)(
    'filters either input row %s to output %s without changing physical lanes',
    (row, output: SplitterLine) => {
      const result = analyzeLaneRouting([
        endpoint('source', 0, row, 'A', 'B'),
        { kind: 'splitter', x: 1, y: 1, direction: 4, filter: 'A', filterOutput: output },
        endpoint('sink', 2, 1, output === 'left' ? 'A' : '', output === 'left' ? '' : 'B'),
        endpoint('sink', 2, 2, output === 'right' ? 'A' : '', output === 'right' ? '' : 'B'),
      ]);
      expect(result.satisfied).toBe(true);
      expect(
        result.paths.every(({ trace }) =>
          trace.connections.every(({ from, to }) => from.lane === to.lane),
        ),
      ).toBe(true);
    },
  );

  it('checks empty sinks and rejects unconsumed items even when the sinks themselves match', () => {
    const result = analyzeLaneRouting([
      endpoint('source', -1, 1, 'A', 'B'),
      belt(0, 1),
      endpoint('sink', 1, 1, 'A', ''),
    ]);
    expect(result.sinks[1]).toMatchObject({ expected: '', received: ['B'], satisfied: false });
    expect(result.satisfied).toBe(false);
    const stranded = analyzeLaneRouting([
      endpoint('source', -1, 0, 'C', ''),
      endpoint('source', -1, 1, 'A', ''),
      belt(0, 1),
      endpoint('sink', 1, 1, 'A', ''),
    ]);
    expect(stranded.sinks.every(({ satisfied }) => satisfied)).toBe(true);
    expect(stranded.satisfied).toBe(false);
  });

  it('detects source paths trapped in a belt loop', () => {
    const result = analyzeLaneRouting([
      endpoint('source', 0, 1, 'A', ''),
      belt(1, 1),
      belt(2, 1, 8),
      belt(2, 2, 12),
      belt(1, 2, 0),
    ]);
    expect(result.paths[0].trace.stop).toBe('cycle');
    expect(result.satisfied).toBe(false);
  });

  it('reserves both rotated splitter tiles and the external interface columns', () => {
    const splitter: LaneRoutingEntity = {
      kind: 'splitter',
      x: 1,
      y: 1,
      direction: 8,
      filter: 'A',
      filterOutput: 'left',
    };
    expect(laneRoutingFootprint(splitter)).toEqual([
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ]);
    expect(laneRoutingPlacementError(splitter, [belt(0, 1)], 5, 5)).toBeTruthy();
    expect(laneRoutingPlacementError(endpoint('source', -1, 1, 'A', ''), [], 5, 5)).toBeUndefined();
    expect(laneRoutingPlacementError(endpoint('sink', 5, 1, 'A', ''), [], 5, 5)).toBeUndefined();
    expect(
      laneRoutingPlacementError(endpoint('source', 5, 1, 'A', '', 12), [], 5, 5),
    ).toBeUndefined();
    expect(
      laneRoutingPlacementError(endpoint('sink', -1, 1, 'A', '', 12), [], 5, 5),
    ).toBeUndefined();
    expect(
      laneRoutingPlacementError(endpoint('source', -1, 1, 'A', '', 12), [], 5, 5),
    ).toBeTruthy();
    expect(laneRoutingPlacementError(endpoint('sink', 5, 1, 'A', '', 12), [], 5, 5)).toBeTruthy();
    expect(laneRoutingPlacementError(belt(-1, 1), [], 5, 5)).toBeTruthy();
  });
});
