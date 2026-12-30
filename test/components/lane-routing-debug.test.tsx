// @vitest-environment happy-dom

import { cleanup, screen } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { LaneRoutingDebug } from '../../src/components/lane-routing-debug.tsx';
import {
  LaneRoutingDebugGrid,
  laneRoutingColours,
} from '../../src/components/lane-routing-debug-grid.tsx';
import {
  analyzeLaneRouting,
  type LaneRoutingEntity,
} from '../../src/compute/routing/lane-routing.ts';
import {
  laneRoutingCaseBoard,
  laneRoutingExamples,
} from '../../src/compute/routing/lane-routing-width.ts';
import { PageToggleButton } from '../../src/components/page-toggle-button.tsx';
import type { UrlState } from '../../src/boot/url-handler.tsx';
import { packEnvelope, parseEnvelope } from '../../src/boot/url-envelope.ts';
import { field } from '../../src/ts.ts';
import { render } from '../render-with-dataset.tsx';

function Example() {
  const uss = useState<UrlState>({
    v: 1,
    cs: '',
    gp: 0,
    cl: [],
    ci: 0,
    mo: {},
    rd: {},
  });
  return (
    <>
      <PageToggleButton uss={uss} page="lr" />
      <PageToggleButton uss={uss} page="rd" />
      {uss[0].lr && <LaneRoutingDebug state={field(uss, 'lr')} />}
      <output aria-label="URL state">{JSON.stringify(uss[0])}</output>
    </>
  );
}

