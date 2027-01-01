/** The phone lists the records of an enrolled project and says where they are changed (COMP-ROOM-ACCEPTANCE F-12a). */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import MobileApp from '../../src/mobile/MobileApp.jsx';
import StartBuildSheet from '../../src/mobile/components/StartBuildSheet.jsx';
import { setSensitiveToken } from '../../src/lib/compose-api.js';

let records, recordsAnswer, enrolled, calls, sockets;
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const row = (code, title, more) => ({ id: `record:hist-desk:${code}`, type: 'feature', enrolled: true, featureCode: code, title, record: { title, priority: 'P1' }, status: 'planned', group: '', ...more });
class ServerWS {
  constructor() { this.readyState = 0; sockets.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  send() {}
  close() { this.readyState = 3; }
}

beforeEach(() => {
  localStorage.clear();
  setSensitiveToken('test-token');
  enrolled = true; calls = []; sockets = []; recordsAnswer = null;
  records = [row('HD-1', 'Print the report'), row('HD-2', 'Send the report')];
  globalThis.WebSocket = ServerWS;
  globalThis.EventSource = class { addEventListener() {} close() {} };
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    const u = String(url);
    calls.push([opts.method ?? 'GET', u]);
    if (u.includes('/api/vision/enrolled-items')) return recordsAnswer ?? answer({ items: records });
    if (u.includes('/api/vision/items')) return answer({ items: [], ...(enrolled && { enrolled: true }) });
    if (u.includes('/api/vision/gates')) return answer({ gates: [] });
    if (u.includes('/api/build/state')) return answer({ state: null });
    if (u.includes('/api/ideabox')) return answer({ ideas: [] });
    return answer({});
  });
});
afterEach(() => { setSensitiveToken(null); vi.restoreAllMocks(); });

const open = async (tab = 'roadmap') => { window.history.replaceState({}, '', '/m/' + tab); render(<MobileApp />); await act(async () => {}); };

it('lists the records, finds one by its code and opens it to read', async () => {
  await open();
  expect(await screen.findByText('Print the report')).toBeTruthy();
  await act(async () => {});
  expect(screen.queryByText('No roadmap items yet.')).toBeNull();
  fireEvent.click(screen.getByText('Send the report'));
  const sheet = screen.getByRole('dialog', { name: 'Send the report' });
  expect(sheet.textContent).toContain('To change it, open Roadmap in Compose on the computer.');
  expect(screen.queryByTestId('mobile-item-sheet-save')).toBeNull();
  expect(screen.queryByTestId('mobile-item-sheet-delete')).toBeNull();
  expect(calls.filter(([method]) => method !== 'GET')).toEqual([]);
});

it('shows a record that came later: after a promotion, and when the list is opened again', async () => {
  await open();
  await screen.findByText('Print the report');
  await act(async () => {});
  records = [...records, row('HD-9', 'Phone idea to item')];
  await act(async () => { for (const s of sockets) s.onmessage?.({ data: JSON.stringify({ type: 'ideaboxUpdated' }) }); });
  expect(await screen.findByText('Phone idea to item')).toBeTruthy();
  records = [...records, row('HD-10', 'Made on the computer')];
  await act(async () => { fireEvent.click(screen.getByTestId('mobile-nav-builds')); });
  await act(async () => { fireEvent.click(screen.getByTestId('mobile-nav-roadmap')); });
  expect(await screen.findByText('Made on the computer')).toBeTruthy();
});

it('says that the shared roadmap could not be read, and never calls the list empty then', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  recordsAnswer = answer({ items: [], why: 'Pending roadmap change' });
  await open();
  expect((await screen.findByTestId('mobile-records-error')).textContent).toContain('Could not load the shared roadmap of this project');
  expect(screen.queryByText('No roadmap items yet.')).toBeNull();
  expect(document.body.textContent).not.toContain('Pending roadmap change');
  cleanup();
  // A listed project without its folder is named, and the records of the others are all there.
  recordsAnswer = answer({ items: records, absent: ['Gone'] });
  await open();
  expect((await screen.findByTestId('mobile-records-absent')).textContent).toBe('Gone is listed, but its roadmap folder does not exist, so nothing of it is shown here.');
  expect(screen.getByText('Print the report')).toBeTruthy();
});

it('asks for no shared roadmap in a project that has none', async () => {
  enrolled = false;
  await open();
  expect(await screen.findByText('No roadmap items yet.')).toBeTruthy();
  expect(calls.some(([, u]) => u.includes('enrolled-items'))).toBe(false);
});

it('offers the codes of the records when a build is started from the phone', async () => {
  const { container } = render(<StartBuildSheet open onClose={() => {}} onSubmit={() => {}} />);
  await vi.waitFor(() => expect([...container.querySelectorAll('option')].map((o) => o.value)).toEqual(expect.arrayContaining(['HD-1', 'HD-2'])));
});
