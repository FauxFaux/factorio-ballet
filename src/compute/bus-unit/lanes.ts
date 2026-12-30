import { isItem, type ResourceId } from '../../types.ts';
import { laneRoutingCase } from '../routing/lane-routing-width.ts';
import { splitFluidCount } from './fluids.ts';
import {
  placeMachines,
  type BusPlacement,
  type DirectTransfer,
  type Position,
  type Side,
} from './placement.ts';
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

const sides: Side[] = ['north', 'south'];
// Two accessible belts per side, with four output taps shared across the machine.
const reachableLanes = 4;

// Moving an established belt is substantially more work than keeping a spare belt
// position or using a long inserter. Use these weights in both placement and ranking.
const costWeights = {
  beltSpan: 1.6,
  laneStart: 0.8,
  insertion: 0.2,
  longTap: 0.4,
  nearDrop: 0.7,
  rearrangement: 4,
  laneMove: 2,
  crossing: 12,
  splitFluid: 12,
  outside: 100,
};

export interface BusLane extends LaneRates {
  side: Side;
  slot: number;
  previous?: number;
  /** Assigned face tile for a tap on a fluid-using machine. */
  offset?: number;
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
  taps: number;
  tracks: BusLane[];
  northWidth: number;
  southWidth: number;
  cost: number;
}

export interface BusStep extends Position {
  row: number;
  north: BusLane[];
  south: BusLane[];
  rearrange: boolean;
  /** Tiles reserved before this machine for lane routing. */
  rearrangementWidth: number;
}

export interface BusEstimate extends Costs {
  speed: number;
  cost: number;
  laneStarts: number;
  splitFluids: number;
  steps: BusStep[];
  transfers: DirectTransfer[];
  width: number;
  northWidth: number;
  southWidth: number;
  overflow: boolean;
}

