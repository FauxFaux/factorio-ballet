// @vitest-environment happy-dom

import { screen } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { useState } from 'preact/hooks';
import { describe, expect, it } from 'vitest';
import type { UrlState } from '../../src/boot/url-handler.tsx';
import { PageToggleButton } from '../../src/components/page-toggle-button.tsx';
import { render } from '../render-with-dataset.tsx';

const planner: UrlState = { v: 1, cs: 'iron', gp: 20, cl: [], ci: 0, mo: {} };

function Example() {
  const uss = useState<UrlState>({ ...planner, fa: 'infinite-mining' });
  return (
    <>
      <PageToggleButton uss={uss} page="fa" />
      <PageToggleButton uss={uss} page="rb" />
      <PageToggleButton uss={uss} page="kd" />
      <PageToggleButton uss={uss} page="rd" />
      <PageToggleButton uss={uss} page="lr" />
      <output>{JSON.stringify(uss[0])}</output>
    </>
  );
}

describe('PageToggleButton', () => {
  it('switches between standalone pages and returns to the retained planner', async () => {
    const user = userEvent.setup();
    render(<Example />);
    const state = () => JSON.parse(screen.getByRole('status').textContent!);
    const pressed = () => screen.queryAllByRole('button', { pressed: true });
    expect(pressed()).toEqual([screen.getByRole('button', { name: 'Plan from air' })]);
    await user.click(pressed()[0]);
    expect(state()).toEqual(planner);

    for (const [name, mode] of [
      ['Plan from air', { fa: true }],
      ['Show rail blueprint', { rb: [3, 2] }],
      ['Design kernel', { kd: {} }],
      ['Debug routing', { rd: {} }],
      ['Debug belt lane routing', { lr: {} }],
    ] as const) {
      const button = screen.getByRole('button', { name });
      await user.click(button);
      expect(state()).toEqual({ ...planner, ...mode });
      expect(pressed()).toEqual([button]);
    }

    await user.click(pressed()[0]);
    expect(state()).toEqual(planner);
    expect(pressed()).toEqual([]);
  });
});
