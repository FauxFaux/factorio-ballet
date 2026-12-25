import './bus-unit.css';
import { useMemo, useState } from 'preact/hooks';
import type { CellEntry } from '../../cell.ts';
import { estimateBus, type BusEstimate, type BusLane } from '../../compute/bus-unit/lanes.ts';
import {
  busSpeeds,
  searchBus,
  type BusDesign,
  type BusProblem,
} from '../../compute/bus-unit/search.ts';
import { recipeName, resourceName } from '../../data/index.ts';
import { useDataset } from '../../dataset/context.tsx';
import type { Solution } from '../../solve/index.ts';
import { fmt } from '../../ts.ts';
import type { Belt, ResourceId } from '../../types.ts';
import { recipeIconStyle } from '../icon.tsx';
import { ResourceIcon } from '../resource.tsx';

const colors = [
  '#5ad2cb',
  '#eeb65e',
  '#9ba8fc',
  '#f18f9f',
  '#a6db75',
  '#c7a0ed',
  '#f7df79',
  '#88bde6',
];
const machineLabel = (row: number) => (row < 26 ? String.fromCharCode(65 + row) : `M${row + 1}`);

export function BusUnit({
  entries,
  solution,
  belt,
}: {
  entries: readonly CellEntry[];
  solution: Solution;
  belt: Belt;
}) {
  const { data, iconMap } = useDataset();
  const result = useMemo(
    () => searchBus(solution, belt.itemsPerSecond),
    [solution, belt.itemsPerSecond],
  );
  const [speed, setSpeed] = useState<number>(1);
  return (
    <section class="bus-unit" aria-label="Bus unit">
      {'reason' in result ? (
        <p>{result.reason}</p>
      ) : (
        <>
          <header class="bus-unit-header">
            <strong>Linear bus</strong>
            <span>
              {result.sampled} distinct orders · {belt.human ?? 'Belt'} ·{' '}
              {fmt(belt.itemsPerSecond / 2)}/s per lane
            </span>
            <div
              class="bus-unit-speeds"
              role="group"
              aria-label="Machine performance for all sketches"
            >
              {busSpeeds.map((value) => (
                <button
                  type="button"
                  class="cell-btn"
                  key={value}
                  aria-pressed={speed === value}
                  onClick={() => setSpeed(value)}
                >
                  {value}×
                </button>
              ))}
            </div>
          </header>
          {result.problem.multiplier !== 1 && (
            <p>
              Machine counts scaled by {result.problem.multiplier}× to form a whole-machine cell.
            </p>
          )}
          <div class="bus-unit-legend">
            {entries.map((entry, row) => {
              const recipe = data.recipes[entry.recipe];
              return (
                <span class="bus-unit-machine-key" key={row}>
                  <b>{machineLabel(row)}</b>
                  {recipe && (
                    <span
                      class="bus-unit-recipe-icon"
                      style={recipeIconStyle(iconMap, entry.recipe, recipe)}
                    />
                  )}
                  {recipeName(data, entry.recipe)} × {result.problem.counts[row]}
                </span>
              );
            })}
          </div>
          {result.designs.map((design) => (
            <DesignCard
              key={design.order.join(',')}
              design={design}
              problem={result.problem}
              speed={speed}
              entries={entries}
            />
          ))}
          <p class="bus-unit-note">
            Conceptual lane plans. Both sides can carry ingredients and products. A machine can read
            four lanes per side and drop onto four reachable output lanes in total. Dashed taps
            indicate longer reach; hollow dots mark near-lane drops. Shaded transitions reserve 0.75
            machine widths, and crossing lanes suggest undergrounds. ✓ means within the simplified
            access budget. Speed changes reallocate lanes for the same machine order.
          </p>
        </>
      )}
    </section>
  );
}

