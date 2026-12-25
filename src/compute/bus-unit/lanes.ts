import type { ResourceId } from '../../types.ts';
import type { BusProblem } from './search.ts';

const epsilon = 1e-8;
// Bound the sketch even when a cell's external throughput is enormous.
const maxLanes = 48;

interface LaneRates {
  id: string;
  material: ResourceId;
  before: number;
  after: number;
  tap?: 'input' | 'output';
  returning: boolean;
}

type Side = 'north' | 'south';
const sides: Side[] = ['north', 'south'];
// Two accessible belts per side, with four output taps shared across the machine.
const reachableLanes = 4;

export interface BusLane extends LaneRates {
  side: Side;
  slot: number;
  previous?: number;
}

interface Costs {
  lanes: number;
  long: number;
  nearDrops: number;
  relocations: number;
  crossings: number;
  outside: number;
}

interface Banks extends Costs {
  tracks: BusLane[];
  northWidth: number;
  southWidth: number;
  cost: number;
}

export interface BusStep {
  row: number;
  north: BusLane[];
  south: BusLane[];
  rearrange: boolean;
}

export interface BusEstimate extends Costs {
  speed: number;
  cost: number;
  steps: BusStep[];
  northWidth: number;
  southWidth: number;
  overflow: boolean;
}

/** Compute a lane sketch at one speed, using the same machine order at every speed. */
export function estimateBus(
  problem: BusProblem,
  order: number[],
  speed: number,
  keepSteps = false,
): BusEstimate {
  const forward = new Map([...problem.supply].map(([id, rate]) => [id, rate * speed]));
  const returns = new Map([...problem.returns].map(([id, rate]) => [id, rate * speed]));
  const result: BusEstimate = {
    speed,
    cost: 0,
    steps: [],
    lanes: 0,
    long: 0,
    nearDrops: 0,
    relocations: 0,
    crossings: 0,
    outside: 0,
    northWidth: 0,
    southWidth: 0,
    overflow: false,
  };
  let previous: BusLane[] = [];
  let lengthCost = 0;
  for (const row of order) {
    const nextForward = new Map(forward);
    const nextReturn = new Map(returns);
    for (const [id, rate] of problem.inputs[row]) {
      nextForward.set(id, (forward.get(id) ?? 0) - rate * speed);
    }
    for (const [id, rate] of problem.outputs[row]) {
      if (returns.has(id)) nextReturn.set(id, (returns.get(id) ?? 0) - rate * speed);
      else nextForward.set(id, (forward.get(id) ?? 0) + rate * speed);
    }
    const east = laneRates(forward, nextForward, problem.laneCapacity, false);
    const west = laneRates(returns, nextReturn, problem.laneCapacity, true);
    if (!east || !west) {
      return { ...result, steps: [], cost: 1e5, overflow: true };
    }
    const banks = assignBanks([...east, ...west], previous);
    const rearrange = banks.relocations > 0;
    result.lanes = Math.max(result.lanes, banks.lanes);
    result.northWidth = Math.max(result.northWidth, banks.northWidth);
    result.southWidth = Math.max(result.southWidth, banks.southWidth);
    result.long += banks.long;
    result.nearDrops += banks.nearDrops;
    result.relocations += Number(rearrange);
    result.crossings += banks.crossings;
    result.outside += banks.outside;
    lengthCost += Math.ceil(banks.northWidth / 2) + Math.ceil(banks.southWidth / 2);
    if (keepSteps) {
      result.steps.push({
        row,
        north: banks.tracks.filter((lane) => lane.side === 'north'),
        south: banks.tracks.filter((lane) => lane.side === 'south'),
        rearrange,
      });
    }
    previous = banks.tracks;
    for (const [id, rate] of nextForward) forward.set(id, rate);
    for (const [id, rate] of nextReturn) returns.set(id, rate);
  }
  const count = order.length;
  // Width, length and extra rearrangement space are in rough assembler-width equivalents.
  // Beyond-reach taps dominate the score because they need a different physical plan.
  result.cost =
    3 * result.lanes +
    (lengthCost +
      0.4 * result.long +
      0.7 * result.nearDrops +
      0.75 * result.relocations +
      1.2 * result.crossings +
      50 * result.outside) /
      count +
    (result.outside ? 50 : 0);
  return result;
}

/** Fill each material's lanes in ordinal order; the change on a lane is its machine tap. */
function laneRates(
  before: Map<ResourceId, number>,
  after: Map<ResourceId, number>,
  capacity: number,
  returning: boolean,
): LaneRates[] | undefined {
  const lanes: LaneRates[] = [];
  for (const [material, end] of after) {
    const start = before.get(material) ?? 0;
    const count = Math.ceil((Math.max(start, end) - epsilon) / capacity);
    if (lanes.length + count > maxLanes) return undefined;
    for (let i = 0; i < count; i++) {
      const incoming = Math.max(0, Math.min(capacity, start - i * capacity));
      const outgoing = Math.max(0, Math.min(capacity, end - i * capacity));
      const delta = outgoing - incoming;
      lanes.push({
        id: material + '/' + i,
        material,
        returning,
        before: incoming,
        after: outgoing,
        tap: Math.abs(delta) <= epsilon ? undefined : returning || delta > 0 ? 'output' : 'input',
      });
    }
  }
  return lanes;
}

