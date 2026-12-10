// @vitest-environment happy-dom

import { cleanup, render, screen, within } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import example from '../docs/blueprints/underground-filled-assembler.json';
import { decodeDocument } from '../src/bp/decode.ts';
import { RecipeList } from '../src/components/recipe-list.tsx';
import { noChoice } from '../src/data/index.ts';
import { k2 } from '../src/dataset/catalogue/k2.ts';
import { spaceAge } from '../src/dataset/catalogue/space-age.ts';
import { DatasetProvider } from '../src/dataset/context.tsx';
import { createDataset } from '../src/dataset/index.ts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  { id: 'k2', load: k2, firstItem: 'fast-transport-belt', firstCount: 100, secondCount: 20 },
  { id: 'space-age', load: spaceAge, firstItem: 'iron-gear-wheel', firstCount: 80, secondCount: 4 },
])(
  'copies the selected building with enough ingredients for the maximum whole crafts in $id',
  async ({ id, load, firstItem, firstCount, secondCount }) => {
    const ds = createDataset(id, await load());
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    render(
      <DatasetProvider value={ds}>
        <RecipeList
          search={['makes:item:fast-underground-belt', vi.fn()]}
          chosen={noChoice(ds)}
          progress={0}
        />
      </DatasetProvider>,
    );

    const assembler = screen.getByRole('button', { name: /\(assembling-machine-2\)/ });
    await user.click(assembler);
    const card = within(assembler.closest<HTMLElement>('.recipe-card')!);
    await user.click(card.getByRole('button', { name: 'Copy crafting blueprint' }));

    expect(writeText).toHaveBeenCalledOnce();
    const expected = structuredClone(example);
    const [entity] = expected.blueprint.entities;
    entity!.position = { x: 0.5, y: 0.5 };
    const [first, second] = entity!.items;
    first!.id.name = firstItem;
    first!.items.in_inventory[0]!.count = firstCount;
    second!.items.in_inventory[0]!.count = secondCount;
    expect(decodeDocument(writeText.mock.calls[0]![0])).toEqual(expected);
  },
);
