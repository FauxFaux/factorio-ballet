import { buildBeltGraph } from '../../bp/belt.ts';
import { add, laneRef, lanes, leftVector, scale } from '../../bp/belt-inserters.ts';
import {
  beltLaneKey,
  type BeltDirection,
  type BeltGraph,
  type BeltLane,
  type BeltLaneRef,
  type BeltTrace,
  type SplitterLine,
} from '../../bp/belt-model.ts';
import { traceBeltPaths } from '../../bp/belt-trace.ts';
import type { Entity, Position } from '../../bp/decode.ts';

interface LaneRoutingTile extends Position {
  direction: BeltDirection;
}

export type LaneRoutingEntity = LaneRoutingTile &
  (
    | { kind: 'source' | 'sink'; items: Record<BeltLane, string> }
    | { kind: 'belt' | 'underground-input' | 'underground-output' }
    | { kind: 'splitter'; filter: string; filterOutput: SplitterLine }
  );

export interface LaneRoutingState {
  width?: number;
  height?: number;
  /** Number of hidden tiles a tunnel can span. */
  undergroundReach?: number;
  entities?: LaneRoutingEntity[];
}

export const laneRoutingDefaults = {
  width: 5,
  height: 5,
  undergroundReach: 4,
};

export function laneRoutingFootprint(entity: LaneRoutingEntity): Position[] {
  const { x, y } = entity;
  const anchor = { x, y };
  return entity.kind === 'splitter'
    ? [anchor, add(anchor, scale(leftVector(entity.direction), -1))]
    : [anchor];
}

/** The anchor of a splitter is its left input/output line, relative to its travel direction. */
export function laneRoutingBlueprintEntity(entity: LaneRoutingEntity, index: number): Entity {
  const [anchor, other] = laneRoutingFootprint(entity);
  return {
    entity_number: index,
    position: other
      ? scale(add(add(anchor, other), { x: 1, y: 1 }), 0.5)
      : add(anchor, { x: 0.5, y: 0.5 }),
    direction: entity.direction,
    name:
      entity.kind === 'splitter'
        ? 'splitter'
        : entity.kind === 'underground-input' || entity.kind === 'underground-output'
          ? 'underground-belt'
          : 'transport-belt',
    ...(entity.kind === 'underground-input'
      ? { type: 'input' as const }
      : entity.kind === 'underground-output'
        ? { type: 'output' as const }
        : {}),
  };
}

export function laneRoutingPlacementError(
  entity: LaneRoutingEntity,
  entities: LaneRoutingEntity[],
  width: number,
  height: number,
  ignoreIndex?: number,
): string | undefined {
  const footprint = laneRoutingFootprint(entity);
  for (const tile of footprint) {
    const boundary =
      (tile.x === -1 &&
        ((entity.kind === 'source' && entity.direction === 4) ||
          (entity.kind === 'sink' && entity.direction === 12))) ||
      (tile.x === width &&
        ((entity.kind === 'source' && entity.direction === 12) ||
          (entity.kind === 'sink' && entity.direction === 4)));
    if (tile.y < 0 || tile.y >= height || (!boundary && (tile.x < 0 || tile.x >= width)))
      return 'The entity must fit in the grid or its matching boundary column.';
    if (
      entities.some(
        (other, index) =>
          index !== ignoreIndex &&
          laneRoutingFootprint(other).some(({ x, y }) => x === tile.x && y === tile.y),
      )
    )
      return 'That tile is occupied.';
  }
}

export interface LaneSourceTrace {
  item: string;
  source: BeltLaneRef;
  trace: BeltTrace;
}

export interface LaneSinkStatus {
  sink: BeltLaneRef;
  expected: string;
  received: string[];
  satisfied: boolean;
}

export interface LaneRoutingResult {
  graph: BeltGraph;
  paths: LaneSourceTrace[];
  sinks: LaneSinkStatus[];
  /** All source lanes visiting a lane, including independent sources of the same item. */
  contents: Map<string, LaneSourceTrace[]>;
  conflicts: BeltLaneRef[];
  satisfied: boolean;
}

/** Follow one full lane of each source through the layout's item-dependent graph. */
export function analyzeLaneRouting(
  entities: LaneRoutingEntity[],
  undergroundReach = laneRoutingDefaults.undergroundReach,
): LaneRoutingResult {
  const sourceEntityNumbers = new Set<number>();
  const sinkEntityNumbers = new Set<number>();
  entities.forEach((entity, index) => {
    if (entity.kind === 'source') sourceEntityNumbers.add(index);
    if (entity.kind === 'sink') sinkEntityNumbers.add(index);
  });
  const graph = buildBeltGraph(entities.map(laneRoutingBlueprintEntity), {
    sourceEntityNumbers,
    sinkEntityNumbers,
    undergroundBeltReach: undergroundReach,
  });
  const graphsByItem = new Map<string, BeltGraph>();
  const paths: LaneSourceTrace[] = [];
  const contents = new Map<string, LaneSourceTrace[]>();
  const conflicts: BeltLaneRef[] = [];
  for (const entityNumber of sourceEntityNumbers) {
    const entity = entities[entityNumber];
    if (entity.kind !== 'source') continue;
    for (const lane of lanes) {
      const item = entity.items[lane];
      if (!item) continue;
      let itemGraph = graphsByItem.get(item);
      if (!itemGraph) {
        itemGraph = {
          ...graph,
          connections: graph.connections.filter(({ from, to, kind }) => {
            if (kind !== 'splitter') return true;
            const splitter = entities[from.entityNumber];
            if (splitter.kind !== 'splitter') return false;
            // Filters sort by item and choose a belt line; the lane itself does not change.
            return (item === splitter.filter) === (to.line === splitter.filterOutput);
          }),
        };
        graphsByItem.set(item, itemGraph);
      }
      const source = laneRef(entityNumber, 'left', lane);
      for (const trace of traceBeltPaths(itemGraph, source)) {
        const path = { item, source, trace };
        paths.push(path);
        const visited = new Set<string>();
        for (const ref of trace.lanes) {
          const key = beltLaneKey(ref);
          if (visited.has(key)) continue;
          visited.add(key);
          const existing = contents.get(key) ?? [];
          if (existing.length === 1) conflicts.push(ref);
          existing.push(path);
          contents.set(key, existing);
        }
      }
    }
  }

  const sinks: LaneSinkStatus[] = [];
  for (const entityNumber of sinkEntityNumbers) {
    const entity = entities[entityNumber];
    if (entity.kind !== 'sink') continue;
    for (const lane of lanes) {
      const sink = laneRef(entityNumber, 'left', lane);
      const expected = entity.items[lane];
      const received = (contents.get(beltLaneKey(sink)) ?? []).map(({ item }) => item);
      sinks.push({
        sink,
        expected,
        received,
        satisfied: expected
          ? received.length === 1 && received[0] === expected
          : received.length === 0,
      });
    }
  }
  return {
    graph,
    paths,
    contents,
    conflicts,
    sinks,
    satisfied:
      sinks.length > 0 &&
      sinks.every(({ satisfied }) => satisfied) &&
      conflicts.length === 0 &&
      paths.every(
        ({ trace }) =>
          trace.stop === 'end' && sinkEntityNumbers.has(trace.lanes.at(-1)!.entityNumber),
      ),
  };
}
