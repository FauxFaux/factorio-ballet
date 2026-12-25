import type { Solution } from '../../solve/index.ts';
import type { ResourceId } from '../../types.ts';
import { estimateBus, type BusEstimate } from './lanes.ts';
import { placeMachines, type BusPlacement } from './placement.ts';

export const busSpeeds = [1, 1.5, 2, 3, 6] as const;
const epsilon = 1e-8;
const attempts = 1152;
const maxOrders = 384;
const maxMachines = 120;

export interface BusProblem {
  counts: number[];
  inputs: Map<ResourceId, number>[];
  outputs: Map<ResourceId, number>[];
  supply: Map<ResourceId, number>;
  returns: Map<ResourceId, number>;
  utilizations: number[];
  laneCapacity: number;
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

export function searchBus(solution: Solution, beltCapacity: number): BusSearch {
  const problem = normalize(solution, beltCapacity);
  if (typeof problem === 'string') return { reason: problem };

  const orders = sampleOrders(problem);
  if (!orders.length) return { reason: 'No forward machine order was found for these rates.' };

  const candidates: BusDesign[] = [];
  const evaluate = (placement: BusPlacement) => {
    const { order } = placement;
    const runs = 1 + order.filter((row, i) => i > 0 && row !== order[i - 1]).length;
    const repeats = repeatCount(order);
    const estimates = busSpeeds.map((speed) => estimateBus(problem, placement, speed));
    const regularity = (runs / order.length) * 4 - Math.log2(repeats);
    const costs = estimates.map((estimate) => estimate.cost);
    candidates.push({
      label: '',
      placement,
      order,
      runs,
      repeats,
      estimates,
      score: costs[0] + costs.reduce((sum, cost) => sum + cost, 0) / costs.length + regularity,
    });
  };

  // Bound the extra multi-speed allocations. Prefer orders with the most
  // direct traffic, including repeated blocks, then score the shortlist.
  for (const order of orders) evaluate(placeMachines(problem, order, 'belt'));
  for (const kind of ['adjacent', 'stacked'] as const) {
    const options = orders.flatMap((order) => {
      const placement = placeMachines(problem, order, kind);
      if (
        !placement.transfers.length ||
        (kind === 'stacked' && !placement.machines.some((m) => m.side))
      )
        return [];
      const rate = placement.transfers.reduce((sum, t) => sum + t.rate, 0);
      return [{ placement, rate }];
    });
    for (const { placement } of options.sort((a, b) => b.rate - a.rate).slice(0, 32)) {
      evaluate(placement);
    }
  }

  const selected: BusDesign[] = [];
  const objectives: [string, (design: BusDesign) => number, BusPlacement['kind']?][] = [
    ['All-rounder', (design) => design.score],
    ['Stacked direct insertion', (design) => design.score, 'stacked'],
    ['Adjacent direct insertion', (design) => design.estimates[0].cost, 'adjacent'],
    ['Belt-only bus', (design) => design.score, 'belt'],
    ['Compact at current speed', (design) => design.estimates[0].cost],
    ['Higher-speed bus', (design) => design.estimates.slice(1).reduce((sum, e) => sum + e.cost, 0)],
    [
      'Grouped or repeated',
      (design) => design.runs / design.repeats + design.estimates[0].cost * 0.12,
    ],
  ];
  for (const [label, objective, kind] of objectives) {
    if (selected.length === 4) break;
    if (kind && selected.some((d) => d.placement.kind === kind)) continue;
    const ranked = candidates.toSorted((a, b) => objective(a) - objective(b) || a.score - b.score);
    const best = ranked.find(
      (candidate) =>
        (!kind || candidate.placement.kind === kind) &&
        selected.every(
          (other) =>
            candidate.placement.kind !== other.placement.kind ||
            (candidate.order !== other.order &&
              (orderDistance(candidate.order, other.order) >= 0.25 ||
                Math.abs(candidate.runs - other.runs) >= 2 ||
                candidate.repeats !== other.repeats)),
        ),
    );
    if (best) selected.push({ ...best, label });
  }
  return { problem, sampled: orders.length, designs: selected };
}

function normalize(solution: Solution, beltCapacity: number): BusProblem | string {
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
  if (inputs.some((rates, row) => [...rates.keys()].some((id) => outputs[row].has(id)))) {
    return 'Returned ingredients need a separate local route.';
  }
  const materials = new Set([...inputs, ...outputs].flatMap((rates) => [...rates.keys()]));
  const supply = new Map<ResourceId, number>();
  const returns = new Map<ResourceId, number>();
  for (const material of materials) {
    if (!material.startsWith('item:')) return 'The bus currently supports item-only cells.';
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
      if (consumed > epsilon) return 'Surplus intermediate exports need a separate return route.';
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
      [...inputs[row].keys()].every((id) => available.has(id)),
    );
    if (index < 0)
      return 'The bus requires an acyclic recipe chain with forward-only intermediates.';
    const [row] = pending.splice(index, 1);
    for (const id of outputs[row].keys()) available.add(id);
  }

  return {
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
            ([id, rate]) => (flow.get(id) ?? 0) + epsilon < rate * batch,
          )
        )
          return [];
        const pressure = [...problem.inputs[row]].reduce(
          (sum, [id, rate]) => sum + (problem.supply.has(id) ? 0 : rate / problem.laneCapacity),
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

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function repeatCount(order: number[]): number {
  for (let length = 1; length <= order.length / 2; length++) {
    if (order.length % length === 0 && order.every((row, i) => row === order[i % length])) {
      return order.length / length;
    }
  }
  return 1;
}

function orderDistance(a: number[], b: number[]): number {
  return a.filter((row, index) => row !== b[index]).length / a.length;
}
