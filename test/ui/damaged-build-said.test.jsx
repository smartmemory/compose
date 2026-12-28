/** COMP-V2-ACCEPTANCE-FIXES-1, A02-X1: a damaged line in the build history is said on every page that reads it, beside the good builds. */
import React from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';

import BuildsTab from '../../src/mobile/tabs/BuildsTab.jsx';

const WORDS = /One stored build is damaged and could not be read/;
let answer;
const good = { featureCode: 'RD-4', flowId: 'f1', status: 'complete', startedAt: '2026-12-24T04:00:00Z', completedAt: '2026-12-24T04:05:00Z' };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  globalThis.EventSource = class { addEventListener() {} close() {} };
  global.fetch = vi.fn(async (url) => new Response(JSON.stringify(/\/api\/builds(\?|$)/.test(String(url)) ? answer : {}), { status: 200 }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const openApp = async (view) => {
  sessionStorage.setItem('compose:activeView', view);
  const { default: App } = await import('../../src/App.jsx');
  render(<App />);
  // Project home shows its sections once the project has a feature
  const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
  await act(async () => useVisionStore.setState({ items: [{ id: 'i1', type: 'feature', title: 'Report part 4', featureCode: 'RD-4', status: 'planned' }] }));
};

test('Past builds says it and shows the good one', async () => {
  answer = { builds: [good], damaged: 1 };
  await openApp('build-history');
  expect((await screen.findByText(WORDS, {}, { timeout: 15000 })).getAttribute('role')).toBe('alert');
  expect(screen.getAllByText('RD-4').length).toBeGreaterThan(0);
}, 30000);

test.each([['with a good one', [good]], ['with none left', []]])('Recent builds on Project home says it, %s', async (_, builds) => {
  answer = { builds, damaged: 1 };
  await openApp('dashboard');
  const section = await screen.findByTestId('home-recent-builds', {}, { timeout: 15000 });
  await waitFor(() => expect(within(section).getByRole('alert').textContent).toMatch(WORDS));
  expect(within(section).queryAllByTestId('home-build-history-row').length).toBe(builds.length);
}, 30000);

test('the phone says it, and says nothing when nothing is damaged', async () => {
  answer = { builds: [], damaged: 1 };
  render(<BuildsTab active={null} />);
  expect((await screen.findByText(WORDS)).getAttribute('role')).toBe('alert');
  cleanup();
  answer = { builds: [good] };
  render(<BuildsTab active={null} />);
  await screen.findByTestId('mobile-build-history-0');
  expect(screen.queryByText(WORDS)).toBeNull();
});
