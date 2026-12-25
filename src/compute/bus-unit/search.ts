import type { Solution } from '../../solve/index.ts';
import { isFluid, isItem, type ResourceId } from '../../types.ts';
import {
  fluidLayouts,
  fluidLayoutSelections,
  type FluidLayout,
  type FluidMachine,
  type FluidSelection,
} from './fluids.ts';
import { estimateBus, type BusEstimate } from './lanes.ts';
import { placeMachines, type BusPlacement } from './placement.ts';

export const busSpeeds = [1, 1.5, 2, 3, 6] as const;
const epsilon = 1e-8;
const attempts = 1152;
const maxOrders = 384;
const maxMachines = 120;
const maxLinkTrials = 64;

export interface BusProblem {
  counts: number[];
  inputs: Map<ResourceId, number>[];
  outputs: Map<ResourceId, number>[];
  supply: Map<ResourceId, number>;
  returns: Map<ResourceId, number>;
  utilizations: number[];
  laneCapacity: number;
  fluidLayouts?: FluidLayout[][];
}

export interface BusDesign {
  label: string;
  placement: BusPlacement;
  order: number[];
  runs: number;
  repeats: number;
  estimates: BusEstimate[];
  score: number;
}

export type BusSearch =
  | { problem: BusProblem; sampled: number; designs: BusDesign[] }
  | { reason: string };

export function searchBus(
  solution: Solution,
  beltCapacity: number,
  machines?: readonly (FluidMachine | undefined)[],
): BusSearch {
  const problem = normalize(solution, beltCapacity, machines);
  if (typeof problem === 'string') return { reason: problem };

  const orders = sampleOrders(problem);
  if (!orders.length) return { reason: 'No forward machine order was found for these rates.' };

  const physical = physicalOrders(problem, orders);
  const candidates = fluidLayoutSelections(problem.fluidLayouts).flatMap((selection) =>
    layoutCandidates(problem, physical, selection),
  );

  const selected: BusDesign[] = [];
  const objectives: [string, Objective][] = [
    ['All-rounder', overall],
    ['Compact at current speed', baseline],
    ['Higher-speed bus', faster],
    ['Grouped or repeated', (design) => design.runs / design.repeats + baseline(design) * 0.12],
  ];
  for (const [label, objective] of objectives) {
    // Compare routes for the same order before applying the diversity filter.
    // Otherwise rejecting a duplicate winner can promote a worse route for it.
    const seen = new Set<number[]>();
    const best = candidates.toSorted(compareBy(objective)).find((candidate) => {
      if (seen.has(candidate.order)) return false;
      seen.add(candidate.order);
      return selected.every(
        (other) =>
          candidate.placement.kind !== other.placement.kind ||
          orderDistance(candidate.order, other.order) >= 0.25 ||
          Math.abs(candidate.runs - other.runs) >= 2 ||
          candidate.repeats !== other.repeats,
      );
    });
    if (best) selected.push({ ...best, label });
  }
  return { problem, sampled: physical.length, designs: selected };
}

function layoutCandidates(
  problem: BusProblem,
  physical: number[][],
  fluidSelection: FluidSelection,
): BusDesign[] {
  const candidates = physical
    .map((order) => placeMachines(problem, order, 'belt', undefined, fluidSelection))
    .filter((layout) => layout.feasible)
    .map((layout) => evaluate(problem, layout));
  const beltOrders = new Set(candidates.map((d) => d.order));
  for (const kind of ['adjacent', 'stacked'] as const) {
    // Use the potential direct rate only to shortlist orders. The resulting
    // placements compete on actual lane allocations, including their gaps.
    const options = physical.flatMap((order) => {
      const placement = placeMachines(problem, order, kind, undefined, fluidSelection);
      if (
        !placement.transfers.length ||
        (kind === 'stacked' && !placement.machines.some((m) => m.side)) ||
        !placement.feasible
      )
        return [];
      const rate = placement.transfers.reduce((sum, t) => sum + t.rate, 0);
      return [{ placement, rate }];
    });
    const full = options
      .sort((a, b) => b.rate - a.rate)
      .slice(0, 32)
      .map(({ placement }) => evaluate(problem, placement));
    candidates.push(...full);
    // Keep subset search out of the 384-order inner loop.
    const seeds = new Set<BusDesign>();
    for (const objective of insertionObjectives) {
      const best = full.toSorted(compareBy(objective))[0];
      if (best) seeds.add(best);
    }
    // Access to the no-insertion alternative makes these orders especially
    // useful at baseline, even if a compulsory handoff wins at higher speeds.
    const optional = full.filter((d) => beltOrders.has(d.order)).sort(compareBy(baseline))[0];
    if (optional) seeds.add(optional);
    for (const seed of seeds) candidates.push(...insertionVariants(problem, seed, fluidSelection));
  }

  return candidates;
}

