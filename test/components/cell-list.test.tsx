// @vitest-environment happy-dom

import { cleanup, fireEvent, screen, within } from '@testing-library/preact';
import { render } from '../render-with-dataset.tsx';
import userEvent from '@testing-library/user-event';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CellList } from '../../src/components/cell-list.tsx';
import { CellLayoutSurface } from '../../src/components/layout/layout.tsx';
import type { busPlanJson } from '../../src/components/bus-unit/as-json.ts';
import { newCell, type Cell } from '../../src/cell.ts';
import { noChoice } from '../../src/data';
import type { ResourceId } from '../../src/types.ts';
import { useDataset } from '../../src/dataset/context.tsx';

afterEach(cleanup);

function CellListExample({
  cell = newCell(),
  onCell,
}: {
  cell?: Cell;
  onCell?: (cell: Cell) => void;
}) {
  const ds = useDataset();
  const cells = useState<Cell[]>([cell]);
  const active = useState(0);
  onCell?.(cells[0][0]);
  return (
    <CellList
      cells={cells}
      active={active}
      progress={0}
      chosen={noChoice(ds)}
      setSearch={() => undefined}
    />
  );
}

const splitProposalEntries: Cell['entries'] = [
  'bob-processing-electronics',
  'bob-silicon-nitride',
  'bob-silicon-powder',
  'bob-silicon-wafer',
  'angels-mono-silicon',
  'angels-mono-silicon-seed',
  'angels-liquid-molten-silicon',
  'angels-chemical-void-angels-gas-oxygen',
  'angels-air-separation',
  'angels-gas-compressed-air',
].map((recipe, index) => ({ recipe, count: index === 0 ? 15 : undefined }));

