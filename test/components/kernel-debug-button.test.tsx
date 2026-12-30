// @vitest-environment happy-dom

import { screen } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { useState } from 'preact/hooks';
import { describe, expect, it } from 'vitest';
import { PageToggleButton } from '../../src/components/page-toggle-button.tsx';
import type { UrlState } from '../../src/boot/url-handler.tsx';
import { render } from '../render-with-dataset.tsx';

const initialState: UrlState = { v: 1, cs: '', gp: 0, cl: [], ci: 0, mo: {} };

function KernelDesignButtonExample() {
  const uss = useState(initialState);
  return (
    <>
      <PageToggleButton uss={uss} page="kd" />
      <output>{uss[0].kd ? 'kernel design' : 'normal'}</output>
    </>
  );
}

describe('KernelDebugButton', () => {
  it('toggles the kernel-design URL state', async () => {
    const user = userEvent.setup();
    render(<KernelDesignButtonExample />);

    await user.click(screen.getByTitle('Design kernel'));
    expect(screen.getByRole('status').textContent).toBe('kernel design');

    await user.click(screen.getByTitle('Design kernel'));
    expect(screen.getByRole('status').textContent).toBe('normal');
  });
});
