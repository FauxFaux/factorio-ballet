import { isItem, type ResourceId } from '../../types.ts';
import { fluidLayoutSelections, type FluidLayout, type FluidSelection } from './fluids.ts';
import type { BusProblem } from './search.ts';

export type Side = 'north' | 'south';

export interface DirectTransfer {
  /** Indices into the physical machine list, not recipe rows. */
  from: number;
  to: number;
  /** Tile along the source face, counted from the west or north edge. */
  offset: number;
  material: ResourceId;
  rate: number;
}

export interface Position extends Partial<FluidLayout> {
  /** Top left in tiles, relative to the ordinary machine row. */
  x: number;
  y: number;
  /** A stacked machine can only tap its outer bank. */
  side?: Side;
}

interface Machine extends Position {
  inputs: Map<ResourceId, number>;
  outputs: Map<ResourceId, number>;
  locked: boolean;
}

export interface BusPlacement {
  order: number[];
  kind: 'belt' | 'adjacent' | 'stacked';
  machines: Machine[];
  transfers: DirectTransfer[];
  /** Eligible horizontal links, including those exhausted by the preceding gap. */
  adjacentCount: number;
  /** Every residual input can be supplied from the west. */
  feasible: boolean;
  sides: Map<ResourceId, Side>;
}

const epsilon = 1e-8;

/** Compile one order into residual belt loads and fixed, speed-independent geometry. */
export function placeMachines(
  problem: BusProblem,
  order: number[],
  kind: BusPlacement['kind'],
  // One choice per eligible horizontal transfer, in machine and product order.
  adjacent?: readonly boolean[],
  fluidSelection: Side | FluidSelection = 'north',
): BusPlacement {
  const layouts =
    typeof fluidSelection === 'string'
      ? fluidLayoutSelections(problem.fluidLayouts, fluidSelection)[0]
      : fluidSelection;
  const machines: Machine[] = order.map((row) => ({
    ...layouts[row],
    inputs: layouts[row]
      ? new Map([...problem.inputs[row]].filter(([id]) => isItem(id)))
      : problem.inputs[row],
    outputs: layouts[row]
      ? new Map([...problem.outputs[row]].filter(([id]) => isItem(id)))
      : problem.outputs[row],
    x: 0,
    y: 0,
    locked: false,
  }));
  const transfers: DirectTransfer[] = [];
  const sides = new Map<ResourceId, Side>();

  function transfer(from: number, to: number, material: ResourceId, rate: number, offset: number) {
    transfers.push({ from, to, material, rate, offset });
    const source = machines[from];
    const target = machines[to];
    source.outputs = new Map(source.outputs).set(material, source.outputs.get(material)! - rate);
    target.inputs = new Map(target.inputs).set(material, target.inputs.get(material)! - rate);
  }

  function stack(i: number) {
    const producer = order[i];
    const consumer = order[i + 3];
    if (
      producer !== order[i + 1] ||
      producer !== order[i + 2] ||
      consumer === undefined ||
      consumer !== order[i + 4]
    )
      return false;
    const lower = machines[i];
    const upper = machines[i + 3];
    if (
      lower.fluidTaps?.some((tap) => tap.side !== 'south') ||
      upper.fluidTaps?.some((tap) => tap.side !== 'north')
    )
      return false;
    for (const [material, rate] of lower.outputs) {
      const demand = upper.inputs.get(material);
      if (!demand || Math.abs(3 * rate - 2 * demand) > epsilon) continue;

      // A belt cannot change sides between taps. This also excludes another
      // shared ingredient or product that would need access from both rows.
      const south = new Set([...lower.inputs.keys(), ...lower.outputs.keys()]);
      const north = new Set([...upper.inputs.keys(), ...upper.outputs.keys()]);
      south.delete(material);
      north.delete(material);
      if (
        [...south].some((id) => north.has(id) || sides.get(id) === 'north') ||
        [...north].some((id) => sides.get(id) === 'south')
      )
        continue;
      for (const id of south) sides.set(id, 'south');
      for (const id of north) sides.set(id, 'north');

      transfer(i, i + 3, material, rate, 1);
      transfer(i + 1, i + 3, material, rate / 2, 0);
      transfer(i + 1, i + 4, material, rate / 2, 2);
      transfer(i + 2, i + 4, material, rate, 1);
      return true;
    }
    return false;
  }

  let choice = 0;
  let x = 0;
  for (let i = 0; i < order.length; i++) {
    const previous = machines[i - 1];
    if (kind === 'stacked' && stack(i)) {
      if (previous && !previous.side) x += 3; // transition to a taller bus
      for (const [j, offset] of [0, 3, 6, 1, 5].entries()) {
        const machine = machines[i + j];
        machine.x = x + offset;
        machine.y = j < 3 ? 0 : -4;
        machine.side = j < 3 ? 'south' : 'north';
        machine.locked = j > 0;
      }
      x += 9;
      i += 4;
      continue;
    }
    const machine = machines[i];
    if (previous?.side) x += 3;
    else if (previous && kind !== 'belt') {
      // Match gross rates to give each choice a stable index across trials.
      // Allocate only what remains after transfers on the other face.
      const offsets = [1, 0, 2];
      for (const [from, to] of [
        [i - 1, i],
        [i, i - 1],
      ]) {
        for (const material of problem.outputs[order[from]].keys()) {
          if (!offsets.length) break;
          if (!isItem(material) || !problem.inputs[order[to]].has(material)) continue;
          const offset = offsets.shift()!;
          const enabled = adjacent?.[choice] !== false;
          choice++;
          if (!enabled) continue;
          const rate = Math.min(
            machines[from].outputs.get(material)!,
            machines[to].inputs.get(material)!,
          );
          if (rate <= epsilon) continue;
          transfer(from, to, material, rate, offset);
          machine.locked = true;
        }
      }
      if (machine.locked) x++;
    }
    machine.x = x;
    x += 3;
  }
  return {
    order,
    kind: transfers.length ? kind : 'belt',
    machines,
    transfers,
    sides,
    adjacentCount: choice,
    feasible: hasForwardFlow(problem, machines),
  };
}

/** Only the remaining belt demand must be supplied from the west. Recheck
 * after every subset change, since removing a leftward link can strand a tap. */
function hasForwardFlow(problem: BusProblem, machines: Machine[]): boolean {
  const flow = new Map(problem.supply);
  for (const machine of machines) {
    for (const [id, rate] of machine.inputs) {
      const remaining = (flow.get(id) ?? 0) - rate;
      if (remaining < -epsilon) return false;
      flow.set(id, remaining);
    }
    for (const [id, rate] of machine.outputs) flow.set(id, (flow.get(id) ?? 0) + rate);
  }
  return true;
}