describe('LaneRoutingDebug', () => {
  afterEach(cleanup);

  it('loads a median or maximum lookup example into the editable board', async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.click(screen.getByRole('button', { name: 'Debug belt lane routing' }));
    const picker = screen.getByRole('combobox', { name: 'Example' });
    expect(
      screen.getAllByRole('option').filter((option) => option.textContent?.includes(' · ')),
    ).toHaveLength(10);
    const examples = laneRoutingExamples();
    for (const id of ['3-median', '5-maximum']) {
      await user.selectOptions(picker, id);
      await user.click(screen.getByRole('button', { name: 'Load example' }));
      const expected = laneRoutingCaseBoard(examples.find((example) => example.id === id)!.routing);
      const state = JSON.parse(screen.getByRole('status', { name: 'URL state' }).textContent!);
      expect(state.lr).toEqual(expected);
      expect((screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement).value).toBe(
        String(expected.width),
      );
      expect(
        screen.getByRole('button', { name: 'Select / edit' }).getAttribute('aria-pressed'),
      ).toBe('true');
    }
  });

  it('solves from the interfaces and restores the previous board', async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.click(screen.getByRole('button', { name: 'Debug belt lane routing' }));
    await user.click(screen.getByRole('button', { name: 'Empty tile (-1, 2)' }));
    await user.click(screen.getByRole('button', { name: 'Sink' }));
    await user.click(screen.getByRole('button', { name: 'Empty tile (5, 2)' }));
    await user.click(screen.getByRole('button', { name: 'Solve' }));
    await screen.findByText(/Minimum width 1 · Cost 1/, {}, { timeout: 5000 });
    expect(screen.getByText('All sinks satisfied. All source lanes delivered.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sink at (1, 2)' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Restore previous layout' }));
    expect(screen.getByRole('button', { name: 'Sink at (5, 2)' })).toBeTruthy();
    expect(screen.getByText('0 of 2 sink lanes satisfied. Layout unsatisfied.')).toBeTruthy();
  }, 10000);

  it('places westbound interfaces, resizes the east source, and solves', async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.click(screen.getByRole('button', { name: 'Debug belt lane routing' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Direction' }), '12');
    await user.click(screen.getByRole('button', { name: 'Empty tile (5, 2)' }));
    await user.click(screen.getByRole('button', { name: 'Sink' }));
    await user.click(screen.getByRole('button', { name: 'Empty tile (-1, 2)' }));
    const width = screen.getByRole('spinbutton', { name: 'Width' });
    await user.clear(width);
    await user.type(width, '3');
    await user.click(screen.getByRole('button', { name: 'Apply grid' }));
    expect(screen.getByRole('button', { name: 'Source at (3, 2)' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Solve' }));
    await screen.findByText(/Minimum width 1 · Cost 1/, {}, { timeout: 5000 });
    expect(screen.getByText('All sinks satisfied. All source lanes delivered.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Source at (1, 2)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sink at (-1, 2)' })).toBeTruthy();
  }, 10000);

  it('draws consecutive bends as tangent quarter circles with separate inner and outer lanes', () => {
    const entities: LaneRoutingEntity[] = [
      { kind: 'source', x: 0, y: 0, direction: 4, items: { left: 'A', right: 'B' } },
      { kind: 'belt', x: 1, y: 0, direction: 8 },
      { kind: 'belt', x: 1, y: 1, direction: 4 },
      { kind: 'sink', x: 2, y: 1, direction: 4, items: { left: 'A', right: 'B' } },
    ];
    render(
      <LaneRoutingDebugGrid
        width={5}
        height={5}
        entities={entities}
        result={analyzeLaneRouting(entities)}
        colours={laneRoutingColours(entities)}
        selected={undefined}
        paintBelts={false}
        onTile={() => {}}
      />,
    );
    const paths = (name: string) =>
      Array.from(screen.getByRole('img', { name }).querySelectorAll('path'), (path) =>
        path.getAttribute('d'),
      ).slice(0, 3);
    expect(paths('Path for A from source (0, 0) left lane')).toEqual([
      'M 0.5 0.27 L 1 0.27 A 0.73 0.73 0 0 1 1.73 1',
      'M 1.73 1 L 1.73 1 A 0.27 0.27 0 0 0 2 1.27',
      'M 2 1.27 L 2.5 1.27',
    ]);
    expect(paths('Path for B from source (0, 0) right lane')).toEqual([
      'M 0.5 0.73 L 1 0.73 A 0.27 0.27 0 0 1 1.27 1',
      'M 1.27 1 L 1.27 1 A 0.73 0.73 0 0 0 2 1.73',
      'M 2 1.73 L 2.5 1.73',
    ]);
  });

  it('places interfaces and belts, checks sinks, and updates traces after editing', async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.click(screen.getByRole('button', { name: 'Debug belt lane routing' }));
    expect(screen.getByRole('heading', { name: 'Belt lane routing debug' })).toBeTruthy();
    expect((screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement).value).toBe('5');
    await user.click(screen.getByRole('button', { name: 'Empty tile (-1, 2)' }));
    await user.click(screen.getByRole('button', { name: 'Sink' }));
    await user.click(screen.getByRole('button', { name: 'Empty tile (5, 2)' }));
    expect(screen.getByText('0 of 2 sink lanes satisfied. Layout unsatisfied.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Belt' }));
    for (let x = 0; x < 5; x++) {
      await user.click(screen.getByRole('button', { name: `Empty tile (${x}, 2)` }));
    }
    expect(screen.getByText('All sinks satisfied. All source lanes delivered.')).toBeTruthy();
    expect(
      screen.getByRole('img', { name: 'Path for A from source (-1, 2) left lane' }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Select / edit' }));
    await user.click(screen.getByRole('button', { name: 'Sink at (5, 2)' }));
    await user.clear(screen.getByRole('textbox', { name: 'Right lane' }));
    expect(screen.getByText('1 of 2 sink lanes satisfied. Layout unsatisfied.')).toBeTruthy();
    expect(screen.getByText('Expected empty · Received B')).toBeTruthy();
    const state = JSON.parse(screen.getByRole('status', { name: 'URL state' }).textContent!);
    expect(state.rd).toBeUndefined();
    expect(state.lr.entities).toHaveLength(7);
    expect(parseEnvelope('#' + packEnvelope(state))).toEqual({ kind: 'ok', packed: state });
    await user.click(screen.getByRole('button', { name: 'Debug routing' }));
    expect(screen.queryByRole('heading', { name: 'Belt lane routing debug' })).toBeNull();
    expect(
      JSON.parse(screen.getByRole('status', { name: 'URL state' }).textContent!).lr,
    ).toBeUndefined();
  });

  it('places and deletes a two-tile splitter using either occupied tile', async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.click(screen.getByRole('button', { name: 'Debug belt lane routing' }));
    await user.click(screen.getByRole('button', { name: 'Filtered splitter' }));
    await user.click(screen.getByRole('button', { name: 'Empty tile (2, 4)' }));
    expect(screen.getByRole('alert').textContent).toContain('must fit');
    await user.click(screen.getByRole('button', { name: 'Empty tile (2, 2)' }));
    expect(screen.getByRole('button', { name: 'Filtered splitter at (2, 3)' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Select / edit' }));
    await user.click(screen.getByRole('button', { name: 'Filtered splitter at (2, 3)' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter output' }), 'right');
    expect(
      (screen.getByRole('combobox', { name: 'Filter output' }) as HTMLSelectElement).value,
    ).toBe('right');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Filtered splitter at (2, 3)' }));
    expect(screen.getByRole('button', { name: 'Empty tile (2, 2)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Empty tile (2, 3)' })).toBeTruthy();
  });
});
