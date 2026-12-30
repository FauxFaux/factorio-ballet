import { buildLaneModel } from './lane-routing-model.ts';
import {
  analyzeLaneRouting,
  laneRoutingDefaults,
  laneRoutingPlacementError,
  type LaneRoutingEntity,
  type LaneRoutingState,
} from './lane-routing.ts';

const { CpSat, CpSolverStatus } = await import('cp-sat-wasm');

interface SolveOptions {
  /** By default, the grid width is an upper bound. */
  fixedWidth?: boolean;
  /** Skip the layout cost objective when only a feasible width is needed. */
  feasibilityOnly?: boolean;
  secondsPerWidth?: number;
  signal?: AbortSignal;
  onWidth?: (width: number) => void;
}

export type LaneSolveResult =
  | { status: 'unknown' | 'infeasible'; message: string }
  | {
      status: 'optimal' | 'feasible';
      layout: Required<LaneRoutingState>;
      cost: number;
      minimumWidthProven: boolean;
      timedOutWidths: number[];
    };

function laneItems(entities: LaneRoutingEntity[], kind: 'source' | 'sink') {
  return entities
    .flatMap((entity) => (entity.kind === kind ? [entity.items.left, entity.items.right] : []))
    .filter(Boolean)
    .sort();
}

/** Try the narrowest board first. A timeout at one width doesn't rule out a wider solution. */
export async function solveLaneRouting(
  state: LaneRoutingState,
  {
    fixedWidth = false,
    feasibilityOnly = false,
    secondsPerWidth = 5,
    signal,
    onWidth,
  }: SolveOptions = {},
): Promise<LaneSolveResult> {
  signal?.throwIfAborted();
  const { width: maxWidth, height, undergroundReach } = { ...laneRoutingDefaults, ...state };
  const interfaces = (state.entities ?? []).filter((e) => e.kind === 'source' || e.kind === 'sink');
  const sources = laneItems(interfaces, 'source');
  const sinks = laneItems(interfaces, 'sink');
  if (!interfaces.some((e) => e.kind === 'sink') || !interfaces.some((e) => e.kind === 'source')) {
    throw new Error('Place a source and a sink before solving.');
  }
  if (sources.length !== sinks.length || sources.some((item, i) => item !== sinks[i])) {
    return {
      status: 'infeasible',
      message: 'Source and sink lanes must have the same count of each item.',
    };
  }
  if (!Number.isFinite(secondsPerWidth) || secondsPerWidth <= 0)
    throw new Error('Enter a positive time limit.');
  for (const [i, entity] of interfaces.entries()) {
    const error = laneRoutingPlacementError(entity, interfaces, maxWidth, height, i);
    if (error) throw new Error(error);
  }
  const items = [...new Set(sources)];
  const firstWidth = fixedWidth
    ? maxWidth
    : Math.max(1, ...interfaces.filter((e) => e.x < maxWidth).map((e) => e.x + 1));
  const timedOutWidths: number[] = [];
  for (let width = firstWidth; width <= maxWidth; width++) {
    signal?.throwIfAborted();
    onWidth?.(width);
    const entities = interfaces.map((e) => (e.x === maxWidth ? { ...e, x: width } : e));
    const board = { width, height, undergroundReach, entities };
    if (!items.length)
      return {
        status: 'optimal',
        layout: board,
        cost: 0,
        minimumWidthProven: !fixedWidth,
        timedOutWidths,
      };
    const built = buildLaneModel(board, items, feasibilityOnly);
    const result = await CpSat.solve(built.model, {
      numWorkers: 1,
      linearizationLevel: 0,
      maxTimeInSeconds: secondsPerWidth,
      signal,
    });
    signal?.throwIfAborted();
    const isStatus = (status: keyof typeof CpSolverStatus) =>
      result.status === status || result.status === CpSolverStatus[status];
    if (isStatus('MODEL_INVALID'))
      throw new Error(`Invalid lane model: ${result.response?.solutionInfo ?? ''}`);
    if (!result.hasSolution) {
      if (!isStatus('INFEASIBLE')) timedOutWidths.push(width);
      continue;
    }
    const layout = { ...board, entities: built.read(result) };
    const valid = layout.entities.every(
      (entity, i) => !laneRoutingPlacementError(entity, layout.entities, width, height, i),
    );
    if (!valid || !analyzeLaneRouting(layout.entities, undergroundReach).satisfied) {
      throw new Error('The lane analyzer rejected the solver layout.');
    }
    return {
      status: !timedOutWidths.length && isStatus('OPTIMAL') ? 'optimal' : 'feasible',
      minimumWidthProven: !fixedWidth && !timedOutWidths.length,
      timedOutWidths,
      layout,
      cost: result.objectiveValue ?? 0,
    };
  }
  return timedOutWidths.length
    ? {
        status: 'unknown',
        message: `Time limit reached at widths ${timedOutWidths.join(', ')}. Feasibility is unknown.`,
      }
    : {
        status: 'infeasible',
        message: fixedWidth
          ? `No solution at width ${maxWidth}.`
          : `No solution through width ${maxWidth}.`,
      };
}