function DesignCard({
  design,
  problem,
  speed,
  entries,
}: {
  design: BusDesign;
  problem: BusProblem;
  speed: number;
  entries: readonly CellEntry[];
}) {
  const { data } = useDataset();
  const estimate = useMemo(
    () => estimateBus(problem, design.order, speed, true),
    [problem, design.order, speed],
  );
  const materials = [
    ...new Set([...problem.inputs, ...problem.outputs].flatMap((rates) => [...rates.keys()])),
  ];
  const palette = new Map(materials.map((id, i) => [id, colors[i % colors.length]]));
  return (
    <article class="bus-unit-card">
      <header class="bus-unit-card-head">
        <strong>{design.label}</strong>
        <span>
          Overall score {fmt(design.score)} · {design.runs} machine runs
          {design.repeats > 1 ? ` · ${design.repeats} identical blocks` : ''}
        </span>
      </header>
      <div class="bus-unit-speed-summary">
        {design.estimates.map((e) => (
          <span
            key={e.speed}
            class={e.speed === speed ? 'bus-unit-speed-active' : ''}
            title={
              e.overflow
                ? 'Beyond sketch size'
                : `Cost ${fmt(e.cost)} · ${e.outside} access budget violations · ${e.crossings} estimated crossings`
            }
          >
            <b>{e.speed}×</b> {e.overflow ? 'too wide' : `${e.lanes} lanes`}
            {!e.overflow && (
              <span class={e.outside ? 'bus-unit-warning' : 'bus-unit-ok'}>
                {e.outside ? ' ⚠' : ' ✓'}
              </span>
            )}
          </span>
        ))}
      </div>
      {!estimate.overflow && (
        <>
          <div class="bus-unit-metrics">
            <span>
              <b>{fmt(estimate.cost)}</b> cost at {speed}×
            </span>
            <span>
              <b>{estimate.lanes}</b> peak lanes
            </span>
            <span>
              <b>
                {Math.ceil(estimate.northWidth / 2)} + {Math.ceil(estimate.southWidth / 2)}
              </b>{' '}
              belts (above + below)
            </span>
            <span>
              <b>{estimate.long}</b> long taps
            </span>
            <span>
              <b>{estimate.nearDrops}</b> near drops
            </span>
            <span>
              <b>{estimate.relocations}</b> rearrangements
            </span>
            <span>
              <b>{estimate.crossings}</b> crossings
            </span>
            {estimate.outside > 0 && (
              <span class="bus-unit-warning">
                <b>{estimate.outside}</b> beyond access budget
              </span>
            )}
          </div>
          <div class="bus-unit-scroll" tabIndex={0} aria-label="Scrollable lane diagram">
            <BusDiagram
              estimate={estimate}
              palette={palette}
              entries={entries}
              laneCapacity={problem.laneCapacity}
              repeats={design.repeats}
            />
          </div>
        </>
      )}
      <div class="bus-unit-legend bus-unit-materials">
        {materials.map((id) => (
          <span key={id}>
            <i style={{ background: palette.get(id) }} />
            <ResourceIcon id={id} />
            {resourceName(data, id)}
            {problem.supply.has(id)
              ? ` → ${fmt(problem.supply.get(id)! * speed)}/s`
              : problem.returns.has(id)
                ? ` ← ${fmt(problem.returns.get(id)! * speed)}/s`
                : ''}
          </span>
        ))}
      </div>
    </article>
  );
}

const lanePitch = 9;
const machineHeight = 30;
const stepWidth = 52;
const transitionWidth = stepWidth * 0.75;
const padding = 14;

