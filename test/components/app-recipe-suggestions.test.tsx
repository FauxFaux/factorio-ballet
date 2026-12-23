// @vitest-environment happy-dom

import { cleanup } from '@testing-library/preact';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../../src/app.tsx';
import type { UrlState } from '../../src/boot/url-handler.tsx';
import { suggestedRecipePaths } from '../../src/components/recipe-suggestions/suggestions.ts';
import { render } from '../render-with-dataset.tsx';

vi.mock('../../src/components/recipe-suggestions/suggestions.ts', () => ({
  suggestedRecipePaths: vi.fn(() => []),
}));

afterEach(cleanup);

it('reuses recipe paths across canvas and count edits and refreshes them on recipe changes', () => {
  const cell = {
    entries: [{ recipe: 'copper-cable' }],
    design: { entities: [] },
  };
  const state: UrlState = { v: 1, cs: '', gp: 0, mo: {}, ci: 0, cl: [cell] };
  const setState = vi.fn();
  const { rerender } = render(<App uss={[state, setState]} />);
  expect(suggestedRecipePaths).toHaveBeenCalledTimes(1);

  const editedCell = {
    ...cell,
    design: {
      entities: [{ kind: 'belt' as const, position: { x: 1, y: 0 }, direction: 'east' as const }],
    },
  };
  rerender(<App uss={[{ ...state, cl: [editedCell] }, setState]} />);
  expect(suggestedRecipePaths).toHaveBeenCalledTimes(1);

  const updatedCell = { ...editedCell, entries: [{ recipe: 'copper-cable', count: 2 }] };
  rerender(<App uss={[{ ...state, cl: [updatedCell] }, setState]} />);
  expect(suggestedRecipePaths).toHaveBeenCalledTimes(1);

  const replacedRecipe = { ...updatedCell, entries: [{ recipe: 'iron-gear-wheel', count: 2 }] };
  rerender(<App uss={[{ ...state, cl: [replacedRecipe] }, setState]} />);
  expect(suggestedRecipePaths).toHaveBeenCalledTimes(2);

  const changedMachine = {
    ...replacedRecipe,
    entries: [{ ...replacedRecipe.entries[0], machine: 'assembling-machine-1' }],
  };
  rerender(<App uss={[{ ...state, cl: [changedMachine] }, setState]} />);
  expect(suggestedRecipePaths).toHaveBeenCalledTimes(3);
});
