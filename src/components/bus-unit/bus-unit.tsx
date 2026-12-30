import './bus-unit.css';
import { packEnvelope } from '../../boot/url-envelope.ts';
import { laneRoutingCaseBoard } from '../../compute/routing/lane-routing-width.ts';
import { useMemo, useState } from 'preact/hooks';
import { entryMachine, entryRecipe, type CellEntry } from '../../cell.ts';
import {
  bankEnd,
  bankIndices,
  busLaneRoutingCases,
  estimateBus,
  type BusEstimate,
} from '../../compute/bus-unit/lanes.ts';
import { searchBus, type BusDesign, type BusProblem } from '../../compute/bus-unit/search.ts';
import { recipeName, resourceName } from '../../data/index.ts';
import { useDataset } from '../../dataset/context.tsx';
import type { Solution } from '../../solve/index.ts';
import { fmt } from '../../ts.ts';
import type { Belt, ResourceId } from '../../types.ts';
import { recipeIconStyle } from '../icon.tsx';
import { ResourceIcon } from '../resource.tsx';
import { labelRecipes, type RecipeLabel } from './machine-labels.ts';
import { busPlanJson } from './as-json.ts';

const layoutNames = {
  belt: 'Belt only',
  adjacent: 'Adjacent machines',
  stacked: 'Two rows',
};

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

