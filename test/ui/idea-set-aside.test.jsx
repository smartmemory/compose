import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { useIdeaboxStore } = await import('../../src/components/vision/useIdeaboxStore.js');
const { default: IdeaPause } = await import('../../src/components/vision/IdeaPause.jsx');
const { default: IdeaHistory } = await import('../../src/components/shared/IdeaHistory.jsx');

const idea = { id: 'IDEA-1', title: 'One', status: 'NEW', revision: 'a'.repeat(64) };
afterEach(cleanup);

test('setting aside needs a reason and keeps the version that was on screen', async () => {
  const setIdeaAside = vi.fn(async () => ({ id: 'IDEA-1' }));
  useIdeaboxStore.setState({ setIdeaAside });
  const { rerender } = render(<IdeaPause idea={idea} />);
  fireEvent.click(screen.getByText('Set aside'));
  expect(screen.getByText('Save as set aside').disabled).toBe(true);
  rerender(<IdeaPause idea={{ ...idea, revision: 'b'.repeat(64) }} />);
  fireEvent.change(screen.getByLabelText('Why set it aside'), { target: { value: ' Later ' } });
  fireEvent.click(screen.getByText('Save as set aside'));
  await waitFor(() => expect(setIdeaAside).toHaveBeenCalledWith(idea, 'Later'));
});

test('a set-aside idea offers the way back and a refusal stays on screen', async () => {
  useIdeaboxStore.setState({ reopenIdea: vi.fn(async () => { throw Error('The idea changed.'); }) });
  render(<IdeaPause idea={{ ...idea, status: 'DEFERRED', setAside: { reason: 'Later', date: '2026-12-24' } }} />);
  expect(screen.queryByText('Set aside')).toBeNull();
  fireEvent.click(screen.getByText('Reopen idea'));
  expect((await screen.findByRole('alert')).textContent).toBe('The idea changed.');
});

test('the history names the reason and says when nobody recorded one', () => {
  const past = [{ at: null, reason: null, endedAt: '2026-12-24T10:00:00.000Z', outcome: 'reopened' }];
  const { container } = render(<IdeaHistory idea={{ ...idea, setAside: { reason: 'Later', date: '2026-12-24' }, setAsideHistory: past }} />);
  expect(container.textContent).toContain('Set aside · 2026-12-24 · Later');
  expect(container.textContent).toContain('Set aside before (1)');
  expect(container.textContent).toContain('Set aside · date unknown · reason unknown');
});
