import './lane-routing-debug.css';
import {
  laneRoutingCaseBoard,
  laneRoutingExamples,
} from '../compute/routing/lane-routing-width.ts';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { BeltDirection, BeltLane, BeltLaneRef, SplitterLine } from '../bp/belt-model.ts';
import type { Position } from '../bp/decode.ts';
import {
  analyzeLaneRouting,
  laneRoutingDefaults,
  laneRoutingFootprint,
  laneRoutingPlacementError,
  type LaneRoutingEntity,
  type LaneRoutingState,
} from '../compute/routing/lane-routing.ts';
import type { State } from '../ts.ts';
import { LaneRoutingSolve } from './lane-routing-solve.tsx';
import {
  LaneRoutingDebugGrid,
  laneRoutingColours,
  laneRoutingDirections,
  laneRoutingLabels,
} from './lane-routing-debug-grid.tsx';

type Mode = 'select' | 'delete' | LaneRoutingEntity['kind'];

const emptyEntities: LaneRoutingEntity[] = [];

function newEntity(kind: LaneRoutingEntity['kind'], direction: BeltDirection): LaneRoutingEntity {
  const tile = { x: 0, y: 0, direction };
  if (kind === 'source' || kind === 'sink') {
    return { ...tile, kind, items: { left: 'A', right: 'B' } };
  }
  if (kind === 'splitter') return { ...tile, kind, filter: 'A', filterOutput: 'left' };
  return { ...tile, kind };
}

function laneLabel(entities: LaneRoutingEntity[], ref: BeltLaneRef) {
  const entity = entities[ref.entityNumber];
  const tile = laneRoutingFootprint(entity)[ref.line === 'left' ? 0 : 1];
  return `${laneRoutingLabels[entity.kind]} (${tile.x}, ${tile.y}), ${ref.lane} lane${ref.splitterSide ? ` ${ref.splitterSide}` : ''}`;
}

