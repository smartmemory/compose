/** A failure on Decisions and on open loops is a sentence, without a number, a path or a code (COMP-V2-ACCEPTANCE-FIXES-1, report-r open points 10 and 11). */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const { notify } = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock('../../src/components/cockpit/NotificationBar.jsx', async (real) => ({ ...(await real()), notify }));

import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';
import DecisionsPane from '../../src/components/cockpit/DecisionsPane.jsx';
import OpenLoopsPanel from '../../src/components/vision/OpenLoopsPanel.jsx';
import * as loops from '../../src/components/vision/openLoopsPanelLogic.js';

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); notify.mockReset(); });

const RAW = "ENOENT: no such file or directory, open '/Users/someone/ops/coordination/owner-queue.jsonl'";
const page = { rows: [], counts: { projects: {}, decider: {} }, projects: [], blame: { state: 'off' }, total: 0, nextCursor: null };

it.each([RAW, 'was not found'])('Decisions says in words that the owner queue is missing, never the raw file error (%#)', async (reason) => {
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ ...page, sourceErrors: { ownerQueue: reason } }), { status: 200 }));
  render(<DecisionsPane projectRoot="/p" />);
  const said = (await screen.findByTestId('decisions-source-error')).textContent;
  expect(said).toBe("The owner's queue was not found, so the answers given there are missing from this list.");
});

it('Decisions says in words that nothing could be loaded', async () => {
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: RAW }), { status: 500 }));
  render(<DecisionsPane projectRoot="/p" />);
  expect((await screen.findByTestId('decisions-error')).textContent).toBe('The decisions are not shown. Compose could not read them. Try again');
});

it.each([
  [500, { error: RAW, code: 'VisionStateNotSaved' }, /could not save it on this computer/],
  [500, { error: RAW }, /could not do it\. Try again/],
  [400, { error: 'loop already resolved: loop-17' }, /closed already/],
  [404, { error: 'loop not found: loop-17' }, /not in this project any more/],
  [502, null, /could not do it/],
])('a refusal %i of an open loop is a sentence', async (status, body, words) => {
  const err = await loops.loopRefusal(new Response(body ? JSON.stringify(body) : '<html>', { status }));
  expect(err.message).toMatch(words);
  expect(err.message).not.toMatch(/\d|\/|ENOENT|loop-/);
});

it('the notice says that the loop is still open, and why', async () => {
  const items = [{ id: 'i', lifecycle: { featureCode: 'PAY-1', lifecycle_ext: { open_loops: [{ id: 'l1', kind: 'question', summary: 'Which rate?', created_at: new Date().toISOString() }] } } }];
  render(<DialogProvider><OpenLoopsPanel featureCode="PAY-1" items={items} onResolveLoop={async () => { throw new TypeError('Failed to fetch'); }} /></DialogProvider>);
  fireEvent.click(screen.getByTestId('resolve-btn-l1'));
  fireEvent.change(await screen.findByPlaceholderText('Reason or evidence'), { target: { value: 'settled' } });
  fireEvent.click(screen.getByTestId('dialog-confirm'));
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('The open loop is not closed. Compose does not answer. Try again when it runs.', 'error'));
});
