/**
 * The phone's Builds mark for a build that waits on a review opened before its feature had an item. Real review writer,
 * items and waiting approvals; the phone's own shell.
 */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import '../helpers/idle-socket.js';
import { designReviewRecords } from '../helpers/design-review-fixture.js';
import MobileApp from '../../src/mobile/MobileApp.jsx';

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/m');
  vi.stubGlobal('EventSource', class { addEventListener() {} close() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const alpha = { title: 'Alpha export', featureCode: 'AX-1' };

/** The mark on Builds once the phone has read everything, with a build of `code` at its design gate. */
async function buildsMark(records, code = 'AX-1') {
  const answers = {
    '/api/build/state': { state: { featureCode: code, status: 'running', currentStepId: 'design_gate', flowId: 'flow-build' } },
    '/api/vision/gates': { gates: records.pending },
    '/api/vision/items': { items: records.items },
  };
  const read = [];
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const path = Object.keys(answers).find((key) => String(url).includes(key));
    if (path) read.push(path);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => answers[path] ?? {} };
  }));
  render(<MobileApp />);
  await waitFor(() => expect(new Set(read).size).toBe(3));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(screen.getByTestId('mobile-nav-badge-agents').textContent).toBe(String(records.pending.length));
  return screen.queryByTestId('mobile-nav-badge-builds')?.className ?? null;
}

it('marks Builds for a review requested before its feature was filed', async () => {
  const records = await designReviewRecords([alpha]);
  expect(records.pending.map((gate) => gate.itemId)).toEqual([null]);
  expect(await buildsMark(records)).toBe('m-nav-badge m-nav-badge-warn');
});

it('marks nothing for another feature\'s build', async () => {
  const records = await designReviewRecords([alpha, { title: 'AX-1', featureCode: 'BX-1' }]);
  expect(await buildsMark(records, 'BX-1')).toBeNull();
});

it('marks nothing when two items record the code', async () => {
  const records = await designReviewRecords([alpha, { title: 'Second copy', featureCode: 'AX-1' }]);
  expect(await buildsMark(records)).toBeNull();
});