type Objective = (design: BusDesign) => number;
const overall: Objective = (design) => design.score;
const baseline: Objective = (design) => design.estimates[0].cost;
const faster: Objective = (design) => design.estimates.slice(1).reduce((sum, e) => sum + e.cost, 0);

const insertionObjectives = [overall, baseline, faster];

function compareBy(objective: Objective) {
  return (a: BusDesign, b: BusDesign) =>
    objective(a) - objective(b) ||
    a.placement.transfers.length - b.placement.transfers.length ||
    a.score - b.score;
}

function evaluate(problem: BusProblem, placement: BusPlacement): BusDesign {
  const { order } = placement;
  const runs = 1 + order.filter((row, i) => i > 0 && row !== order[i - 1]).length;
  const repeats = repeatCount(placement);
  const estimates = busSpeeds.map((speed) => estimateBus(problem, placement, speed));
  const regularity = (runs / order.length) * 4 - Math.log2(repeats);
  const costs = estimates.map((estimate) => estimate.cost);
  return {
    label: '',
    placement,
    order,
    runs,
    repeats,
    estimates,
    score: costs[0] + costs.reduce((sum, cost) => sum + cost, 0) / costs.length + regularity,
  };
}

/** Score optional horizontal links. The four links within each stack stay together. */
function insertionVariants(
  problem: BusProblem,
  full: BusDesign,
  fluidSelection: FluidSelection,
): BusDesign[] {
  const { order, placement } = full;
  const count = placement.adjacentCount;
  if (!count) return [];
  const trials = new Map<string, BusDesign>();
  const trial = (enabled: boolean[]) => {
    const key = enabled.join();
    const cached = trials.get(key);
    if (cached) return cached;
    const layout = placeMachines(problem, order, placement.kind, enabled, fluidSelection);
    if (!layout.feasible) return;
    const design = evaluate(problem, layout);
    trials.set(key, design);
    return design;
  };
  // Full insertion and belt-only are already candidates. Keep the stack-only
  // layout as a distinct alternative when there are horizontal links as well.
  if (placement.kind === 'stacked') trial(Array<boolean>(count).fill(false));
  if (2 ** count <= maxLinkTrials) {
    for (let mask = 1; mask < 2 ** count - 1; mask++) {
      trial(Array.from({ length: count }, (_, i) => Boolean(mask & (1 << i))));
    }
  } else {
    // For long orders, try removing links in groups to bound the number
    // of lane allocations. Cache trials shared by different objectives.
    const budget = Math.floor((maxLinkTrials - 1) / insertionObjectives.length);
    const size = Math.ceil(count / budget);
    for (const objective of insertionObjectives) {
      const compare = compareBy(objective);
      let enabled = Array<boolean>(count).fill(true);
      let best = full;
      for (let i = 0; i < count; i += size) {
        const subset = enabled.slice().fill(false, i, i + size);
        const candidate = trial(subset);
        if (candidate && compare(candidate, best) < 0) {
          best = candidate;
          enabled = subset;
        }
      }
    }
  }
  return [...trials.values()];
}