/** Allocate either direction on either side. A continuing lane stays on its side of the machines. */
function assignBanks(lanes: LaneRates[], previous: BusLane[]): Banks {
  const old = new Map(
    previous.filter((lane) => lane.after > epsilon).map((lane) => [lane.id, lane]),
  );
  const place = (keep: boolean, inputFirst: boolean) => {
    const occupied: Record<Side, Map<number, BusLane>> = {
      north: new Map(),
      south: new Map(),
    };
    const waiting = lanes.filter((lane) => {
      const prior = old.get(lane.id);
      if (!keep || prior === undefined) return true;
      occupied[prior.side].set(prior.slot, {
        ...lane,
        side: prior.side,
        slot: prior.slot,
        previous: prior.slot,
      });
      return false;
    });
    const priority = (lane: LaneRates) =>
      lane.tap === undefined ? 2 : (lane.tap === 'input') === inputFirst ? 0 : 1;
    waiting.sort(
      (a, b) =>
        priority(a) - priority(b) ||
        (old.get(a.id)?.slot ?? Infinity) - (old.get(b.id)?.slot ?? Infinity),
    );
    for (const lane of waiting) {
      const prior = old.get(lane.id);
      let best: { side: Side; slot: number; cost: number } | undefined;
      for (const side of prior ? [prior.side] : sides) {
        const slots = occupied[side];
        const width = Math.max(0, ...[...slots.keys()].map((slot) => slot + 1));
        // The lanes of a single physical belt must run in the same direction.
        for (let slot = 0; slot < Math.max(width, lanes.length) + 2; slot++) {
          if (slots.has(slot)) continue;
          const partner = slots.get(slot ^ 1);
          if (partner && partner.returning !== lane.returning) continue;
          const extraBelts = Math.ceil(Math.max(width, slot + 1) / 2) - Math.ceil(width / 2);
          const cost =
            tapCost(lane, slot) +
            0.14 * slot +
            0.45 * extraBelts +
            (prior && prior.slot !== slot ? 0.3 : 0) +
            (lane.returning === (side === 'south') ? 0 : 0.02);
          if (!best || cost < best.cost) best = { side, slot, cost };
        }
      }
      // There is always an empty belt beyond the current width.
      const { side, slot } = best!;
      occupied[side].set(slot, { ...lane, side, slot, previous: prior?.slot });
    }
    return measureBanks([...occupied.north.values(), ...occupied.south.values()]);
  };
  const candidates = [place(true, false), place(false, false), place(false, true)];
  return candidates.reduce((best, candidate) => (candidate.cost < best.cost ? candidate : best));
}

function tapCost(lane: LaneRates, slot: number): number {
  if (!lane.tap) return 0;
  return (
    0.4 * Math.floor(slot / 2) +
    (lane.tap === 'output' && slot % 2 === 0 ? 0.7 : 0) +
    (slot >= reachableLanes ? 50 : 0)
  );
}

function measureBanks(tracks: BusLane[]): Banks {
  const north = tracks.filter((track) => track.side === 'north');
  const south = tracks.filter((track) => track.side === 'south');
  const width = (bank: BusLane[]) =>
    bank.reduce((width, track) => Math.max(width, track.slot + 1), 0);
  const northWidth = width(north);
  const southWidth = width(south);
  const taps = tracks.filter((track) => track.tap);
  const long = taps.filter((track) => track.slot >= 2).length;
  const outputs = taps.filter((track) => track.tap === 'output');
  const nearDrops = outputs.filter((track) => track.slot % 2 === 0).length;
  const outside =
    taps.filter((track) => track.slot >= reachableLanes).length + Math.max(0, outputs.length - 4);
  const continuing = tracks.filter((track) => track.previous !== undefined);
  const relocations = continuing.filter((track) => track.previous !== track.slot).length;
  let crossings = 0;
  if (relocations) {
    for (let i = 0; i < continuing.length; i++) {
      const a = continuing[i];
      for (let j = i + 1; j < continuing.length; j++) {
        const b = continuing[j];
        if (a.side === b.side && (a.previous! - b.previous!) * (a.slot - b.slot) < 0) crossings++;
      }
    }
  }
  const cost =
    1.6 * (Math.ceil(northWidth / 2) + Math.ceil(southWidth / 2)) +
    0.4 * long +
    0.7 * nearDrops +
    (relocations ? 0.75 : 0) +
    0.3 * relocations +
    1.2 * crossings +
    50 * outside;
  return {
    tracks,
    northWidth,
    southWidth,
    lanes: tracks.length,
    long,
    nearDrops,
    relocations,
    crossings,
    outside,
    cost,
  };
}
