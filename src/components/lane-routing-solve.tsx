import { useEffect, useRef, useState } from 'preact/hooks';
import type { LaneRoutingState } from '../compute/routing/lane-routing.ts';
import type { State } from '../ts.ts';

interface SolveStatus {
  board?: LaneRoutingState;
  message: string;
  running?: boolean;
  previous?: LaneRoutingState;
}

export function LaneRoutingSolve({
  state: [settings, setSettings],
  onReplace,
}: {
  state: State<LaneRoutingState | undefined>;
  onReplace: () => void;
}) {
  const [seconds, setSeconds] = useState('5');
  const [fixedWidth, setFixedWidth] = useState(false);
  const [status, setStatus] = useState<SolveStatus>();
  const active = useRef<AbortController>();
  const current = status?.board === settings ? status : undefined;

  useEffect(() => () => active.current?.abort(), [settings]);

  const solve = async () => {
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const start = performance.now();
    const progress = (message: string) => setStatus({ board: settings, running: true, message });
    progress('Loading CP-SAT…');
    try {
      const { solveLaneRouting } = await import('../compute/routing/lane-routing-solver.ts');
      const result = await solveLaneRouting(settings ?? {}, {
        signal,
        fixedWidth,
        secondsPerWidth: Number(seconds),
        onWidth: (width) => progress(`Solving width ${width}…`),
      });
      if (signal.aborted) return;
      if (!('layout' in result)) {
        setStatus({ board: settings, message: result.message });
        return;
      }
      const { layout, cost, minimumWidthProven, timedOutWidths } = result;
      const count = (kind: string) => layout.entities.filter((e) => e.kind === kind).length;
      const elapsed = ((performance.now() - start) / 1000).toFixed(2);
      const widthLabel = fixedWidth
        ? 'Fixed width'
        : minimumWidthProven
          ? 'Minimum width'
          : 'Width (minimum unknown)';
      const outcome = result.status === 'optimal' ? 'Optimal' : 'Feasible';
      setStatus({
        board: layout,
        previous: settings,
        message: [
          outcome,
          `${widthLabel} ${layout.width}`,
          `Cost ${cost}`,
          `Belts ${count('belt')}`,
          `Splitters ${count('splitter')}`,
          `Underground pairs ${count('underground-input')}`,
          `${elapsed} s`,
          ...(timedOutWidths.length ? [`Timed out at widths ${timedOutWidths.join(', ')}`] : []),
        ].join(' · '),
      });
      onReplace();
      setSettings((previous) => (previous === settings ? layout : previous));
    } catch (error) {
      if (!signal.aborted)
        setStatus({
          board: settings,
          message: error instanceof Error ? error.message : String(error),
        });
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!current?.running) void solve();
      }}
    >
      <fieldset class="lane-routing-editor">
        <legend>CP-SAT routing</legend>
        <label>
          Width search
          <select
            disabled={current?.running}
            value={fixedWidth ? 'fixed' : 'narrow'}
            onChange={(event) => setFixedWidth(event.currentTarget.value === 'fixed')}
          >
            <option value="narrow">Narrowest up to grid width</option>
            <option value="fixed">Current width only</option>
          </select>
        </label>
        <label>
          Seconds per width
          <input
            type="number"
            required
            min="0.1"
            step="any"
            disabled={current?.running}
            value={seconds}
            onInput={(event) => setSeconds(event.currentTarget.value)}
          />
        </label>
        {current?.running ? (
          <button
            type="button"
            onClick={() => {
              active.current?.abort();
              setStatus({ board: settings, message: 'Search stopped.' });
            }}
          >
            Stop
          </button>
        ) : (
          <button type="submit">Solve</button>
        )}
        {current?.previous && (
          <button
            type="button"
            onClick={() => {
              onReplace();
              setSettings(current.previous);
              setStatus(undefined);
            }}
          >
            Restore previous layout
          </button>
        )}
        <span class="lane-routing-hint">
          Solves from sources and sinks. A solution replaces the routing.
        </span>
        {current && <span role="status">{current.message}</span>}
      </fieldset>
    </form>
  );
}