function normalize(
  solution: Solution,
  beltCapacity: number,
  machines?: readonly (FluidMachine | undefined)[],
): BusProblem | string {
  if (!solution.complete || !solution.counts.length) return 'Solve the cell first.';
  if (!Number.isFinite(beltCapacity) || beltCapacity <= 0)
    return 'Choose a belt with positive capacity.';
  const counts = solution.counts.map((count) => count ?? NaN);
  if (counts.some((count) => !Number.isFinite(count) || count <= 0)) {
    return 'The bus needs positive machine counts.';
  }
  // Distribute each solved row's throughput evenly across its physical machines.
  const whole = counts.map((count) => Math.max(1, Math.ceil(count - epsilon)));
  const utilizations = counts.map((count, row) => count / whole[row]);
  if (whole.reduce((sum, count) => sum + count, 0) > maxMachines) {
    return `The sketch search supports up to ${maxMachines} machines at a time.`;
  }

  const utilizedRates = (rates: Map<ResourceId, number>, row: number) =>
    new Map(
      [...rates]
        .filter(([, rate]) => rate > epsilon)
        .map(([id, rate]) => [id, rate * utilizations[row]]),
    );
  const inputs = solution.inputRates.map(utilizedRates);
  const outputs = solution.outputRates.map(utilizedRates);
  if (
    inputs.some((rates, row) => [...rates.keys()].some((id) => isItem(id) && outputs[row].has(id)))
  ) {
    return 'Returned ingredients need a separate local route.';
  }
  const materials = new Set([...inputs, ...outputs].flatMap((rates) => [...rates.keys()]));
  const supply = new Map<ResourceId, number>();
  const returns = new Map<ResourceId, number>();
  for (const material of materials) {
    const consumed = inputs.reduce(
      (sum, rates, i) => sum + (rates.get(material) ?? 0) * whole[i],
      0,
    );
    const produced = outputs.reduce(
      (sum, rates, i) => sum + (rates.get(material) ?? 0) * whole[i],
      0,
    );
    if (consumed - produced > epsilon) supply.set(material, consumed - produced);
    if (produced - consumed > epsilon) {
      if (isItem(material) && consumed > epsilon)
        return 'Surplus intermediate exports need a separate return route.';
      returns.set(material, produced - consumed);
    }
  }
  // Gross dependencies also catch catalyst loops, even if the net balance hides them.
  const available = new Set(
    [...supply.keys()].filter((id) => !outputs.some((rates) => rates.has(id))),
  );
  const pending = whole.map((_, index) => index);
  while (pending.length) {
    const index = pending.findIndex((row) =>
      [...inputs[row].keys()].every((id) => isFluid(id) || available.has(id)),
    );
    if (index < 0)
      return 'The bus requires an acyclic recipe chain with forward-only intermediates.';
    const [row] = pending.splice(index, 1);
    for (const id of outputs[row].keys()) available.add(id);
  }

  const layouts = whole.map((_, row) => {
    if (![...inputs[row].keys(), ...outputs[row].keys()].some(isFluid)) return [];
    return fluidLayouts(inputs[row], outputs[row], machines?.[row]);
  });
  for (const [row, options] of layouts.entries()) {
    if (!options.length && [...inputs[row].keys(), ...outputs[row].keys()].some(isFluid)) {
      return `Machine row ${row + 1} needs fluid ports on the north or south faces of a 3×3 machine.`;
    }
  }
  return {
    fluidLayouts: layouts.some((options) => options.length) ? layouts : undefined,
    counts: whole,
    inputs,
    outputs,
    supply,
    returns,
    utilizations,
    laneCapacity: beltCapacity / 2,
  };
}

