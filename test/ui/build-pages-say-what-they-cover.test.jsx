/** A05 N9 and N10: what the build pages cover, what became of a draft, and the design page on a phone. */
import React from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import PipelineView from '../../src/components/vision/PipelineView.jsx';
import PastBuildsView from '../../src/components/vision/PastBuildsView.jsx';

const width = window.innerWidth;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.innerWidth = width; window.history.replaceState(null, '', '/'); });

test('both build pages say that they show the builds of Compose only', () => {
  render(<PipelineView />);
  expect(screen.getByText(/Only builds started with Compose are shown here/)).toBeTruthy();
  cleanup();
  render(<PastBuildsView builds={[]} />);
  expect(screen.getByText(/Only builds started with Compose are shown here/)).toBeTruthy();
});

test.each([['Approve', /approved and saved. No run was started/], ['Reject', /discarded. No run was started/]])('after %s the page still says what became of the draft', async (button, words) => {
  const draft = { draftId: 'd1', steps: [], metadata: { label: 'Release check' } };
  const { rerender } = render(<PipelineView pipelineDraft={draft} />);
  fireEvent.click(screen.getByRole('button', { name: button }));
  await waitFor(() => expect(global.fetch.mock.calls.some(([url]) => String(url).includes('/draft/'))).toBe(true));
  rerender(<PipelineView pipelineDraft={null} />);
  const line = await screen.findByText(words);
  expect(line.textContent).toContain('Release check');
  rerender(<PipelineView pipelineDraft={{ ...draft, draftId: 'd2' }} />);
  expect(screen.queryByText(words)).toBeNull();
});

test.each([[390, 'false'], [1280, 'true']])('at %i wide the design page opens with the document panel open: %s', async (wide, open) => {
  window.innerWidth = wide;
  window.history.replaceState(null, '', '/?view=design');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  globalThis.EventSource = class { addEventListener() {} close() {} };
  const { default: App } = await import('../../src/App.jsx');
  render(<App />);
  await screen.findByText('Start a Design Conversation');
  const toggle = screen.getByLabelText('Toggle context panel');
  await waitFor(() => expect(toggle.getAttribute('aria-expanded')).toBe(open));
  if (open === 'false') fireEvent.click(toggle);
  await waitFor(() => expect(screen.getByText('Design Document')).toBeTruthy());
}, 30000);

test('the page names a waiting draft it cannot show, and forgets it once it is gone', async () => {
  const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
  const { act } = await import('@testing-library/react');
  const read = async (answer) => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 }));
    await act(() => useVisionStore.getState().refreshPipelineDraft());
  };
  render(<PipelineView />);
  await read({ draft: null, unreadable: 'damaged' });
  expect(screen.getByRole('alert').textContent).toMatch(/file is damaged and cannot be shown.*The damaged file is kept/);
  await read({ draft: null });
  expect(screen.queryByRole('alert')).toBeNull();
});