/** Compute a lane sketch at one speed, using the same machine order at every speed. */
export function estimateBus(
  problem: BusProblem,
  layout: number[] | BusPlacement,
  speed: number,
  keepSteps = false,
): BusEstimate {
  const placement = Array.isArray(layout) ? placeMachines(problem, layout, 'belt') : layout;
  if (!placement.feasible) throw new RangeError('A bus input needs a producer further east.');
  const { order } = placement;
  const forward = new Map(
    [...problem.supply].filter(([id]) => isItem(id)).map(([id, rate]) => [id, rate * speed]),
  );
  const returns = new Map(
    [...problem.returns].filter(([id]) => isItem(id)).map(([id, rate]) => [id, rate * speed]),
  );
  const result: BusEstimate = {
    speed,
    cost: 0,
    laneStarts: 0,
    splitFluids: splitFluidCount(placement.machines),
    steps: [],
    transfers: keepSteps ? placement.transfers.map((t) => ({ ...t, rate: t.rate * speed })) : [],
    width: 0,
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
  const demands: LaneRates[][] = [];
  for (const machine of placement.machines) {
    const nextForward = new Map(forward);
    const nextReturn = new Map(returns);
    for (const [id, rate] of machine.inputs) {
      nextForward.set(id, (forward.get(id) ?? 0) - rate * speed);
    }
    for (const [id, rate] of machine.outputs) {
      if (returns.has(id)) nextReturn.set(id, (returns.get(id) ?? 0) - rate * speed);
      else nextForward.set(id, (forward.get(id) ?? 0) + rate * speed);
    }
    const east = laneRates(forward, nextForward, problem.laneCapacity, false);
    const west = laneRates(returns, nextReturn, problem.laneCapacity, true);
    if (!east || !west) {
      return { ...result, steps: [], transfers: [], cost: 1e5, overflow: true };
    }
    demands.push([...east, ...west]);
    for (const [id, rate] of nextForward) forward.set(id, rate);
    for (const [id, rate] of nextReturn) returns.set(id, rate);
  }

  let previous: BusLane[] = [];
  const steps: BusStep[] = [];
  for (const [i, row] of order.entries()) {
    const machine = placement.machines[i];
    const banks = assignBanks(
      demands[i],
      previous,
      placement.sides,
      machine.locked,
      upcomingTaps(demands, placement, i),
      faceLimits(machine),
    );
    if (!banks) return { ...result, transfers: [], cost: 1e5, overflow: true };
    steps.push({
      row,
      x: machine.x,
      y: machine.y,
      side: machine.side,
      direction: machine.direction,
      fluidTaps: machine.fluidTaps?.map((tap) => ({ ...tap, rate: tap.rate * speed })),
      north: banks.tracks.filter((lane) => lane.side === 'north'),
      south: banks.tracks.filter((lane) => lane.side === 'south'),
      rearrange: false,
      rearrangementWidth: 0,
    });
    previous = banks.tracks;
  }
  preferFarDrops(steps);

  // Lane orientations are chosen over entire continuous belt runs. Reconnect the cuts
  // before scoring their resulting slot positions and drawing rearrangements.
  let previousSlots = new Map<string, number>();
  // A direct link replaces two inserters only when both belt taps disappear.
  let insertions = placement.transfers.length;
  let lengthCost = 0;
  let movedLanes = 0;
  let routingColumns = 0;
  const bankEnds = { north: 0, south: 0 };
  for (const [i, step] of steps.entries()) {
    const tracks = [...step.north, ...step.south];
    for (const lane of tracks) lane.previous = previousSlots.get(lane.id);
    const banks = measureBanks(tracks, faceLimits(step));
    assignTapOffsets(step);
    step.rearrangementWidth = rearrangementWidth(tracks);
    step.rearrange = step.rearrangementWidth > 0;
    routingColumns += step.rearrangementWidth;
    step.x += routingColumns;
    result.width = Math.max(result.width, step.x + 3);
    result.lanes = Math.max(result.lanes, banks.lanes);
    result.northWidth = Math.max(result.northWidth, banks.northWidth);
    result.southWidth = Math.max(result.southWidth, banks.southWidth);
    // Each new material lane needs its own loading and termination, even when
    // it occupies a slot freed by a different material at the preceding machine.
    result.laneStarts += tracks.filter(
      (lane) => lane.before <= epsilon && lane.after > epsilon,
    ).length;
    insertions += banks.taps + (step.fluidTaps?.length ?? 0);
    result.long += banks.long;
    result.nearDrops += banks.nearDrops;
    result.relocations += Number(step.rearrange);
    movedLanes += banks.relocations;
    result.crossings += banks.crossings;
    result.outside += banks.outside;
    for (const side of sides) {
      if (step.side && step.side !== side) continue;
      const end = bankEnd(steps, i);
      const width = side === 'north' ? banks.northWidth : banks.southWidth;
      lengthCost += (Math.ceil(width / 2) * (end - bankEnds[side])) / 3;
      bankEnds[side] = end;
    }
    previousSlots = new Map(
      tracks.filter((lane) => lane.after > epsilon).map((lane) => [lane.id, lane.slot]),
    );
  }
  if (placement.kind === 'stacked') result.lanes = peakStackedLanes(steps);
  if (keepSteps) result.steps = steps;

  const count = order.length;
  // Score belt span and routing work together. Beyond-reach taps need a different physical plan.
  result.cost =
    3 * result.lanes +
    costWeights.splitFluid * result.splitFluids +
    (costWeights.beltSpan * lengthCost +
      costWeights.laneStart * result.laneStarts +
      costWeights.insertion * insertions +
      costWeights.longTap * result.long +
      costWeights.nearDrop * result.nearDrops +
      costWeights.rearrangement * result.relocations +
      costWeights.laneMove * movedLanes +
      costWeights.crossing * result.crossings +
      costWeights.outside * result.outside) /
      count +
    (result.outside ? costWeights.outside : 0);
  return result;
}

/** Machine indices in west-to-east order as seen from one bank. */
export function bankIndices(steps: BusStep[], side: Side) {
  return steps.flatMap((step, i) => (!step.side || step.side === side ? [i] : []));
}

/** Merge the two banks' physical spans. In a stack, an upper output belt
 * can start before a lower ingredient belt ends, even though the producer
 * steps all precede the consumers in production order. */
function peakStackedLanes(steps: BusStep[]) {
  const north = bankIndices(steps, 'north');
  const south = bankIndices(steps, 'south');
  let peak = 0;
  let n = 0;
  let s = 0;
  while (n < north.length && s < south.length) {
    peak = Math.max(peak, steps[north[n]].north.length + steps[south[s]].south.length);
    const northEnd = bankEnd(steps, north[n]);
    const southEnd = bankEnd(steps, south[s]);
    if (northEnd <= southEnd) n++;
    if (southEnd <= northEnd) s++;
  }
  return peak;
}

/** Divide the nine-tile upper bank evenly between its two offset machines. */
export function bankEnd(steps: BusStep[], index: number) {
  const step = steps[index];
  if (step.side !== 'north') return step.x + 3;
  return step.x + (steps[index + 1]?.side === 'north' ? 3.5 : 4);
}

interface BeltRun {
  stations: { index: number; belt: number; lanes: BusLane[] }[];
}

/** A belt's two lanes can be exchanged throughout a continuous run without moving the belt. */
function preferFarDrops(steps: BusStep[]) {
  for (const side of sides) {
    const byStep = steps.map((step) => new Map(step[side].map((lane) => [lane.id, lane])));
    const runs: BeltRun[] = [];
    let active = new Map<number, BeltRun>();
    for (const [index, step] of steps.entries()) {
      const groups = new Map<number, BusLane[]>();
      for (const lane of step[side]) {
        const belt = Math.floor(lane.slot / 2);
        const group = groups.get(belt);
        if (group) group.push(lane);
        else groups.set(belt, [lane]);
      }
      const next = new Map<number, BeltRun>();
      for (const [belt, lanes] of groups) {
        const previousBelts = lanes.flatMap((lane) =>
          lane.previous === undefined ? [] : [Math.floor(lane.previous / 2)],
        );
        // A whole belt can shift sideways while retaining its lane orientation.
        const previousBelt = previousBelts.includes(belt)
          ? belt
          : previousBelts.length === 2 && previousBelts[0] === previousBelts[1]
            ? previousBelts[0]
            : undefined;
        let run = previousBelt === undefined ? undefined : active.get(previousBelt);
        if (!run) {
          run = { stations: [] };
          runs.push(run);
        }
        run.stations.push({ index, belt, lanes });
        next.set(belt, run);
      }
      active = next;
    }

    for (const run of runs) {
      const lanes = run.stations.flatMap((station) => station.lanes);
      const drops = lanes.filter((lane) => lane.tap === 'output');
      // A singly occupied production or return belt need never switch between lanes.
      if (run.stations.every((station) => station.lanes.length === 1)) {
        if (drops.length || lanes.some((lane) => lane.returning)) {
          for (const lane of lanes) lane.slot |= 1;
        }
        continue;
      }
      const near = drops.filter((lane) => lane.slot % 2 === 0).length;
      if (near <= drops.length - near || crossingChange(run, byStep) > 0) continue;
      for (const lane of lanes) lane.slot ^= 1;
    }
  }
}

/** Swapping the pair only changes relative order where two lanes join or leave that belt. */
function crossingChange(run: BeltRun, byStep: Map<string, BusLane>[]): number {
  let change = 0;
  for (const [stationIndex, { index, lanes }] of run.stations.entries()) {
    if (lanes.length !== 2) continue;
    const [a, b] = lanes;
    for (const offset of [-1, 1]) {
      const neighbor = byStep[index + offset];
      const otherA = neighbor?.get(a.id);
      const otherB = neighbor?.get(b.id);
      if (!otherA || !otherB) continue;
      const connected =
        offset < 0
          ? a.before > epsilon &&
            b.before > epsilon &&
            otherA.after > epsilon &&
            otherB.after > epsilon
          : a.after > epsilon &&
            b.after > epsilon &&
            otherA.before > epsilon &&
            otherB.before > epsilon;
      if (!connected) continue;
      // Both ends of the same continuing belt run are swapped together,
      // including when the whole belt changes position.
      const neighborBelt = run.stations[stationIndex + offset]?.belt;
      if (
        Math.floor(otherA.slot / 2) === neighborBelt &&
        Math.floor(otherB.slot / 2) === neighborBelt
      )
        continue;
      change += (a.slot - b.slot) * (otherA.slot - otherB.slot) < 0 ? -1 : 1;
    }
  }
  return change;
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

/** At the entrance to a direct group, reserve reach for later taps too.
 * Walk backwards so a retired lane cannot inherit the tap of a reused id. */
function upcomingTaps(demands: LaneRates[][], placement: BusPlacement, start: number) {
  if (placement.machines[start].locked) return;
  let end = start;
  while (placement.machines[end + 1]?.locked) end++;
  if (end === start) return;
  const taps = new Map<string, LaneRates>();
  for (let i = end; i > start; i--) {
    for (const lane of demands[i]) {
      if (lane.before <= epsilon) taps.delete(lane.id);
      else if (lane.tap) taps.set(lane.id, lane);
    }
  }
  return taps;
}

/** Allocate either direction on either side. A continuing lane stays on its side of the machines. */
function assignBanks(
  lanes: LaneRates[],
  previous: BusLane[],
  reserved: BusPlacement['sides'],
  locked: boolean,
  upcoming?: Map<string, LaneRates>,
  limits?: Record<Side, number>,
): Banks | undefined {
  const access = (lane: LaneRates) => (lane.tap ? lane : (upcoming?.get(lane.id) ?? lane));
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
    for (const side of sides) {
      for (const lane of occupied[side].values()) {
        const partner = occupied[side].get(lane.slot ^ 1);
        if (partner && incompatibleTaps(lane, partner)) return undefined;
      }
    }
    const priority = (lane: LaneRates) =>
      access(lane).tap === undefined ? 2 : (access(lane).tap === 'input') === inputFirst ? 0 : 1;
    waiting.sort(
      (a, b) =>
        priority(a) - priority(b) ||
        (old.get(a.id)?.slot ?? Infinity) - (old.get(b.id)?.slot ?? Infinity),
    );
    for (const lane of waiting) {
      const prior = old.get(lane.id);
      let best: { side: Side; slot: number; cost: number } | undefined;
      const fixed = prior?.side ?? reserved.get(lane.material);
      for (const side of fixed ? [fixed] : sides) {
        const slots = occupied[side];
        const width = Math.max(0, ...[...slots.keys()].map((slot) => slot + 1));
        const faceFull =
          limits &&
          lane.tap &&
          [...slots.values()].filter((track) => track.tap).length >= limits[side];
        // The lanes of a single physical belt must run in the same direction.
        for (let slot = 0; slot < Math.max(width, lanes.length) + 2; slot++) {
          if (slots.has(slot)) continue;
          const partner = slots.get(slot ^ 1);
          if (
            partner &&
            (partner.returning !== lane.returning ||
              incompatibleTaps(lane, partner) ||
              incompatibleTaps(access(lane), access(partner)))
          )
            continue;
          const extraBelts = Math.ceil(Math.max(width, slot + 1) / 2) - Math.ceil(width / 2);
          const cost =
            tapCost(access(lane), slot) +
            (faceFull ? costWeights.outside : 0) +
            0.14 * slot +
            0.45 * extraBelts +
            (prior && prior.slot !== slot ? costWeights.laneMove : 0) +
            (lane.returning === (side === 'south') ? 0 : 0.02);
          if (!best || cost < best.cost) best = { side, slot, cost };
        }
      }
      // There is always an empty belt beyond the current width.
      const { side, slot } = best!;
      occupied[side].set(slot, { ...lane, side, slot, previous: prior?.slot });
    }
    const banks = measureBanks([...occupied.north.values(), ...occupied.south.values()], limits);
    if (upcoming) {
      for (const lane of banks.tracks) {
        if (lane.tap || !upcoming.has(lane.id)) continue;
        banks.cost += tapCost(access(lane), lane.slot);
        if (lane.slot >= reachableLanes) banks.outside++;
      }
    }
    return banks;
  };
  if (locked) return place(true, false);
  const candidates = [place(true, false), place(false, false), place(false, true)].filter(
    (candidate) => candidate !== undefined,
  );
  return candidates.reduce((best, candidate) =>
    candidate.outside < best.outside ||
    (candidate.outside === best.outside && candidate.cost < best.cost)
      ? candidate
      : best,
  );
}

function incompatibleTaps(a: LaneRates, b: LaneRates): boolean {
  return a.tap !== undefined && b.tap !== undefined && a.tap !== b.tap;
}

function tapCost(lane: LaneRates, slot: number): number {
  if (!lane.tap) return 0;
  return (
    costWeights.longTap * Math.floor(slot / 2) +
    (lane.tap === 'output' && slot % 2 === 0 ? costWeights.nearDrop : 0) +
    (slot >= reachableLanes ? costWeights.outside : 0)
  );
}

/** Describe each bank that moves continuing lanes, in its direction of travel. */
export function busLaneRoutingCases(tracks: BusLane[]) {
  return sides.flatMap((side) => {
    const continuing = tracks.filter((lane) => lane.side === side && lane.previous !== undefined);
    if (continuing.every((lane) => lane.previous === lane.slot)) return [];
    const returning = continuing[0].returning;
    const routing = continuing.some((lane) => lane.returning !== returning)
      ? undefined
      : laneRoutingCase(
          continuing.map((lane) => ({
            from: returning ? lane.slot : lane.previous!,
            to: returning ? lane.previous! : lane.slot,
          })),
        );
    return [{ side, routing, width: routing?.width ?? 3 }];
  });
}

/** Both banks share the same horizontal gap. */
function rearrangementWidth(tracks: BusLane[]): number {
  return Math.max(0, ...busLaneRoutingCases(tracks).map(({ width }) => width));
}

function measureBanks(tracks: BusLane[], limits?: Record<Side, number>): Banks {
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
    taps.filter((track) => track.slot >= reachableLanes).length +
    Math.max(0, outputs.length - 4) +
    (limits
      ? sides.reduce(
          (sum, side) =>
            sum + Math.max(0, taps.filter((tap) => tap.side === side).length - limits[side]),
          0,
        )
      : 0);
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
    costWeights.beltSpan * (Math.ceil(northWidth / 2) + Math.ceil(southWidth / 2)) +
    costWeights.longTap * long +
    costWeights.nearDrop * nearDrops +
    (relocations ? costWeights.rearrangement : 0) +
    costWeights.laneMove * relocations +
    costWeights.crossing * crossings +
    costWeights.outside * outside;
  return {
    tracks,
    northWidth,
    southWidth,
    lanes: tracks.length,
    taps: taps.length,
    long,
    nearDrops,
    relocations,
    crossings,
    outside,
    cost,
  };
}

function faceLimits(machine: Position): Record<Side, number> | undefined {
  if (!machine.fluidTaps) return undefined;
  return {
    north: 3 - machine.fluidTaps.filter((tap) => tap.side === 'north').length,
    south: 3 - machine.fluidTaps.filter((tap) => tap.side === 'south').length,
  };
}

/** Use only face tiles that are free of the selected fluid connections. */
function assignTapOffsets(step: BusStep) {
  if (!step.fluidTaps) return;
  for (const side of sides) {
    const free = [0, 1, 2].filter(
      (offset) => !step.fluidTaps!.some((tap) => tap.side === side && tap.offset === offset),
    );
    for (const lane of step[side].filter((lane) => lane.tap).sort((a, b) => a.slot - b.slot)) {
      lane.offset = free.shift();
    }
  }
}
