// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { parseEnvelope } from '../../../src/boot/url-envelope.ts';
import type { LaneRoutingState } from '../../../src/compute/routing/lane-routing.ts';
import { laneRoutingWidth } from '../../../src/compute/routing/lane-routing-width.ts';
import { BusUnit } from '../../../src/components/bus-unit/bus-unit.tsx';
import type { busPlanJson } from '../../../src/components/bus-unit/as-json.ts';
import { noChoice } from '../../../src/data/index.ts';
import { spaceAge } from '../../../src/dataset/catalogue/space-age.ts';
import { DatasetProvider } from '../../../src/dataset/context.tsx';
import { createDataset } from '../../../src/dataset/index.ts';
import { solveCell } from '../../../src/solve/index.ts';

afterEach(cleanup);

async function renderCircuits(count: number) {
  const ds = createDataset('space-age', await spaceAge());
  const chosen = noChoice(ds);
  const entries = [
    { recipe: 'electronic-circuit', count, machine: 'assembling-machine-2' },
    { recipe: 'copper-cable', machine: 'assembling-machine-2' },
  ];
  const solution = solveCell(ds, ds.data, { entries }, 0, chosen);
  const user = userEvent.setup();
  render(
    <DatasetProvider value={ds}>
      <BusUnit entries={entries} solution={solution} belt={chosen.belt} progress={0} />
    </DatasetProvider>,
  );
  return user;
}

it('renders both directions and exports a westward transfer to the center machine', async () => {
  const user = await renderCircuits(1);
  const card = within(screen.getAllByRole('article')[0]);
  const diagram = within(card.getByRole('img'));
  expect(
    diagram
      .getByText(/directly from Copper cable to Electronic circuit · west/)
      .parentElement?.getAttribute('transform'),
  ).toContain('rotate(180)');
  expect(
    diagram
      .getByText(/directly from Copper cable to Electronic circuit · east/)
      .parentElement?.getAttribute('transform'),
  ).toContain('rotate(0)');
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  await user.click(card.getByRole('button', { name: 'Copy as JSON' }));
  const json: ReturnType<typeof busPlanJson> = JSON.parse(write.mock.calls[0][0]);
  expect(json.design.order).toEqual([1, 0, 1]);
  expect(json.plan.transfers).toMatchObject([
    { from: 0, to: 1, rate: 2.25 },
    { from: 2, to: 1, rate: 2.25 },
  ]);
  write.mockRestore();
});

it('displays the Space Age cable stack and copies its selected speed, coordinates and transfers', async () => {
  const user = await renderCircuits(2);
  const card = within(
    screen.getAllByRole('article').find((article) => article.textContent?.includes('Two rows'))!,
  );
  await user.click(card.getByRole('button', { name: /^2×/ }));
  expect(card.getByRole('img').textContent).toContain(
    '6/s directly from Copper cable to Electronic circuit',
  );
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  await user.click(card.getByRole('button', { name: 'Copy as JSON' }));
  const json: ReturnType<typeof busPlanJson> = JSON.parse(write.mock.calls[0][0]);
  expect(json.version).toBe(2);
  expect(json.design.kind).toBe('stacked');
  expect(json.plan.steps.map((step) => step.y)).toEqual([0, 0, 0, -4, -4]);
  expect(json.plan.speed).toBe(2);
  expect(json.plan.transfers.map((t) => t.rate)).toEqual([6, 3, 3, 6]);
  expect(json.plan.cost).toBe(json.speedEstimates.find((e) => e.speed === 2)?.cost);
  write.mockRestore();
});

it('links a solved routing gap to its normalized debugger case', async () => {
  const ds = createDataset('space-age', await spaceAge());
  const chosen = noChoice(ds);
  const entries = [
    { recipe: 'advanced-circuit', count: 12, machine: 'assembling-machine-2' },
    { recipe: 'electronic-circuit', machine: 'assembling-machine-2' },
    { recipe: 'copper-cable', machine: 'assembling-machine-2' },
  ];
  const solution = solveCell(ds, ds.data, { entries }, 0, chosen);
  const user = userEvent.setup();
  render(
    <DatasetProvider value={ds}>
      <BusUnit entries={entries} solution={solution} belt={chosen.belt} progress={0} />
    </DatasetProvider>,
  );
  let label: Element | undefined;
  for (const article of screen.getAllByRole('article')) {
    const card = within(article);
    for (const speed of card.getAllByRole('button', { name: /^\d(?:\.\d)?×/ })) {
      await user.click(speed);
      label = card.queryAllByText('solved:')[0]?.closest('text') ?? undefined;
      if (label) break;
    }
    if (label) break;
  }
  if (!label) throw new Error('Expected a solved rearrangement');
  const link = label.closest('a')!;
  const envelope = parseEnvelope(link.getAttribute('href')!);
  expect(envelope.kind).toBe('ok');
  if (envelope.kind !== 'ok') throw new Error('Invalid debugger link');
  const board = envelope.packed.lr as Required<LaneRoutingState>;
  expect(envelope.packed.dataset).toBe('space-age');
  expect(board).toMatchObject({ height: 4, undergroundReach: 4 });
  expect([...label.querySelectorAll('tspan')].map((line) => line.textContent)).toEqual([
    'solved:',
    `${board.width} ${board.width === 1 ? 'tile' : 'tiles'}`,
  ]);
  const interfaces = board.entities.filter((entity) => 'items' in entity);
  const sources = interfaces.filter((entity) => entity.kind === 'source');
  const sinks = interfaces.filter((entity) => entity.kind === 'sink');
  expect(sources.every((entity) => entity.x === -1)).toBe(true);
  expect(sinks.every((entity) => entity.x === board.width)).toBe(true);
  const moves = sources.flatMap((entity) =>
    (['left', 'right'] as const).flatMap((lane, offset) => {
      const item = entity.items[lane];
      if (!item) return [];
      const sink = sinks.find((other) => Object.values(other.items).includes(item))!;
      return [
        {
          from: (entity.y - 1) * 2 + offset,
          to: (sink.y - 1) * 2 + Number(sink.items.right === item),
        },
      ];
    }),
  );
  expect(laneRoutingWidth(moves)).toBe(board.width);
});
