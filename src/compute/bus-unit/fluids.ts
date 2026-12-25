import {
  isFluid,
  type FluidId,
  type Machine,
  type PipeDirection,
  type Recipe,
  type ResourceId,
} from '../../types.ts';
import { fluidBoxResources } from '../fluid-box-resources.ts';
import { rotateDirection, rotatePosition } from '../assembler-design/fluid-ports.ts';
import type { Side } from './placement.ts';

export interface FluidMachine {
  machine: Machine;
  recipe: Recipe;
}

export interface FluidTap {
  material: FluidId;
  flow: 'input' | 'output';
  side: Side;
  /** Tile along the face, counted from its west edge. */
  offset: number;
  boxIndex: number;
  rate: number;
}

export interface FluidLayout {
  direction: PipeDirection;
  fluidTaps: FluidTap[];
}

export type FluidSelection = readonly (FluidLayout | undefined)[];

/** Each fluid used on both banks needs an extra connection between the banks. */
export function splitFluidCount(selection: readonly (Partial<FluidLayout> | undefined)[]): number {
  const firstSide = new Map<FluidId, Side>();
  const split = new Set<FluidId>();
  for (const layout of selection) {
    for (const tap of layout?.fluidTaps ?? []) {
      const side = firstSide.get(tap.material);
      if (side && side !== tap.side) split.add(tap.material);
      else firstSide.set(tap.material, tap.side);
    }
  }
  return split.size;
}

/** Try coordinated rotations across recipe rows, keeping the search bounded. */
export function fluidLayoutSelections(
  options: FluidLayout[][] | undefined,
  preferred?: Side,
): FluidSelection[] {
  if (!options) return [[]];
  const selections = new Map<string, FluidSelection>();
  const sides: Side[] = preferred ? [preferred] : ['north', 'south'];
  for (const side of sides) {
    const preference = (layout: FluidLayout | undefined) =>
      layout
        ? 2 * layout.fluidTaps.filter((tap) => tap.side === side).length +
          Number(layout.fluidTaps[0]?.side === side)
        : 0;
    let beam: FluidSelection[] = [[]];
    for (const row of options) {
      const choices = row.length ? row : [undefined];
      beam = beam
        .flatMap((selection) =>
          choices.map((choice) => {
            const next = [...selection, choice];
            return {
              selection: next,
              splits: splitFluidCount(next),
              preference: next.reduce((sum, layout) => sum + preference(layout), 0),
            };
          }),
        )
        .sort((a, b) => a.splits - b.splits || b.preference - a.preference)
        .slice(0, 4)
        .map((candidate) => candidate.selection);
    }
    // Keep the independent per-row preference as a fallback for difficult item access.
    const independent = options.map((row) =>
      row.reduce<FluidLayout | undefined>(
        (best, layout) => (!best || preference(layout) > preference(best) ? layout : best),
        undefined,
      ),
    );
    for (const selection of [...beam, independent]) {
      const key = selection
        .map((layout, row) => (layout ? options[row].indexOf(layout) : -1))
        .join(',');
      selections.set(key, selection);
    }
  }
  return [...selections.values()];
}

/** One access per fluid and direction is sufficient when pipe capacity is unlimited. */
export function fluidLayouts(
  inputs: Map<ResourceId, number>,
  outputs: Map<ResourceId, number>,
  specification: FluidMachine | undefined,
): FluidLayout[] {
  if (!specification) return [];
  const { machine, recipe } = specification;
  // The bus sketch uses a three-tile machine pitch and fixed north/south banks.
  if (machine.size.width !== 3 || machine.size.height !== 3 || !machine.fluidBoxes) return [];
  const assignedInputs = fluidBoxResources(machine, {
    ingredients: recipe.ingredients,
    products: [],
  });
  const assignedOutputs = fluidBoxResources(machine, {
    ingredients: [],
    products: recipe.products,
  });
  for (const [box, material] of assignedInputs) {
    if (assignedOutputs.has(box) && assignedOutputs.get(box) !== material) return [];
  }
  const demands = (['input', 'output'] as const).flatMap((flow) => {
    const rates = flow === 'input' ? inputs : outputs;
    const assigned = flow === 'input' ? assignedInputs : assignedOutputs;
    return [...rates].flatMap(([material, rate]) => {
      if (!isFluid(material)) return [];
      const ports = [...assigned].flatMap(([boxIndex, resource]) =>
        resource === material
          ? machine
              .fluidBoxes![boxIndex].connections.filter(
                (connection) =>
                  connection.flowDirection === flow || connection.flowDirection === 'input-output',
              )
              .map((connection) => ({ boxIndex, connection }))
          : [],
      );
      return [{ material, flow, rate, ports }];
    });
  });
  if (demands.length > 6) return [];
  const directions: PipeDirection[] = ['north', 'east', 'south', 'west'];
  return directions.flatMap((direction) => {
    const options = demands.map(({ ports, ...demand }) =>
      ports.flatMap(({ boxIndex, connection }): FluidTap[] => {
        const side = rotateDirection(connection.direction, direction);
        const position = rotatePosition(connection.position, direction);
        if (
          (side !== 'north' && side !== 'south') ||
          position.y !== (side === 'north' ? -1 : 1) ||
          !Number.isInteger(position.x) ||
          Math.abs(position.x) > 1
        )
          return [];
        return [{ ...demand, boxIndex, side, offset: position.x + 1 }];
      }),
    );
    // Ports on merged boxes are alternatives. Find a distinct face tile for each demand.
    const taps: FluidTap[] = [];
    function assign(index: number): boolean {
      if (index === options.length) return true;
      for (const tap of options[index]) {
        if (taps.some((other) => other.side === tap.side && other.offset === tap.offset)) continue;
        taps.push(tap);
        if (assign(index + 1)) return true;
        taps.pop();
      }
      return false;
    }
    return assign(0) ? [{ direction, fluidTaps: taps }] : [];
  });
}
