import type { BoolVar, CpResult, IntVar, LinearExprLike, LiteralLike } from 'cp-sat-wasm';
import { add, directionVector, lanes, leftVector, scale } from '../../bp/belt-inserters.ts';
import type { BeltDirection, BeltLane } from '../../bp/belt-model.ts';
import type { Position } from '../../bp/decode.ts';
import type { LaneRoutingEntity, LaneRoutingState } from './lane-routing.ts';

const { CpModel, sum } = await import('cp-sat-wasm');
const directions: BeltDirection[] = [0, 4, 8, 12];

interface Port {
  item: IntVar;
  incoming: BoolVar[];
  outgoing: BoolVar[];
}

interface Facing {
  belt: BoolVar;
  entrance: BoolVar;
  exit: BoolVar;
  splitters: BoolVar[];
  surface: BoolVar;
  straight: BoolVar;
}

interface Tile extends Position {
  fixed?: LaneRoutingEntity;
  facing: Map<BeltDirection, Facing>;
  before: Record<BeltLane, Port>;
  after: Record<BeltLane, Port>;
}

/** One fixed-width board. Only the interfaces are fixed, including any inside the board. */
export function buildLaneModel(
  { width, height, undergroundReach, entities }: Required<LaneRoutingState>,
  items: string[],
  feasibilityOnly = false,
) {
  const model = new CpModel();
  const costs: LinearExprLike[] = [];
  const placements: { active: BoolVar; read: (solution: CpResult) => LaneRoutingEntity }[] = [];
  const tiles = new Map<number, Tile>();
  const key = ({ x, y }: Position) => x + (width + 2) * y;
  const at = (position: Position) =>
    position.x >= -1 && position.x <= width && position.y >= 0 && position.y < height
      ? tiles.get(key(position))
      : undefined;
  const port = (): Port => ({ item: model.newIntVar(1, items.length), incoming: [], outgoing: [] });
  const pair = () => ({ left: port(), right: port() });
  function addTile(position: Position, fixed?: LaneRoutingEntity) {
    const facing = new Map<BeltDirection, Facing>();
    for (const direction of directions) {
      facing.set(direction, {
        belt: model.newBoolVar(),
        entrance: model.newBoolVar(),
        exit: model.newBoolVar(),
        splitters: [],
        surface: model.newBoolVar(),
        straight: model.newBoolVar(),
      });
    }
    tiles.set(key(position), { ...position, fixed, facing, before: pair(), after: pair() });
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) addTile({ x, y });
  for (const entity of entities) addTile({ x: entity.x, y: entity.y }, entity);

  // An active arc carries exactly one full lane. At most one arc may enter or leave
  // each port, even when two sources carry the same material.
  function connect(from: Port, to: Port, ...requires: LiteralLike[]) {
    const active = model.newBoolVar();
    model.addBoolAnd(requires).onlyEnforceIf(active);
    model.addEquality(from.item, to.item).onlyEnforceIf(active);
    from.outgoing.push(active);
    to.incoming.push(active);
    return active;
  }

  // A filter can also name a material absent from this problem, sending everything
  // to the other line. Only one representative of that choice is necessary.
  let unused = 'Unused';
  while (items.includes(unused)) unused += '_';
  const filters = [...items, unused];
  function addSplitter(left: Tile, right: Tile, direction: BeltDirection) {
    const active = model.newBoolVar();
    left.facing.get(direction)!.splitters.push(active);
    right.facing.get(direction)!.splitters.push(active);
    const filter = model.newIntVar(1, filters.length);
    const filterLeft = model.newBoolVar();
    placements.push({
      active,
      read: (solution) => ({
        x: left.x,
        y: left.y,
        direction,
        kind: 'splitter',
        filter: filters[Number(solution.value(filter)) - 1],
        filterOutput: solution.booleanValue(filterLeft) ? 'left' : 'right',
      }),
    });
    costs.push(active.times(8));
    for (const input of [left, right])
      for (const output of [left, right]) {
        const matches = output === left ? filterLeft : filterLeft.not();
        for (const lane of lanes) {
          const from = input.before[lane];
          const used = connect(from, output.after[lane], active);
          model.add(from.item.eq(filter)).onlyEnforceIf([used, matches]);
          model.add(from.item.ne(filter)).onlyEnforceIf([used, matches.not()]);
        }
      }
  }

  const partners = new Map<BoolVar, BoolVar[]>();
  for (const tile of tiles.values()) {
    if (tile.fixed) continue;
    for (const [direction, face] of tile.facing) {
      const right = at(add(tile, scale(leftVector(direction), -1)));
      if (right && !right.fixed) addSplitter(tile, right, direction);
      partners.set(face.entrance, []);
      partners.set(face.exit, []);
    }
  }
  // Consider pairs in the same shortest-first order as buildBeltGraph. If both
  // endpoints exist, either this pair wins or a closer pair already claimed one.
  const maxDistance = Math.min(undergroundReach + 1, Math.max(width, height) - 1);
  for (let distance = 1; distance <= maxDistance; distance++) {
    for (const tile of tiles.values()) {
      if (tile.fixed) continue;
      for (const [direction, { entrance }] of tile.facing) {
        const endPosition = add(tile, scale(directionVector(direction), distance));
        if (endPosition.x < 0 || endPosition.x >= width) continue;
        const end = at(endPosition);
        if (!end || end.fixed) continue;
        const exit = end.facing.get(direction)!.exit;
        const active = model.newBoolVar();
        const starts = partners.get(entrance)!;
        const ends = partners.get(exit)!;
        model.addBoolOr([entrance.not(), exit.not(), ...starts, ...ends, active]);
        starts.push(active);
        ends.push(active);
        for (const lane of lanes) connect(tile.after[lane], end.before[lane], active);
      }
    }
  }
  for (const [endpoint, pairs] of partners) model.addEquality(sum(pairs), endpoint);

  const full = model.newBoolVar();
  model.addEquality(full, 1);
  for (const tile of tiles.values()) {
    const { x, y, fixed } = tile;
    const occupied: BoolVar[] = [];
    const splitters: BoolVar[] = [];
    for (const [direction, face] of tile.facing) {
      const { belt, entrance, exit } = face;
      occupied.push(belt, entrance, exit, ...face.splitters);
      splitters.push(...face.splitters);
      const aligned = fixed?.direction === direction;
      model.addEquality(
        face.surface,
        sum([belt, exit, ...face.splitters, Number(aligned && fixed?.kind === 'source')]),
      );
      model.addEquality(
        face.straight,
        sum([belt, entrance, ...face.splitters, Number(aligned && fixed?.kind === 'sink')]),
      );
      if (fixed) continue;
      costs.push(belt, entrance.times(5));
      placements.push(
        { active: belt, read: () => ({ x, y, direction, kind: 'belt' }) },
        { active: entrance, read: () => ({ x, y, direction, kind: 'underground-input' }) },
        { active: exit, read: () => ({ x, y, direction, kind: 'underground-output' }) },
      );
    }
    if (fixed) model.addEquality(sum(occupied), 0);
    else model.addAtMostOne(occupied);
    for (const lane of lanes) {
      if (fixed?.kind === 'source' || fixed?.kind === 'sink') {
        const source = fixed.kind === 'source';
        const boundary = source ? tile.after[lane] : tile.before[lane];
        const item = fixed.items[lane];
        if (item) {
          model.addEquality(boundary.item, items.indexOf(item) + 1);
          (source ? boundary.incoming : boundary.outgoing).push(full);
        }
      } else {
        const pass = connect(tile.before[lane], tile.after[lane], ...splitters.map((s) => s.not()));
        model.addBoolOr([pass.not(), ...occupied]);
      }
    }
  }

  for (const target of tiles.values()) {
    if (target.fixed?.kind === 'source') continue;
    for (const [direction, face] of target.facing) {
      const behind = at(add(target, scale(directionVector(direction), -1)));
      const primary = behind?.facing.get(direction)!.surface;
      if (behind && primary) {
        for (const lane of lanes)
          connect(behind.after[lane], target.before[lane], primary, face.straight);
      }
      if (target.fixed) continue;
      for (const side of lanes) {
        const lateral = scale(leftVector(direction), side === 'left' ? 1 : -1);
        const neighbour = at(add(target, lateral));
        if (!neighbour) continue;
        const approach = ((direction + (side === 'left' ? 4 : 12)) % 16) as BeltDirection;
        const feeding = neighbour.facing.get(approach)!.surface;
        const opposite = at(add(target, scale(lateral, -1)))?.facing.get(
          ((approach + 8) % 16) as BeltDirection,
        )!.surface;
        // An empty belt still changes a bend into a T-junction.
        const otherFeeds = [primary, opposite].filter((f): f is BoolVar => !!f);
        const turns = lanes.map((lane) =>
          connect(
            neighbour.after[lane],
            target.before[lane],
            feeding,
            face.belt,
            ...otherFeeds.map((f) => f.not()),
          ),
        );
        const bend = model.newBoolVar();
        model.addMaxEquality(bend, turns);
        costs.push(bend);
        for (const lane of lanes) {
          const sideLoad = connect(neighbour.after[lane], target.before[side], feeding);
          // The exposed half is reversed at an underground exit.
          const underground = lane === side ? face.exit : face.entrance;
          model.addBoolOr([face.belt, underground]).onlyEnforceIf(sideLoad);
          model.addBoolOr([underground, ...otherFeeds]).onlyEnforceIf(sideLoad);
          costs.push(sideLoad);
        }
      }
    }
  }
  // A finite graph with these degrees decomposes into source-to-sink paths
  // and isolated cycles. The latter cannot consume a source or supply a sink.
  for (const tile of tiles.values())
    for (const lane of lanes) {
      for (const p of [tile.before[lane], tile.after[lane]]) {
        model.addAtMostOne(p.incoming);
        model.addAtMostOne(p.outgoing);
        model.addEquality(sum(p.incoming), sum(p.outgoing));
      }
    }
  if (!feasibilityOnly) model.minimize(sum(costs));
  return {
    model,
    read: (solution: CpResult) => [
      ...entities,
      ...placements.filter((p) => solution.booleanValue(p.active)).map((p) => p.read(solution)),
    ],
  };
}