function LaneRoutingEditor({
  entity,
  onChange,
  editing,
}: {
  entity: LaneRoutingEntity;
  onChange: (entity: LaneRoutingEntity) => boolean;
  editing: boolean;
}) {
  return (
    <fieldset class="lane-routing-editor">
      <legend>
        {editing
          ? `Edit ${laneRoutingLabels[entity.kind]} (${entity.x}, ${entity.y})`
          : `New ${laneRoutingLabels[entity.kind]}`}
      </legend>
      <label>
        Direction
        <select
          value={entity.direction}
          onChange={(event) => {
            if (
              !onChange({
                ...entity,
                direction: Number(event.currentTarget.value) as BeltDirection,
              })
            )
              event.currentTarget.value = String(entity.direction);
          }}
        >
          {laneRoutingDirections.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {(entity.kind === 'source' || entity.kind === 'sink') &&
        (['left', 'right'] as const).map((lane: BeltLane) => (
          <label key={lane}>
            {lane === 'left' ? 'Left lane' : 'Right lane'}
            <input
              type="text"
              value={entity.items[lane]}
              placeholder="Empty"
              onInput={(event) =>
                onChange({
                  ...entity,
                  items: { ...entity.items, [lane]: event.currentTarget.value },
                })
              }
            />
          </label>
        ))}
      {entity.kind === 'splitter' && (
        <>
          <label>
            Filter item
            <input
              type="text"
              value={entity.filter}
              onInput={(event) => onChange({ ...entity, filter: event.currentTarget.value })}
            />
          </label>
          <label>
            Filter output
            <select
              value={entity.filterOutput}
              onChange={(event) =>
                onChange({ ...entity, filterOutput: event.currentTarget.value as SplitterLine })
              }
            >
              <option value="left">Left belt</option>
              <option value="right">Right belt</option>
            </select>
          </label>
        </>
      )}
    </fieldset>
  );
}

export function LaneRoutingDebug({
  state: [settings, setSettings],
}: {
  state: State<LaneRoutingState | undefined>;
}) {
  const { width, height, undergroundReach } = { ...laneRoutingDefaults, ...settings };
  const entities = settings?.entities ?? emptyEntities;
  const [mode, setMode] = useState<Mode>('source');
  const [draft, setDraft] = useState<LaneRoutingEntity>(() => newEntity('source', 4));
  const [selected, setSelected] = useState<number>();
  const [size, setSize] = useState({
    width: String(width),
    height: String(height),
    reach: String(undergroundReach),
  });
  const [error, setError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const examples = useMemo(laneRoutingExamples, []);
  const [exampleId, setExampleId] = useState('3-median');
  const result = useMemo(
    () => analyzeLaneRouting(entities, undergroundReach),
    [entities, undergroundReach],
  );
  const colours = useMemo(() => laneRoutingColours(entities), [entities]);
  const editing = mode === 'select' && selected !== undefined ? entities[selected] : undefined;
  const editor = editing ?? (mode === 'select' || mode === 'delete' ? undefined : draft);

  useEffect(() => {
    setSize({ width: String(width), height: String(height), reach: String(undergroundReach) });
  }, [width, height, undergroundReach]);

  const setEntities = (next: LaneRoutingEntity[]) =>
    setSettings((previous) => ({ ...previous, entities: next }));

  const chooseMode = (next: Mode) => {
    setMode(next);
    setSelected(undefined);
    setError('');
    if (next !== 'select' && next !== 'delete')
      setDraft(newEntity(next, editor?.direction ?? draft.direction));
  };

  const clickTile = ({ x, y }: Position) => {
    setError('');
    const index = entities.findIndex((entity) =>
      laneRoutingFootprint(entity).some((tile) => tile.x === x && tile.y === y),
    );
    if (mode === 'select') {
      setSelected(index === -1 ? undefined : index);
      return;
    }
    if (mode === 'delete') {
      if (index !== -1) setEntities(entities.filter((_, i) => i !== index));
      return;
    }
    const entity = { ...draft, x, y };
    if (entity.kind === 'splitter' && !entity.filter.trim()) {
      setError('Enter a splitter filter item before placing it.');
      return;
    }
    if (
      index !== -1 &&
      entity.kind === 'belt' &&
      entities[index].kind === 'belt' &&
      entities[index].direction === entity.direction
    )
      return;
    const placementError = laneRoutingPlacementError(entity, entities, width, height);
    if (placementError) {
      setError(placementError);
      return;
    }
    setSettings((previous) => {
      const current = previous?.entities ?? emptyEntities;
      if (laneRoutingPlacementError(entity, current, width, height)) return previous;
      return { ...previous, entities: [...current, entity] };
    });
  };

  const editEntity = (entity: LaneRoutingEntity) => {
    setError('');
    if (!editing || selected === undefined) {
      setDraft(entity);
      return true;
    }
    const placementError = laneRoutingPlacementError(entity, entities, width, height, selected);
    if (placementError) {
      setError(placementError);
      return false;
    }
    setEntities(entities.map((other, index) => (index === selected ? entity : other)));
    return true;
  };

  const resize = () => {
    const nextWidth = Number(size.width);
    const nextHeight = Number(size.height);
    const nextReach = Number(size.reach);
    if (
      !Number.isInteger(nextWidth) ||
      nextWidth < 1 ||
      nextWidth > 24 ||
      !Number.isInteger(nextHeight) ||
      nextHeight < 1 ||
      nextHeight > 24 ||
      !Number.isInteger(nextReach) ||
      nextReach < 0
    ) {
      setError('Grid dimensions must be between 1 and 24, with a non-negative whole-tile reach.');
      return;
    }
    const nextEntities = entities.map((entity) =>
      (entity.kind === 'source' || entity.kind === 'sink') && entity.x === width
        ? { ...entity, x: nextWidth }
        : entity,
    );
    if (
      nextEntities.some((entity, index) =>
        laneRoutingPlacementError(entity, nextEntities, nextWidth, nextHeight, index),
      )
    ) {
      setError('Remove entities outside the new grid before resizing.');
      return;
    }
    setError('');
    setSettings({
      ...settings,
      width: nextWidth,
      height: nextHeight,
      undergroundReach: nextReach,
      entities: nextEntities,
    });
  };

  const satisfiedSinks = result.sinks.filter(({ satisfied }) => satisfied).length;
  return (
    <section class="lane-routing-debug" aria-labelledby="lane-routing-title">
      <h2 id="lane-routing-title">Belt lane routing debug</h2>
      <div class="lane-routing-controls">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const example = examples.find(({ id }) => id === exampleId);
            if (!example) return;
            const board = laneRoutingCaseBoard(example.routing);
            chooseMode('select');
            setCopyStatus('');
            setSize({
              width: String(board.width),
              height: String(board.height),
              reach: String(board.undergroundReach),
            });
            setSettings(board);
          }}
        >
          <fieldset class="lane-routing-editor">
            <legend>Lookup examples</legend>
            <label>
              Example
              <select
                value={exampleId}
                onChange={(event) => setExampleId(event.currentTarget.value)}
              >
                {examples.map(({ id, lanes, kind, routing }) => (
                  <option key={id} value={id}>
                    {lanes} {lanes === 1 ? 'lane' : 'lanes'} · {kind} · {routing.width}{' '}
                    {routing.width === 1 ? 'tile' : 'tiles'}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit">Load example</button>
          </fieldset>
        </form>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            resize();
          }}
        >
          <fieldset class="lane-routing-editor">
            <legend>Grid</legend>
            <label>
              Width{' '}
              <input
                type="number"
                min="1"
                max="24"
                required
                value={size.width}
                onInput={(event) => setSize({ ...size, width: event.currentTarget.value })}
              />
            </label>
            <label>
              Height{' '}
              <input
                type="number"
                min="1"
                max="24"
                required
                value={size.height}
                onInput={(event) => setSize({ ...size, height: event.currentTarget.value })}
              />
            </label>
            <label>
              Underground reach{' '}
              <input
                type="number"
                min="0"
                required
                value={size.reach}
                onInput={(event) => setSize({ ...size, reach: event.currentTarget.value })}
              />
            </label>
            <button type="submit">Apply grid</button>
          </fieldset>
        </form>
        <LaneRoutingSolve
          state={[settings, setSettings]}
          onReplace={() => {
            chooseMode('select');
            setCopyStatus('');
          }}
        />
        <div class="lane-routing-toolbar" role="toolbar" aria-label="Belt lane routing tools">
          {(
            [
              'select',
              'source',
              'sink',
              'belt',
              'underground-input',
              'underground-output',
              'splitter',
              'delete',
            ] as const
          ).map((tool) => (
            <button
              type="button"
              key={tool}
              aria-pressed={mode === tool}
              onClick={() => chooseMode(tool)}
            >
              {tool === 'select'
                ? 'Select / edit'
                : tool === 'delete'
                  ? 'Delete'
                  : laneRoutingLabels[tool]}
            </button>
          ))}
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(
                  JSON.stringify(
                    {
                      width,
                      height,
                      undergroundReach,
                      entities,
                      paths: result.paths,
                      sinks: result.sinks,
                      conflicts: result.conflicts,
                      satisfied: result.satisfied,
                    },
                    null,
                    2,
                  ),
                );
                setCopyStatus('Copied!');
              } catch {
                setCopyStatus('Could not copy JSON.');
              }
            }}
          >
            Copy as JSON
          </button>
        </div>
        {editor && <LaneRoutingEditor entity={editor} editing={!!editing} onChange={editEntity} />}
        <p class="lane-routing-hint">
          {mode === 'select'
            ? 'Select either tile of an entity to edit its properties.'
            : mode === 'delete'
              ? 'Select an entity to remove it.'
              : mode === 'splitter'
                ? 'Place the left belt of a splitter. The second belt extends to the right in its travel direction.'
                : mode === 'source' || mode === 'sink'
                  ? 'Place an interface. Leave an item blank for an empty lane. Choose east or west travel for interfaces in the outside columns.'
                  : mode === 'belt'
                    ? 'Choose a direction, then click or drag across empty tiles to paint belts.'
                    : 'Choose a direction and place the entity on an empty tile.'}
        </p>
        {error && (
          <p role="alert" class="lane-routing-error">
            {error}
          </p>
        )}
        {copyStatus && <p role="status">{copyStatus}</p>}
      </div>
      <div class="lane-routing-workspace">
        <div class="lane-routing-board">
          <LaneRoutingDebugGrid
            width={width}
            height={height}
            entities={entities}
            result={result}
            colours={colours}
            selected={selected}
            paintBelts={mode === 'belt'}
            onTile={clickTile}
          />
          <p class="lane-routing-hint">
            Left and right lanes are relative to the direction of travel. Dashed paths run
            underground. Red rings mark shared lanes.
          </p>
        </div>
        <section class="lane-routing-diagnostics" aria-label="Lane routing diagnostics">
          <h3>Result</h3>
          <p aria-live="polite" class="lane-routing-result" data-satisfied={result.satisfied}>
            {result.sinks.length === 0
              ? 'Add a sink to check the layout.'
              : result.satisfied
                ? 'All sinks satisfied. All source lanes delivered.'
                : `${satisfiedSinks} of ${result.sinks.length} sink lanes satisfied. Layout unsatisfied.`}
          </p>
          <p class="lane-routing-hint">
            Each occupied source lane represents one full lane of items.
          </p>
          <h4>Sink lanes</h4>
          {result.sinks.length === 0 ? (
            <p>No sinks placed.</p>
          ) : (
            <ul>
              {result.sinks.map(({ sink, expected, received, satisfied }) => (
                <li key={`${sink.entityNumber}-${sink.lane}`} data-satisfied={satisfied}>
                  <strong>
                    {satisfied ? '✓' : '✗'} {laneLabel(entities, sink)}
                  </strong>
                  <span>
                    Expected {expected || 'empty'} · Received {received.join(', ') || 'empty'}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <h4>Source paths</h4>
          {result.paths.length === 0 ? (
            <p>No occupied source lanes.</p>
          ) : (
            <ul>
              {result.paths.map(({ item, source, trace }, index) => {
                const last = trace.lanes.at(-1)!;
                const reachedSink =
                  trace.stop === 'end' && entities[last.entityNumber].kind === 'sink';
                return (
                  <li key={index}>
                    <strong>
                      <i style={{ background: colours.get(item) }} />
                      {item} · {laneLabel(entities, source)}
                    </strong>
                    <span>
                      {trace.stop === 'cycle'
                        ? 'Cycle at'
                        : reachedSink
                          ? 'Delivered to'
                          : 'Stopped at'}{' '}
                      {laneLabel(entities, last)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {result.conflicts.length > 0 && (
            <>
              <h4>Shared lanes ({result.conflicts.length})</h4>
              <ul>
                {result.conflicts.map((ref, index) => (
                  <li key={index} data-satisfied={false}>
                    {laneLabel(entities, ref)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </section>
  );
}
