// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { BusUnit } from '../../../src/components/bus-unit/bus-unit.tsx';
import type { busPlanJson } from '../../../src/components/bus-unit/as-json.ts';
import { noChoice } from '../../../src/data/index.ts';
import { spaceAge } from '../../../src/dataset/catalogue/space-age.ts';
import { DatasetProvider } from '../../../src/dataset/context.tsx';
import { createDataset } from '../../../src/dataset/index.ts';
import { solveCell } from '../../../src/solve/index.ts';

afterEach(cleanup);

it('draws and exports a centered fluid port using the automatically selected machine', async () => {
  const ds = createDataset('space-age', await spaceAge());
  const chosen = noChoice(ds);
  const entries = [{ recipe: 'electric-engine-unit', count: 2 }];
  const progress = 0;
  const solution = solveCell(ds, ds.data, { entries }, progress, chosen);
  const user = userEvent.setup();
  render(
    <DatasetProvider value={ds}>
      <BusUnit entries={entries} solution={solution} belt={chosen.belt} progress={progress} />
    </DatasetProvider>,
  );
  const card = within(screen.getAllByRole('article')[0]);
  await user.click(card.getByRole('button', { name: /^6×/ }));
  const diagram = within(card.getByRole('img'));
  const titles = diagram.getAllByText(
    /Lubricant · 6.75\/s · fluid input · (north|south) port · tile 2/,
  );
  expect(titles).toHaveLength(2);
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  await user.click(card.getByRole('button', { name: 'Copy as JSON' }));
  const json: ReturnType<typeof busPlanJson> = JSON.parse(write.mock.calls[0][0]);
  const [first, second] = json.plan.steps;
  expect(first.fluidTaps).toMatchObject([
    { material: 'fluid:lubricant', flow: 'input', offset: 1, rate: 6.75 },
  ]);
  expect(second.fluidTaps).toEqual(first.fluidTaps);
  expect(second.direction).toEqual(first.direction);
  expect(first.north.concat(first.south).every((lane) => lane.material.startsWith('item:'))).toBe(
    true,
  );
  write.mockRestore();
});