function sampleOrders(problem: BusProblem): number[][] {
  const unique = new Map<string, number[]>();
  let seed = 971;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Whole-cell repeats are especially useful when the ratio has a common divisor.
  const repeats = problem.counts.reduce((a, b) => gcd(a, b));
  const block = problem.counts.map((count) => count / repeats);
  for (let attempt = 0; attempt < attempts && unique.size < maxOrders; attempt++) {
    const grouped = attempt % 8 === 0;
    const repeated = repeats > 1 && attempt % 4 === 1;
    const counts = repeated ? block : problem.counts;
    const flow = new Map(
      [...problem.supply].map(([id, rate]) => [id, rate / (repeated ? repeats : 1)]),
    );
    const remaining = [...counts];
    const order: number[] = [];
    const sameWeight = [0, 1, 5, 20][Math.floor(attempt / 8) % 4];
    const pressureWeight = [0, 1, 4][Math.floor(attempt / 32) % 3];
    while (remaining.some((count) => count > 0)) {
      const choices = remaining.flatMap((count, row) => {
        const batch = grouped ? count : 1;
        if (
          !count ||
          [...problem.inputs[row]].some(
            ([id, rate]) => isItem(id) && (flow.get(id) ?? 0) + epsilon < rate * batch,
          )
        )
          return [];
        const pressure = [...problem.inputs[row]].reduce(
          (sum, [id, rate]) =>
            sum + (isFluid(id) || problem.supply.has(id) ? 0 : rate / problem.laneCapacity),
          0,
        );
        const weight = 1 + pressureWeight * pressure + (row === order.at(-1) ? sameWeight : 0);
        return [{ row, batch, weight }];
      });
      if (!choices.length) break;
      let pick = random() * choices.reduce((sum, choice) => sum + choice.weight, 0);
      const choice = choices.find(({ weight }) => (pick -= weight) <= 0) ?? choices[0];
      const { row, batch } = choice;
      remaining[row] -= batch;
      for (let i = 0; i < batch; i++) order.push(row);
      for (const [id, rate] of problem.inputs[row])
        flow.set(id, (flow.get(id) ?? 0) - rate * batch);
      for (const [id, rate] of problem.outputs[row])
        flow.set(id, (flow.get(id) ?? 0) + rate * batch);
    }
    if (remaining.every((count) => count === 0)) {
      const fullOrder = repeated ? Array.from({ length: repeats }, () => order).flat() : order;
      unique.set(fullOrder.join(','), fullOrder);
    }
  }
  return [...unique.values()];
}

/** Try changing physical order without relaxing the forward-only belt sampler.
 * Swapping neighbors lets a consumer precede the producer that feeds it.
 * Also swap disjoint pairs together so repeated blocks can face west. */
function physicalOrders(problem: BusProblem, orders: number[][]): number[][] {
  const unique = new Map(orders.map((order) => [order.join(','), order]));
  const limit = unique.size + 128;
  function add(order: number[]) {
    const key = order.join(',');
    if (unique.size < limit && !unique.has(key)) unique.set(key, order);
  }
  for (const order of orders) {
    if (unique.size >= limit) break;
    const flipped = order.slice();
    for (let i = 1; i < order.length; i++) {
      const left = order[i - 1],
        right = order[i];
      if (
        ![...problem.outputs[left].keys()].some((id) => isItem(id) && problem.inputs[right].has(id))
      )
        continue;
      if (flipped[i - 1] === left) {
        flipped[i - 1] = right;
        flipped[i] = left;
      }
      const pair = order.slice();
      pair[i - 1] = right;
      pair[i] = left;
      add(pair);
    }
    add(flipped);
    add(order.toReversed());
  }
  return [...unique.values()];
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function repeatCount({ order, machines, transfers }: BusPlacement): number {
  // Mixed insertion can break the symmetry of a repeated recipe order.
  const pattern = order.map((row, i) => [String(row), machines[i].side ?? '']);
  for (const t of transfers) pattern[t.from].push(t.material, String(t.to - t.from));
  const keys = pattern.map((parts) => JSON.stringify(parts));
  for (let length = 1; length <= order.length / 2; length++) {
    if (order.length % length === 0 && keys.every((key, i) => key === keys[i % length])) {
      return order.length / length;
    }
  }
  return 1;
}

function orderDistance(a: number[], b: number[]): number {
  return a.filter((row, index) => row !== b[index]).length / a.length;
}
