import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { render, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import ExpandVisual from '../../src/components/ExpandVisual.jsx';

afterEach(cleanup);
it('keeps the visualization, scroll and focus when leaving the in-window fallback', async () => {
  render(
    <section data-visual="panel">
      <ExpandVisual name="Work timeline" />
      <div data-testid="viewport">
        <canvas />
      </div>
    </section>,
  );
  const button = screen.getByRole('button', { name: 'Full screen · Work timeline' });
  const viewport = screen.getByTestId('viewport');
  const canvas = viewport.firstChild;
  viewport.scrollLeft = 70;
  fireEvent.click(button);
  await screen.findByRole('button', { name: 'Exit full screen' });
  expect(button.closest('section').dataset.expandedVisual).toBe('window');
  viewport.scrollLeft = 2;
  fireEvent.keyDown(button, { key: 'Escape' });
  await waitFor(() => expect(viewport.scrollLeft).toBe(70));
  expect(document.activeElement).toBe(button);
  expect(viewport.firstChild).toBe(canvas);
  expect(button.closest('section').hasAttribute('data-expanded-visual')).toBe(false);
});

it('does not take focus back from a step selected while full screen is closing', async () => {
  render(
    <section data-visual="panel">
      <ExpandVisual name="Steps" />
      <button>Open next step</button>
    </section>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Full screen · Steps' }));
  const exit = await screen.findByRole('button', { name: 'Exit full screen' });
  const step = screen.getByRole('button', { name: 'Open next step' });
  fireEvent.keyDown(exit, { key: 'Escape' });
  step.focus();
  await new Promise(resolve => requestAnimationFrame(resolve));
  expect(document.activeElement).toBe(step);
});
