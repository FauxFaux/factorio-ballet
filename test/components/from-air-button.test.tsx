// @vitest-environment happy-dom

import { screen } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { useState } from 'preact/hooks';
import { describe, expect, it } from 'vitest';
import { PageToggleButton } from '../../src/components/page-toggle-button.tsx';
import type { UrlState } from '../../src/boot/url-handler.tsx';
import { render } from '../render-with-dataset.tsx';

const initialState: UrlState = { v: 1, cs: '', gp: 0, cl: [], ci: 0, mo: {} };

function FromAirButtonExample() {
  const uss = useState(initialState);
  return (
    <>
      <PageToggleButton uss={uss} page="fa" />
      <output>{uss[0].fa ? 'from air' : 'normal'}</output>
    </>
  );
}

describe('FromAirButton', () => {
  it('toggles from-air mode', async () => {
    const user = userEvent.setup();
    render(<FromAirButtonExample />);

    await user.click(screen.getByTitle('Plan from air'));

    expect(screen.getByRole('status').textContent).toBe('from air');

    await user.click(screen.getByTitle('Plan from air'));

    expect(screen.getByRole('status').textContent).toBe('normal');
  });
});
