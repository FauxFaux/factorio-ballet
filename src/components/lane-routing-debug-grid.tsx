import { useRef } from 'preact/hooks';
import { add, directionVector, leftVector, portsFor, scale } from '../bp/belt-inserters.ts';
import {
  beltDirection,
  type BeltConnection,
  type BeltDirection,
  type BeltLaneRef,
} from '../bp/belt-model.ts';
import type { Position } from '../bp/decode.ts';
import { CARBON_LIGHT } from '../compute/colours.ts';
import {
  laneRoutingFootprint,
  type LaneRoutingEntity,
  type LaneRoutingResult,
} from '../compute/routing/lane-routing.ts';

export const laneRoutingLabels = {
  source: 'Source',
  sink: 'Sink',
  belt: 'Belt',
  'underground-input': 'Underground input',
  'underground-output': 'Underground output',
  splitter: 'Filtered splitter',
} satisfies Record<LaneRoutingEntity['kind'], string>;

export const laneRoutingDirections = [
  { value: 0, label: 'North ↑' },
  { value: 4, label: 'East →' },
  { value: 8, label: 'South ↓' },
  { value: 12, label: 'West ←' },
] as const;

export function laneRoutingColours(entities: LaneRoutingEntity[]): Map<string, string> {
  const colourList = [
    CARBON_LIGHT.Cyan50,
    CARBON_LIGHT.Magenta50,
    CARBON_LIGHT.Yellow50,
    CARBON_LIGHT.Teal50,
    CARBON_LIGHT.Purple50,
    CARBON_LIGHT.Red50,
  ];
  const items = [
    ...new Set(
      entities.flatMap((entity) =>
        entity.kind === 'source' || entity.kind === 'sink'
          ? Object.values(entity.items).filter(Boolean)
          : entity.kind === 'splitter' && entity.filter
            ? [entity.filter]
            : [],
      ),
    ),
  ].sort();
  return new Map(
    items.map((item, index) => [
      item,
      colourList[index] ?? `hsl(${(index * 137.5) % 360} 85% 68%)`,
    ]),
  );
}

const laneOffset = 0.23;

function lanePoint(result: LaneRoutingResult, ref: BeltLaneRef, along = 0): Position {
  const entity = result.graph.entities[ref.entityNumber];
  const port = portsFor(entity, ref.splitterSide).find(({ line }) => line === ref.line)!;
  const longitudinal =
    ref.splitterSide === 'input' ? -0.36 : ref.splitterSide === 'output' ? 0.36 : 0;
  return add(
    add(
      port.position,
      scale(leftVector(port.direction), ref.lane === 'left' ? laneOffset : -laneOffset),
    ),
    scale(directionVector(port.direction), longitudinal + along),
  );
}

function point({ x, y }: Position): string {
  return `${x} ${y}`;
}

function turnSweep(incoming: BeltDirection, outgoing: BeltDirection): 0 | 1 {
  return (outgoing - incoming + 16) % 16 === 4 ? 1 : 0;
}

function tracePoint(
  result: LaneRoutingResult,
  ref: BeltLaneRef,
  turns: ReadonlyMap<number, BeltDirection>,
): Position {
  // A turning tile's lane ends on its outgoing edge, so adjacent corners join tangentially.
  return lanePoint(result, ref, turns.has(ref.entityNumber) ? 0.5 : 0);
}

function connectionPath(
  result: LaneRoutingResult,
  connection: BeltConnection,
  turns: ReadonlyMap<number, BeltDirection>,
): string {
  const start = tracePoint(result, connection.from, turns);
  const end = tracePoint(result, connection.to, turns);
  if (connection.kind === 'turn') {
    const incoming = beltDirection(result.graph.entities[connection.from.entityNumber]);
    const target = result.graph.entities[connection.to.entityNumber];
    const offset = connection.to.lane === 'left' ? laneOffset : -laneOffset;
    const entry = add(
      add(target.position, scale(directionVector(incoming), -0.5)),
      scale(leftVector(incoming), offset),
    );
    const sweep = turnSweep(incoming, beltDirection(target));
    const radius = 0.5 + (sweep ? offset : -offset);
    return `M ${point(start)} L ${point(entry)} A ${radius} ${radius} 0 0 ${sweep} ${point(end)}`;
  }
  if (connection.kind === 'sideload') {
    const control = lanePoint(result, connection.from, 0.75);
    return `M ${point(start)} Q ${point(control)} ${point(end)}`;
  }
  return `M ${point(start)} L ${point(end)}`;
}