export function BusUnit({
  entries,
  solution,
  belt,
  progress,
}: {
  entries: readonly CellEntry[];
  solution: Solution;
  belt: Belt;
  progress: number;
}) {
  const ds = useDataset();
  const { data, iconMap } = ds;
  const machines = labelRecipes(entries.map((entry) => recipeName(data, entry.recipe)));
  const result = useMemo(
    () =>
      searchBus(
        solution,
        belt.itemsPerSecond,
        entries.map((entry) => {
          const recipe = entryRecipe(data, entry);
          const machineId = recipe && entryMachine(entry, recipe, progress, ds);
          const machine = machineId ? data.machines[machineId] : undefined;
          return recipe && machine ? { recipe, machine } : undefined;
        }),
      ),
    [solution, belt.itemsPerSecond, entries, ds, data, progress],
  );
  const [speed, setSpeed] = useState<number>(1);
  return (
    <section class="bus-unit" aria-label="Bus unit">
      {'reason' in result ? (
        <p>{result.reason}</p>
      ) : (
        <>
          <header class="bus-unit-header">
            <strong>Bus layouts</strong>
            <span>
              {result.sampled} distinct orders · {belt.human ?? 'Belt'} ·{' '}
              {fmt(belt.itemsPerSecond / 2)}/s per lane
            </span>
          </header>
          {result.problem.utilizations.some((utilization) => utilization < 1 - 1e-8) && (
            <p>Machine counts rounded up. Belt rates use the original solved throughput.</p>
          )}
          <div class="bus-unit-legend">
            {entries.map((entry, row) => {
              const recipe = data.recipes[entry.recipe];
              const utilization = result.problem.utilizations[row];
              return (
                <span class="bus-unit-machine-key" key={row}>
                  <b>{machines[row].label}</b>
                  {recipe && (
                    <span
                      class="bus-unit-recipe-icon"
                      style={recipeIconStyle(iconMap, entry.recipe, recipe)}
                    />
                  )}
                  {machines[row].name} × {result.problem.counts[row]}
                  {utilization < 1 - 1e-8 ? ` (${fmt(utilization * 100)}% utilization)` : ''}
                </span>
              );
            })}
          </div>
          {result.designs.map((design) => (
            <DesignCard
              key={design.label + design.placement.kind + design.order.join(',')}
              design={design}
              problem={result.problem}
              speed={speed}
              onSpeedChange={setSpeed}
              machines={machines}
              entries={entries}
              belt={belt}
            />
          ))}
          <p class="bus-unit-note">
            Arrows between machines show direct insertion. Hover for transfer rates. Stacked
            machines tap only the belts on their outer side. Dashed taps indicate longer reach and
            hollow dots mark near-lane drops. Select a solved transition to open its belt lane
            routing case. ✓ checks access to four lanes per side and up to four output taps.
            Inserter throughput is unverified. Speed changes reallocate belts for the same layout.
            {result.problem.fluidLayouts &&
              ' Fluid arrows mark reserved pipe connections. Access checks include the remaining face tiles for item taps. Pipe routing and fluid throughput are omitted.'}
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
  onSpeedChange,
  machines,
  entries,
  belt,
}: {
  design: BusDesign;
  problem: BusProblem;
  speed: number;
  onSpeedChange: (speed: number) => void;
  machines: readonly RecipeLabel[];
  entries: readonly CellEntry[];
  belt: Belt;
}) {
  const { data, id: dataset } = useDataset();
  const [copyStatus, setCopyStatus] = useState('');
  const estimate = useMemo(
    () => estimateBus(problem, design.placement, speed, true),
    [problem, design, speed],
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
          {design.placement.kind === 'belt' && problem.fluidLayouts
            ? 'Belt and fluid taps'
            : layoutNames[design.placement.kind]}{' '}
          · Overall score {fmt(design.score)} · {design.runs} machine runs
          {design.repeats > 1 ? ` · ${design.repeats} identical blocks` : ''}
        </span>
        <button
          type="button"
          class="cell-btn"
          title={`Copy ${design.label} at ${speed}× as JSON`}
          onClick={async () => {
            try {
              const json = busPlanJson({
                dataset,
                entries,
                machines,
                belt,
                problem,
                design,
                estimate,
              });
              await navigator.clipboard.writeText(JSON.stringify(json));
              setCopyStatus(`Copied ${speed}× plan!`);
            } catch {
              setCopyStatus('Could not copy JSON. Please try again.');
            }
          }}
        >
          Copy as JSON
        </button>
        {copyStatus && <span role="status">{copyStatus}</span>}
      </header>
      <div
        class="bus-unit-speed-summary"
        role="group"
        aria-label={`Machine performance for ${design.label}`}
      >
        {design.estimates.map((e) => (
          <button
            type="button"
            key={e.speed}
            aria-pressed={e.speed === speed}
            onClick={() => onSpeedChange(e.speed)}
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
          </button>
        ))}
      </div>
      {!estimate.overflow && (
        <>
          <div class="bus-unit-metrics">
            <span>
              <b>{fmt(estimate.cost)}</b> cost at {speed}×
            </span>
            <span>
              <b>{estimate.width}</b> tiles wide
            </span>
            {estimate.transfers.length > 0 && (
              <span>
                <b>{estimate.transfers.length}</b> direct transfers
              </span>
            )}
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
            {estimate.splitFluids > 0 && (
              <span>
                <b>{estimate.splitFluids}</b> fluids on both sides
              </span>
            )}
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
              machines={machines}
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
const tile = 16;
const stepWidth = 3 * tile;
const machineHeight = stepWidth;
const origin = 44;
const padding = 14;

function BusDiagram({
  estimate,
  palette,
  machines,
  laneCapacity,
  repeats,
}: {
  estimate: BusEstimate;
  palette: Map<ResourceId, string>;
  machines: readonly RecipeLabel[];
  laneCapacity: number;
  repeats: number;
}) {
  const { data, id: dataset } = useDataset();
  const { steps, transfers } = estimate;
  const stacked = steps.some((step) => step.side);
  const center =
    padding + estimate.northWidth * lanePitch + machineHeight / 2 + 14 + (stacked ? 4 * tile : 0);
  const height = center + machineHeight / 2 + 14 + estimate.southWidth * lanePitch + padding;
  const width = origin + estimate.width * tile + 18;
  const machineX = (i: number) => origin + steps[i].x * tile;
  const machineY = (i: number) => center + steps[i].y * tile;

  // Each bank follows the row it faces, skipping the other row's logical cuts.
  function bank(index: number, previous: number, south: boolean) {
    const step = steps[index];
    const tracks = south ? step.south : step.north;
    const start = origin + (previous < 0 ? 0 : bankEnd(steps, previous) * tile);
    const left = Math.max(start, machineX(index) - (step.side === 'north' ? tile : 0));
    const right = origin + bankEnd(steps, index) * tile;
    const laneY = (i: number, slot: number) =>
      machineY(i) + (south ? 1 : -1) * (machineHeight / 2 + 14 + (slot + 0.5) * lanePitch);
    const middle = (left + right) / 2;
    const taps = tracks.filter((lane) => lane.tap);
    const pairs = [...new Set(tracks.map((lane) => Math.floor(lane.slot / 2)))];
    return (
      <g key={index}>
        {pairs.map((pair) => (
          <rect
            key={pair}
            x={left}
            y={(laneY(index, pair * 2) + laneY(index, pair * 2 + 1)) / 2 - lanePitch + 1}
            width={right - left}
            height={2 * lanePitch - 2}
            fill="var(--border)"
          />
        ))}
        {tracks.map((lane) => {
          const y = laneY(index, lane.slot);
          const prior = steps[previous]?.[south ? 'south' : 'north'].find(
            (track) => track.id === lane.id,
          );
          const previousY = laneY(previous < 0 ? index : previous, prior?.slot ?? lane.slot);
          const x =
            machineX(index) +
            (lane.offset !== undefined
              ? (lane.offset + 0.5) * tile
              : ((taps.indexOf(lane) + 1) * stepWidth) / (taps.length + 1));
          const color = palette.get(lane.material);
          const edge = machineY(index) + ((south ? 1 : -1) * machineHeight) / 2;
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
              {lane.tap && (!step.fluidTaps || lane.offset !== undefined) && (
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

  function drawBank(south: boolean) {
    const indices = bankIndices(steps, south ? 'south' : 'north');
    return indices.map((index, i) => bank(index, indices[i - 1] ?? -1, south));
  }

  return (
    <svg
      class="bus-unit-diagram"
      role="img"
      aria-label={`Machines with forward ingredient lanes and westbound products, ${stacked ? 'two rows' : 'one row'}, ${transfers.length} direct transfers`}
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: `${width / 18}rem` }}
    >
      <text x="6" y={center - 4} class="bus-unit-direction">
        W
      </text>
      <text x="6" y={center + 9} class="bus-unit-direction">
        edge
      </text>
      {steps.map((step, index) => {
        const left = machineX(index);
        const y = machineY(index);
        const start = left - step.rearrangementWidth * tile;
        const cases = busLaneRoutingCases([...step.north, ...step.south]);
        const solved = cases.every(({ routing }) => routing !== undefined);
        const controlling = cases.find(
          ({ routing, width }) => routing && width === step.rearrangementWidth,
        );
        const status = solved ? 'solved:' : 'estimated:';
        const tileCount = `${step.rearrangementWidth} ${step.rearrangementWidth === 1 ? 'tile' : 'tiles'}`;
        const label = `${status} ${tileCount}`;
        const href =
          controlling?.routing &&
          `#${packEnvelope({
            dataset,
            v: 1,
            cs: '',
            gp: 0,
            cl: [],
            ci: 0,
            mo: {},
            lr: laneRoutingCaseBoard(controlling.routing),
          })}`;
        const labelX = (start + left) / 2;
        const labelY = height / 2;
        const rotateLabel = step.rearrangementWidth < (solved ? 3 : 4);
        const compactLabel = step.rearrangementWidth === 1;
        const lineSpacing = compactLabel ? 7 : 12;
        const block = (
          <>
            <rect
              x={start}
              y="4"
              width={step.rearrangementWidth * tile}
              height={height - 8}
              fill="var(--accent-bg)"
            />
            <text
              class="bus-unit-routing-label"
              x={labelX}
              y={labelY}
              text-anchor="middle"
              dominant-baseline="middle"
              style={compactLabel ? { fontSize: '7px' } : undefined}
              transform={rotateLabel ? `rotate(-90 ${labelX} ${labelY})` : undefined}
            >
              <tspan x={labelX} y={labelY - lineSpacing / 2}>
                {status}
              </tspan>
              <tspan x={labelX} y={labelY + lineSpacing / 2}>
                {tileCount}
              </tspan>
            </text>
          </>
        );
        return (
          <g key={index}>
            {step.rearrange &&
              (href ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  tabIndex={0}
                  aria-label={`${label}, open ${controlling?.side} bank in belt lane routing debugger`}
                >
                  {block}
                </a>
              ) : (
                block
              ))}
            {index > 0 && repeats > 1 && index % (steps.length / repeats) === 0 && (
              <path
                d={`M ${start} 4 V ${height - 4}`}
                stroke="var(--accent)"
                stroke-dasharray="3 3"
              />
            )}
            <rect
              x={left + 2}
              y={y - machineHeight / 2}
              width={stepWidth - 4}
              height={machineHeight}
              rx="4"
              class="bus-unit-machine"
            >
              <title>
                {machines[step.row].name}
                {step.direction ? ` · facing ${step.direction}` : ''}
              </title>
            </rect>
            <text
              x={left + stepWidth / 2}
              y={y + 5}
              text-anchor="middle"
              class="bus-unit-machine-label"
            >
              {machines[step.row].label}
            </text>
          </g>
        );
      })}
      {drawBank(false)}
      {drawBank(true)}
      {steps.flatMap(
        (step, index) =>
          step.fluidTaps?.map((tap) => {
            const x = machineX(index) + (tap.offset + 0.5) * tile;
            const sign = tap.side === 'north' ? -1 : 1;
            const edge = machineY(index) + (sign * machineHeight) / 2;
            const port = edge + sign * 10;
            const color = palette.get(tap.material);
            const target = tap.flow === 'input' ? edge : port;
            const direction = tap.flow === 'input' ? -sign : sign;
            return (
              <g key={`${index}/${tap.flow}/${tap.material}`}>
                <title>
                  {resourceName(data, tap.material)} · {fmt(tap.rate)}/s · fluid {tap.flow} ·{' '}
                  {tap.side} port · tile {tap.offset + 1}
                </title>
                <path d={`M ${x} ${edge} V ${port}`} stroke={color} stroke-width="3" />
                <circle cx={x} cy={port} r="3.5" stroke={color} fill="var(--bg)" />
                <path d={`M ${x} ${target} l -4 ${-direction * 5} h 8 Z`} fill={color} />
              </g>
            );
          }) ?? [],
      )}
      {transfers.map(({ from, to, material, rate, offset }, i) => {
        const vertical = steps[from].y !== steps[to].y;
        const west = !vertical && steps[from].x > steps[to].x;
        const direction = vertical ? 'north' : west ? 'west' : 'east';
        const x = vertical
          ? machineX(from) + tile * (offset + 0.5)
          : machineX(from) + (west ? 0 : stepWidth);
        const y = machineY(from) + (vertical ? -machineHeight / 2 : (offset - 1) * tile);
        const label = `${resourceName(data, material)} · ${fmt(rate)}/s directly from ${machines[steps[from].row].name} to ${machines[steps[to].row].name} · ${direction}`;
        return (
          <g
            key={i}
            transform={`translate(${x} ${y}) rotate(${vertical ? -90 : west ? 180 : 0})`}
            fill={palette.get(material)}
          >
            <title>{label}</title>
            <path d="M 0 -2 H 8 V -5 L 16 0 L 8 5 V 2 H 0 Z" />
          </g>
        );
      })}
    </svg>
  );
}