function BusDiagram({
  estimate,
  palette,
  entries,
  laneCapacity,
  repeats,
}: {
  estimate: BusEstimate;
  palette: Map<ResourceId, string>;
  entries: readonly CellEntry[];
  laneCapacity: number;
  repeats: number;
}) {
  const { data } = useDataset();
  const center = padding + estimate.northWidth * lanePitch + 28;
  const height = center + machineHeight / 2 + 14 + estimate.southWidth * lanePitch + padding;
  let end = 44;
  const columns = estimate.steps.map((step) => {
    const start = end;
    const left = start + (step.rearrange ? transitionWidth : 0);
    end = left + stepWidth;
    return { step, start, left, right: end };
  });
  const width = end + 18;
  const laneY = (slot: number, south: boolean) =>
    center + (south ? 1 : -1) * (machineHeight / 2 + 14 + (slot + 0.5) * lanePitch);

  function bank(tracks: BusLane[], south: boolean, start: number, left: number, right: number) {
    const middle = (left + right) / 2;
    const taps = tracks.filter((lane) => lane.tap);
    const pairs = [...new Set(tracks.map((lane) => Math.floor(lane.slot / 2)))];
    return (
      <g>
        {pairs.map((pair) => (
          <rect
            key={pair}
            x={left}
            y={(laneY(pair * 2, south) + laneY(pair * 2 + 1, south)) / 2 - lanePitch + 1}
            width={right - left}
            height={2 * lanePitch - 2}
            fill="var(--border)"
          />
        ))}
        {tracks.map((lane) => {
          const y = laneY(lane.slot, south);
          const previousY = laneY(lane.previous ?? lane.slot, south);
          const x = left + ((taps.indexOf(lane) + 1) * (right - left)) / (taps.length + 1);
          const color = palette.get(lane.material);
          const edge = center + ((south ? 1 : -1) * machineHeight) / 2;
          const target = lane.tap === 'input' ? edge : y;
          const source = lane.tap === 'input' ? y : edge;
          const direction = Math.sign(target - source);
          const beforeEnd = lane.tap ? x : middle;
          const afterStart = lane.tap ? x : middle;
          const weight = (rate: number) => 1.6 + (3.4 * rate) / laneCapacity;
          const heading = lane.returning ? -1 : 1;
          const arrowX = lane.before > 1e-8 ? (left + beforeEnd) / 2 : (afterStart + right) / 2;
          return (
            <g key={lane.id}>
              <title>
                {resourceName(data, lane.material)} · {lane.returning ? 'westbound' : 'eastbound'} ·
                lane {lane.slot + 1} · {fmt(lane.before)}/s → {fmt(lane.after)}/s
              </title>
              {lane.before > 1e-8 && (
                <path
                  d={`M ${start} ${previousY} L ${left} ${y} H ${beforeEnd}`}
                  fill="none"
                  stroke={color}
                  stroke-width={weight(lane.before)}
                />
              )}
              {lane.after > 1e-8 && (
                <path
                  d={`M ${afterStart} ${y} H ${right}`}
                  fill="none"
                  stroke={color}
                  stroke-width={weight(lane.after)}
                />
              )}
              <path
                d={`M ${arrowX + 3.5 * heading} ${y} L ${arrowX - 3 * heading} ${y - 3.5} V ${y + 3.5} Z`}
                fill={color}
                stroke="var(--bg)"
                stroke-width="0.8"
              />
              {lane.tap && (
                <g>
                  <path
                    d={`M ${x} ${source} V ${target}`}
                    stroke={color}
                    stroke-width="1.5"
                    stroke-dasharray={lane.slot >= 2 ? '3 2' : undefined}
                  />
                  <path d={`M ${x} ${target} l -3 ${-direction * 5} h 6 Z`} fill={color} />
                  <circle
                    cx={x}
                    cy={y}
                    r="2.7"
                    stroke={color}
                    fill={lane.tap === 'output' && lane.slot % 2 === 0 ? '#171820' : color}
                  />
                </g>
              )}
            </g>
          );
        })}
      </g>
    );
  }

  return (
    <svg
      class="bus-unit-diagram"
      role="img"
      aria-label="Machines with forward ingredient lanes and westbound products on both sides"
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: `${width / 18}rem` }}
    >
      <text x="6" y={center - 4} class="bus-unit-direction">
        W
      </text>
      <text x="6" y={center + 9} class="bus-unit-direction">
        edge
      </text>
      {columns.map(({ step, start, left, right }, index) => (
        <g key={index}>
          {index > 0 && repeats > 1 && index % (columns.length / repeats) === 0 && (
            <path
              d={`M ${start} 4 V ${height - 4}`}
              stroke="var(--accent)"
              stroke-dasharray="3 3"
            />
          )}
          {step.rearrange && (
            <rect
              x={start}
              y="4"
              width={transitionWidth}
              height={height - 8}
              fill="var(--accent-bg)"
            />
          )}
          <rect
            x={left + 2}
            y={center - machineHeight / 2}
            width={stepWidth - 4}
            height={machineHeight}
            rx="4"
            class="bus-unit-machine"
          >
            <title>{recipeName(data, entries[step.row].recipe)}</title>
          </rect>
          {bank(step.north, false, start, left, right)}
          {bank(step.south, true, start, left, right)}
          <text
            x={(left + right) / 2}
            y={center + 5}
            text-anchor="middle"
            class="bus-unit-machine-label"
          >
            {machineLabel(step.row)}
          </text>
        </g>
      ))}
    </svg>
  );
}