export function LaneRoutingDebugGrid({
  width,
  height,
  entities,
  result,
  colours,
  selected,
  paintBelts,
  onTile,
}: {
  width: number;
  height: number;
  entities: LaneRoutingEntity[];
  result: LaneRoutingResult;
  colours: Map<string, string>;
  selected: number | undefined;
  paintBelts: boolean;
  onTile: (position: Position) => void;
}) {
  const painting = useRef(false);
  const turns = new Map<number, BeltDirection>();
  for (const { from, to, kind } of result.graph.connections) {
    if (kind === 'turn')
      turns.set(to.entityNumber, beltDirection(result.graph.entities[from.entityNumber]));
  }
  const occupancy = new Map<string, number>();
  entities.forEach((entity, index) => {
    for (const tile of laneRoutingFootprint(entity)) occupancy.set(`${tile.x},${tile.y}`, index);
  });
  const tiles = Array.from({ length: height * (width + 2) }, (_, index) => ({
    x: (index % (width + 2)) - 1,
    y: Math.floor(index / (width + 2)),
  }));
  return (
    <svg
      class="lane-routing-grid"
      viewBox={`-1 0 ${width + 2} ${height}`}
      role="group"
      aria-label="Belt lane routing grid"
      onPointerUp={() => {
        painting.current = false;
      }}
      onPointerCancel={() => {
        painting.current = false;
      }}
      onPointerLeave={() => {
        painting.current = false;
      }}
    >
      {tiles.map(({ x, y }) => (
        <rect
          key={`${x},${y}`}
          class="lane-routing-cell"
          data-boundary={x === -1 || x === width}
          x={x}
          y={y}
          width="1"
          height="1"
        />
      ))}
      {entities.map((entity, index) => {
        const incoming = turns.get(index);
        const sweep = incoming === undefined ? undefined : turnSweep(incoming, entity.direction);
        const side = sweep === 1 ? 1 : -1;
        const arrowOffset = 0.46 * (1 - Math.SQRT1_2);
        return (
          <g key={index} aria-hidden="true">
            {laneRoutingFootprint(entity).map((tile, line) => (
              <g
                key={line}
                transform={`translate(${tile.x + 0.5} ${tile.y + 0.5}) rotate(${entity.direction * 22.5 - 90})`}
                class="lane-routing-entity"
                data-kind={entity.kind}
                data-selected={selected === index}
              >
                <rect x="-0.46" y="-0.46" width="0.92" height="0.92" rx="0.05" />
                {entity.kind === 'underground-input' || entity.kind === 'underground-output' ? (
                  <path
                    class="lane-routing-underground-cap"
                    d={
                      entity.kind === 'underground-input'
                        ? 'M 0.05 -0.46 H 0.46 V 0.46 H 0.05 Z'
                        : 'M -0.46 -0.46 H -0.05 V 0.46 H -0.46 Z'
                    }
                  />
                ) : null}
                <path
                  class="lane-routing-divider"
                  d={
                    sweep === undefined
                      ? 'M -0.46 0 H 0.46'
                      : `M 0 ${side * 0.46} A 0.46 0.46 0 0 ${sweep} 0.46 0`
                  }
                />
                <path
                  class="lane-routing-arrow"
                  d="M -0.13 -0.1 L 0.12 0 L -0.13 0.1"
                  transform={
                    sweep === undefined
                      ? undefined
                      : `translate(${arrowOffset} ${side * arrowOffset}) rotate(${-side * 45})`
                  }
                />
                {entity.kind === 'splitter' && (
                  <path
                    class="lane-routing-splitter-bar"
                    d={line === 0 ? 'M 0 -0.43 V 0.5' : 'M 0 -0.5 V 0.43'}
                    stroke={
                      line === (entity.filterOutput === 'left' ? 0 : 1)
                        ? (colours.get(entity.filter) ?? 'white')
                        : '#9ca3af'
                    }
                  />
                )}
              </g>
            ))}
          </g>
        );
      })}
      {result.graph.undergroundPairs.map(({ inputEntityNumber, outputEntityNumber }) => {
        const input = result.graph.entities[inputEntityNumber].position;
        const output = result.graph.entities[outputEntityNumber].position;
        return (
          <path
            key={inputEntityNumber}
            class="lane-routing-tunnel"
            d={`M ${point(input)} L ${point(output)}`}
            pointer-events="none"
          />
        );
      })}
      {/* Draw tunnels first so surface paths remain legible at crossings. */}
      {([true, false] as const).map((underground) => (
        <g key={String(underground)} pointer-events="none">
          {result.paths.map(({ item, source, trace }, index) => {
            const last = trace.lanes.at(-1)!;
            const end = tracePoint(result, last, turns);
            return (
              <g
                key={index}
                role={underground ? undefined : 'img'}
                aria-label={
                  underground
                    ? undefined
                    : `Path for ${item} from source (${entities[source.entityNumber].x}, ${entities[source.entityNumber].y}) ${source.lane} lane`
                }
                stroke={colours.get(item)}
              >
                {trace.connections
                  .filter(({ kind }) => (kind === 'underground') === underground)
                  .map((connection, edge) => (
                    <path
                      key={edge}
                      class="lane-routing-trace"
                      data-underground={underground}
                      d={connectionPath(result, connection, turns)}
                    />
                  ))}
                {!underground && (
                  <>
                    <path
                      class="lane-routing-trace"
                      d={`M ${point(lanePoint(result, source, -0.42))} L ${point(lanePoint(result, source))}`}
                    />
                    {entities[last.entityNumber].kind === 'sink' ? (
                      <path
                        class="lane-routing-trace"
                        d={`M ${point(end)} L ${point(lanePoint(result, last, 0.42))}`}
                      />
                    ) : (
                      <circle class="lane-routing-stop" cx={end.x} cy={end.y} r="0.087" />
                    )}
                  </>
                )}
              </g>
            );
          })}
        </g>
      ))}
      {result.conflicts.map((ref, index) => {
        const { x, y } = tracePoint(result, ref, turns);
        return <circle key={index} class="lane-routing-conflict" cx={x} cy={y} r="0.15" />;
      })}
      {entities.map((entity, index) => {
        if (entity.kind !== 'source' && entity.kind !== 'sink') return null;
        return (['left', 'right'] as const).map((lane) => {
          const { x, y } = lanePoint(
            result,
            { entityNumber: index, line: 'left', lane },
            entity.kind === 'source' ? -0.29 : 0.29,
          );
          const item = entity.items[lane];
          return (
            <text
              key={`${index}-${lane}`}
              class="lane-routing-item-label"
              x={x}
              y={y}
              fill={colours.get(item) ?? '#a1a1aa'}
            >
              {item.length > 4 ? item.slice(0, 3) + '…' : item || '∅'}
            </text>
          );
        });
      })}
      {tiles.map(({ x, y }) => {
        const index = occupancy.get(`${x},${y}`);
        const entity = index === undefined ? undefined : entities[index];
        const label = entity
          ? `${laneRoutingLabels[entity.kind]} at (${x}, ${y})`
          : `Empty tile (${x}, ${y})`;
        return (
          <rect
            key={`${x},${y}`}
            class="lane-routing-hit"
            x={x}
            y={y}
            width="1"
            height="1"
            role="button"
            tabIndex={0}
            aria-label={label}
            aria-pressed={index !== undefined && selected === index}
            onClick={() => onTile({ x, y })}
            onPointerDown={(event) => {
              if (!paintBelts || event.button !== 0) return;
              painting.current = true;
              onTile({ x, y });
            }}
            onPointerEnter={(event) => {
              if (paintBelts && painting.current && event.buttons & 1) onTile({ x, y });
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              onTile({ x, y });
            }}
          >
            <title>{label}</title>
          </rect>
        );
      })}
    </svg>
  );
}