describe('CellList', () => {
  it('adds and removes a Bob layout and persists its type', async () => {
    const user = userEvent.setup();
    const onCell = vi.fn();
    render(<CellListExample onCell={onCell} />);
    await user.click(screen.getByRole('button', { name: '+ bob layout' }));
    expect(screen.getByRole('region', { name: 'Bob layout' })).toBeTruthy();
    expect(onCell.mock.lastCall![0].layout).toEqual({ type: 'bobs' });
    expect(screen.getByRole('button', { name: '+ layout' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'remove bob layout' }));
    expect(screen.queryByRole('region', { name: 'Bob layout' })).toBeNull();
    expect(onCell.mock.lastCall![0].layout).toBeUndefined();
  });

  it('shows bus unit lane sketches with rounded-up machine counts and changes their speed', async () => {
    const user = userEvent.setup();
    const onCell = vi.fn();
    render(
      <CellListExample
        cell={{
          entries: [
            { recipe: 'copper-cable', count: 1.5 },
            { recipe: 'iron-plate', count: 3 },
          ],
        }}
        onCell={onCell}
      />,
    );
    await user.click(screen.getByRole('button', { name: '+ bus unit' }));
    const bus = screen.getByRole('region', { name: 'Bus unit' });
    expect(bus.textContent).toContain('Machine counts rounded up');
    expect(bus.textContent).toContain('Copper wire × 2 (75% utilization)');
    expect(bus.textContent).toContain('Iron plate × 3');
    expect(screen.getAllByText('C').length).toBeGreaterThan(1);
    expect(screen.getAllByText('I').length).toBeGreaterThan(1);
    expect(
      screen.getAllByRole('img', { name: /Machines with forward ingredient lanes/ }).length,
    ).toBeGreaterThan(0);
    const twoTimes = within(bus).getAllByRole('button', { name: /^2×/ });
    expect(twoTimes.length).toBeGreaterThan(1);
    await user.click(twoTimes[1]);
    expect(twoTimes.every((button) => button.getAttribute('aria-pressed') === 'true')).toBe(true);
    expect(
      within(bus)
        .getAllByRole('button', { name: /^1×/ })
        .every((button) => button.getAttribute('aria-pressed') === 'false'),
    ).toBe(true);
    expect(within(bus).getAllByText(/cost at 2×/).length).toBe(twoTimes.length);

    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const card = within(within(bus).getAllByRole('article')[1]);
    await user.click(card.getByRole('button', { name: 'Copy as JSON' }));
    expect(writeText).toHaveBeenCalledOnce();
    const exported: ReturnType<typeof busPlanJson> = JSON.parse(writeText.mock.calls[0][0]);
    expect(exported.type).toBe('bus-unit-plan');
    expect(card.getByText(exported.design.label)).toBeTruthy();
    expect(exported.plan.speed).toBe(2);
    expect(exported.machines).toMatchObject([
      { label: 'C', entry: { recipe: 'copper-cable' }, physicalCount: 2, utilization: 0.75 },
      { label: 'I', entry: { recipe: 'iron-plate' }, physicalCount: 3, utilization: 1 },
    ]);
    expect(Object.keys(exported.baseSupply).length).toBeGreaterThan(0);
    expect(Object.keys(exported.machines[0].baseInputRates).length).toBeGreaterThan(0);
    expect(exported.plan.steps.map((step) => step.row)).toEqual(exported.design.order);
    expect(exported.plan.steps.some((step) => step.north.length + step.south.length > 0)).toBe(
      true,
    );
    expect(exported.speedEstimates.map((summary) => summary.speed)).toEqual([1, 1.5, 2, 3, 6]);
    expect(card.getByRole('status').textContent).toContain('Copied 2× plan');
    writeText.mockRestore();
    expect(onCell.mock.lastCall![0].layout).toEqual({ type: 'bus' });
    await user.click(screen.getByRole('button', { name: 'remove bus unit' }));
    expect(screen.queryByRole('region', { name: 'Bus unit' })).toBeNull();
  });

  it('can switch from a Bob layout back to a rail layout', async () => {
    const user = userEvent.setup();
    render(<CellListExample cell={{ entries: [], layout: { type: 'bobs' } }} />);
    await user.click(screen.getByRole('button', { name: '+ layout' }));
    expect(screen.getByRole('region', { name: 'Layout' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Bob layout' })).toBeNull();
    expect(screen.getByRole('button', { name: '+ bob layout' })).toBeTruthy();
  });

  it('adds and removes a single design canvas', async () => {
    const user = userEvent.setup();
    render(<CellListExample />);

    await user.click(screen.getByRole('button', { name: '+ design' }));

    expect(screen.getByRole('region', { name: 'Design' })).toBeTruthy();
    expect(screen.getAllByRole('region', { name: 'Design canvas' })).toHaveLength(1);
    expect(screen.getByRole('complementary', { name: 'Design controls' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'remove design' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'remove design' }));

    expect(screen.queryByRole('region', { name: 'Design' })).toBeNull();
    expect(screen.getByRole('button', { name: '+ design' })).toBeTruthy();
  });

  it('adds a layout surface with its rail blueprint centred in the grid', async () => {
    const user = userEvent.setup();
    render(<CellListExample cell={newCell('copper-cable')} />);

    await user.click(screen.getByRole('button', { name: '+ layout' }));

    expect(screen.getByRole('region', { name: 'Layout' }).classList.contains('cell-layout')).toBe(
      true,
    );
    const blueprint = screen.getByRole('img', {
      name: 'Rail blueprint entities: 1 input, 1 output rail brick',
    });
    expect(blueprint.classList.contains('cell-layout-blueprint-entities')).toBe(true);
    expect(blueprint.getAttribute('viewBox')).toBe('0 0 192 128');
    expect(screen.getByRole('button', { name: 'remove layout' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'remove layout' }));

    expect(screen.queryByRole('region', { name: 'Layout' })).toBeNull();
    expect(screen.getByRole('button', { name: '+ layout' })).toBeTruthy();
  });

  it('saves dragged positions in the cell and restores them when reopened', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    try {
      const onCell = vi.fn();
      const { container, unmount } = render(
        <CellListExample cell={{ ...newCell('copper-cable'), layout: {} }} onCell={onCell} />,
      );
      const svg = container.querySelector('svg.cell-layout-modules')!;
      vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 192,
        height: 128,
      } as DOMRect);
      const node = container.querySelector('[data-layout-module]')!;
      const id = node.getAttribute('data-layout-module')!;
      const rect = node.querySelector('rect')!;
      fireEvent.pointerDown(node, {
        pointerId: 1,
        button: 0,
        clientX: Number(rect.getAttribute('x')),
        clientY: Number(rect.getAttribute('y')),
      });
      fireEvent.pointerMove(svg, { pointerId: 1, clientX: 60, clientY: 50 });
      fireEvent.pointerUp(node, { pointerId: 1 });
      fireEvent.click(node);
      const saved: Cell = onCell.mock.lastCall![0];
      expect(saved.layout?.frozenModules).toEqual({ [id]: { x: 60, y: 50 } });
      expect(Number(rect.getAttribute('x'))).toBe(60);
      unmount();

      const restored = render(
        <CellListExample cell={JSON.parse(JSON.stringify(saved))} onCell={onCell} />,
      );
      const restoredNode = restored.container.querySelector('[data-layout-module]')!;
      expect(Number(restoredNode.querySelector('rect')!.getAttribute('x'))).toBe(60);
      fireEvent.click(restoredNode);
      expect(onCell.mock.lastCall![0].layout?.frozenModules).toBeUndefined();
      restored.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('places split proposals beside an existing layout', () => {
    render(
      <CellListExample
        cell={{
          entries: splitProposalEntries,
          layout: {},
        }}
      />,
    );

    const layout = screen.getByRole('region', { name: 'Layout' });
    const proposals = screen.getByRole('region', { name: 'Proposed splits' });
    expect(layout.parentElement?.parentElement).toBe(proposals.parentElement);
    expect(layout.parentElement?.parentElement?.classList.contains('cell-layout-row')).toBe(true);
  });

  it('does not display split proposals without a layout', () => {
    render(<CellListExample cell={{ entries: splitProposalEntries }} />);

    expect(screen.queryByRole('region', { name: 'Proposed splits' })).toBeNull();
  });

  it('uses the radar’s automatic stacked-input mode for a layout rail blueprint', () => {
    const inputs = Array.from({ length: 6 }, () => 'item:iron-plate' as ResourceId);
    const { container } = render(<CellLayoutSurface layout={{}} inputs={inputs} outputs={[]} />);

    expect(
      screen.getByRole('img', {
        name: 'Rail blueprint entities: 6 stacked input, 0 output rail brick',
      }),
    ).toBeTruthy();
    expect(container.querySelector('[data-layout-station="1"]')?.getAttribute('transform')).toBe(
      'translate(48 112)',
    );
  });

  it('places solid-request footprints on the rendered input rails', () => {
    const inputs: ResourceId[] = ['item:iron-plate', 'item:copper-plate'];
    const { container } = render(<CellLayoutSurface layout={{}} inputs={inputs} outputs={[]} />);

    expect(screen.getByLabelText('2 input station footprints')).toBeTruthy();
    expect(container.querySelector('[data-layout-station="1"]')?.getAttribute('transform')).toBe(
      'translate(9 89)',
    );
    expect(container.querySelector('[data-layout-station="2"]')?.getAttribute('transform')).toBe(
      'translate(21 81)',
    );
    expect(
      container
        .querySelector('[data-layout-station="1"] [data-layout-resource]')
        ?.getAttribute('data-layout-resource'),
    ).toBe('item:iron-plate');
    expect(
      container
        .querySelector('[data-layout-station="2"] [data-layout-resource]')
        ?.getAttribute('data-layout-resource'),
    ).toBe('item:copper-plate');
    expect(container.querySelectorAll('[data-layout-building]')).toHaveLength(8);
    expect(container.querySelector('[data-layout-building="-2,-17"]')?.getAttribute('x')).toBe(
      '-4',
    );
    expect(container.querySelector('[data-layout-building="6,-17"]')?.getAttribute('x')).toBe('3');
    expect(container.querySelector('[data-layout-building="-2,-17"]')?.getAttribute('width')).toBe(
      '5',
    );
    expect(container.querySelector('[data-layout-building="6,-17"]')?.getAttribute('width')).toBe(
      '5',
    );
    expect(container.querySelector('[data-layout-building="-2,-17"]')?.getAttribute('y')).toBe(
      '-20.5',
    );
    expect(container.querySelector('[data-layout-building="-2,-17"]')?.getAttribute('height')).toBe(
      '7',
    );
    expect(container.querySelector('[data-layout-splitter="5,4.5"]')?.getAttribute('x')).toBe('4');
    expect(container.querySelector('[data-layout-splitter="7,4.5"]')?.getAttribute('x')).toBe('6');
  });

  it('places solid-provide footprints on the rendered output rails', () => {
    const outputs: ResourceId[] = ['item:iron-plate', 'item:copper-plate'];
    const { container } = render(<CellLayoutSurface layout={{}} inputs={[]} outputs={outputs} />);

    expect(screen.getByLabelText('2 output station footprints')).toBeTruthy();
    expect(
      container.querySelector('[data-layout-output-station="1"]')?.getAttribute('transform'),
    ).toBe('translate(183 39)');
    expect(
      container.querySelector('[data-layout-output-station="2"]')?.getAttribute('transform'),
    ).toBe('translate(171 47)');
    expect(
      container
        .querySelector('[data-layout-output-station="1"] [data-layout-resource]')
        ?.getAttribute('data-layout-resource'),
    ).toBe('item:iron-plate');
    expect(
      container
        .querySelector('[data-layout-output-station="2"] [data-layout-resource]')
        ?.getAttribute('data-layout-resource'),
    ).toBe('item:copper-plate');
    expect(container.querySelectorAll('[data-layout-output-building]')).toHaveLength(4);
    expect(
      container.querySelector('[data-layout-output-building="-6,10"]')?.getAttribute('x'),
    ).toBe('-8');
    expect(
      container.querySelector('[data-layout-output-building="-6,10"]')?.getAttribute('y'),
    ).toBe('6.5');
    expect(
      container.querySelector('[data-layout-output-belt="north"]')?.getAttribute('width'),
    ).toBe('4');
  });

  it('fills the design canvas with the solved number of a recipe’s assemblers', async () => {
    const user = userEvent.setup();
    render(<CellListExample cell={newCell('copper-cable')} />);

    await user.click(screen.getByRole('button', { name: '+ design' }));

    const recipe = screen.getByRole('button', { name: 'Set Copper wire assemblers to 1' });
    expect((recipe as HTMLButtonElement).disabled).toBe(false);

    await user.click(recipe);

    expect((recipe as HTMLButtonElement).disabled).toBe(true);
    expect(recipe.closest('section')?.dataset.entityCount).toBe('1');
  });

  it('places added assemblers at the nearest free position to the design origin', async () => {
    const user = userEvent.setup();
    render(
      <CellListExample
        cell={{
          ...newCell('copper-cable'),
          design: {
            entities: [{ kind: 'belt', position: { x: 0, y: 0 }, direction: 'east' }],
          },
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Set Copper wire assemblers to 1' }));

    expect(screen.getByRole('img', { name: 'Copper wire assembler at 0, -1' })).toBeTruthy();
  });
});
