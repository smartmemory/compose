/** COMP-V2-ACCEPTANCE-FIXES-1, A14-F6: with the Wiki off, what lies on this computer still opens, or the message names the button. */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import ContextFilesTab from '../../src/components/vision/ContextFilesTab.jsx';
import DecisionsPane from '../../src/components/cockpit/DecisionsPane.jsx';
import { wikiUnavailableMessage } from '../../src/components/cockpit/WikiView.jsx';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import { resetFleetProjects } from '../../src/lib/fleetProjects.js';

const DOC = 'docs/features/F-1/plan.md';
const base = { units: [], refs: [], echoes: [], maybe: [], tags: [], projects: [], status: 'standing', statusBy: null, by: 'owner', via: null, at: '2026-11-01T11:40:00.000Z', day: '2026-11-01', text: 't' };
const ROWS = [
  { ...base, id: 'L7', line: 7, decider: 'owner', summary: 'a ledger decision', source: 'ledger', commit: 'abcdef1234567890' },
  { ...base, id: 'Q:Q-1', line: null, decider: 'queue', summary: 'a queue answer', source: 'owner-queue', queueId: 'Q-1', commit: null },
];
const answers = (url) => {
  if (url.startsWith('/api/files')) return { feature: 'F-1', prefix: 'docs/features/F-1/', files: [{ path: DOC, name: 'plan.md', revision: 'r1', size: 5 }] };
  if (url.startsWith('/api/file?')) return { feature: 'F-1', path: DOC, revision: 'r1', content: 'the plan itself' };
  if (url.startsWith('/api/projects')) return { configured: false, projects: [], laneIndex: {} };
  if (url.startsWith('/api/decisions/ledger-line')) return { line: 7, text: 'the whole ledger line' };
  if (url.startsWith('/api/decisions/queue-entry')) return { asked: 'Ship it?', answered: 'yes, ship' };
  return { rows: ROWS, counts: { projects: {}, decider: {} }, total: 2, nextCursor: null, ledgerDoc: 'coordination/ledger.md', queueDoc: 'coordination/owner-queue.jsonl', blame: {}, sourceErrors: {} };
};
const nav = (wiki) => ({ canNavigate: (kind) => kind !== 'file' || wiki });
const show = (wiki, el) => render(<NavigationContext.Provider value={nav(wiki)}>{el}</NavigationContext.Provider>);

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url) => ({ ok: true, status: 200, json: async () => answers(String(url)) })));
  HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open'); };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetFleetProjects(); });

describe('A14-F6: Wiki off', () => {
  it('a click on a document name reads it here; with the Wiki on it goes there as before', async () => {
    const onOpenFile = vi.fn();
    show(false, <ContextFilesTab featureCode="F-1" onOpenFile={onOpenFile} />);
    fireEvent.click(await screen.findByRole('button', { name: 'plan.md' }));
    expect(await screen.findByText('the plan itself')).toBeTruthy();
    expect(onOpenFile).not.toHaveBeenCalled();
    cleanup();
    show(true, <ContextFilesTab featureCode="F-1" onOpenFile={onOpenFile} />);
    fireEvent.click(await screen.findByRole('button', { name: 'plan.md' }));
    expect(onOpenFile).toHaveBeenCalledWith(DOC);
  });

  it('a decision\'s source, ledger line or answer, is read here', async () => {
    const onOpenFile = vi.fn();
    show(false, <DecisionsPane projectRoot="/r" onOpenFile={onOpenFile} />);
    const [ledger, queue] = await screen.findAllByTestId('decision-source');
    fireEvent.click(ledger);
    expect(await screen.findByText('the whole ledger line')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('decision-source-reader')).toBeNull());
    fireEvent.click(queue);
    expect((await screen.findByText(/Ship it\?/)).textContent).toMatch(/yes, ship/);
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it('the message names the button for an item\'s document and says no more than it knows for another', () => {
    expect(wikiUnavailableMessage(DOC)).toMatch(/Read here/);
    expect(wikiUnavailableMessage('coordination/ledger.md')).toBe('The Wiki is not available here, so coordination/ledger.md cannot be opened.');
  });
});
