import type { CellEntry } from '../../cell.ts';
import type { BusEstimate } from '../../compute/bus-unit/lanes.ts';
import type { BusDesign, BusProblem } from '../../compute/bus-unit/search.ts';
import type { Belt } from '../../types.ts';
import type { RecipeLabel } from './machine-labels.ts';

/** Share the selected lane sketch together with the inputs needed to reproduce its search. */
export function busPlanJson({
  dataset,
  entries,
  machines,
  belt,
  problem,
  design,
  estimate,
}: {
  dataset: string;
  entries: readonly CellEntry[];
  machines: readonly RecipeLabel[];
  belt: Belt;
  problem: BusProblem;
  design: BusDesign;
  estimate: BusEstimate;
}) {
  return {
    type: 'bus-unit-plan',
    version: 2,
    dataset,
    design: {
      label: design.label,
      kind: design.placement.kind,
      order: design.order,
      runs: design.runs,
      repeats: design.repeats,
      score: design.score,
    },
    belt: { ...belt, laneCapacity: problem.laneCapacity },
    machines: entries.map((entry, row) => ({
      ...machines[row],
      entry,
      physicalCount: problem.counts[row],
      solvedCount: problem.counts[row] * problem.utilizations[row],
      utilization: problem.utilizations[row],
      baseInputRates: Object.fromEntries(problem.inputs[row]),
      baseOutputRates: Object.fromEntries(problem.outputs[row]),
    })),
    baseSupply: Object.fromEntries(problem.supply),
    baseReturns: Object.fromEntries(problem.returns),
    speedEstimates: design.estimates.map(
      ({ steps: _steps, transfers: _transfers, ...summary }) => summary,
    ),
    plan: estimate,
  };
}
