/**
 * The Graph's waiting colour goes on the node that records the code, not on one that merely reads like it. Real review
 * writer and items, the real map.
 */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { fakeCanvas } from './fake-canvas.js';
import { designReviewRecords } from '../helpers/design-review-fixture.js';
import GraphView from '../../src/components/vision/GraphView.jsx';
import { computeBuildStateMap } from '../../src/components/vision/graphOpsOverlays.js';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';

beforeEach(() => {
  fakeCanvas();
  sessionStorage.clear();
  globalThis.fetch = vi.fn(async () => new Response('{}'));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function painted(items, gates, code = 'AX-1') {
  const states = computeBuildStateMap({ featureCode: code, status: 'running', currentStepId: 'design_gate', flowId: 'flow-build' }, items, [], gates);
  expect(states[code]).toBe('gate_pending');
  const { container } = render(
    <DialogProvider><GraphView items={items} connections={[]} gates={gates} buildStateMap={states} onSelect={() => {}} readOnly /></DialogProvider>);
  const graph = () => [...container.querySelectorAll('div')].find((el) => el._cyreg?.cy)?._cyreg.cy;
  await waitFor(() => expect(graph()?.nodes('[status]').length).toBe(items.length));
  await act(async () => {});
  return graph().nodes('.build-gate-pending').map((node) => node.data('title'));
}

// B is titled like A's code (a copied or renamed item) and records another.
const filed = [{ title: 'AX-1', featureCode: 'BX-1' }, { title: 'Alpha export', featureCode: 'AX-1' }];

it('paints only the node that records the code, with the slugs the tracker writes', async () => {
  const { items, gates } = await designReviewRecords(filed);
  expect(await painted(items, gates)).toEqual(['Alpha export']);
});

it('does not paint an item whose title merely slugs to the running code', async () => {
  // A code written in lower case is what a title slugs to. No writer of tracker items or design reviews refuses one.
  const { items, gates } = await designReviewRecords([], {
    before: [{ title: 'Export crash', featureCode: 'BX-1' }, { title: 'Crash on export', featureCode: 'export-crash' }],
    rounds: [{ code: 'export-crash', id: 'e-1' }] });
  expect(items.find((item) => item.title === 'Export crash').slug).toBe('export-crash');
  expect(await painted(items, gates, 'export-crash')).toEqual(['Crash on export']);
});

it('paints only that node also when a stored item carries the code as its slug', async () => {
  const { items, gates } = await designReviewRecords(filed);
  // No writer on this version stores an upper case slug. The tracker keeps one it reads from its file.
  const stored = items.map((item) => (item.title === 'AX-1' ? { ...item, slug: 'AX-1' } : item));
  expect(await painted(stored, gates)).toEqual(['Alpha export']);
});
