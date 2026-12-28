/** A05 F5 and N9 on the design page: the question, the document, a design without a document, the way to another design. */
import React from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const ask = vi.fn();
vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn() }));
vi.mock('@/components/ui/DialogProvider.jsx', () => ({ usePrompt: () => ask }));

import { wsFetch } from '../../src/lib/wsFetch.js';
import { useDesignStore } from '../../src/components/vision/useDesignStore.js';
import DesignView from '../../src/components/vision/DesignView.jsx';

const block = '```decision\n' + JSON.stringify({ question: 'Which store?', options: [{ id: 'A', title: 'Postgres', bullets: [] }] }) + '\n```';
const talk = [{ role: 'human', type: 'text', content: 'We sell bikes' }, { role: 'assistant', type: 'text', content: block }];
const session = (id, extra = {}) => ({ id, scope: 'product', featureCode: null, status: 'active', messages: [], decisions: [], ...extra });
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
let sessions;
let start;

beforeEach(() => {
  localStorage.clear();
  ask.mockReset();
  globalThis.EventSource = class { addEventListener() {} close() {} };
  Element.prototype.scrollIntoView = () => {};
  useDesignStore.getState().reset();
  sessions = { product: session('p', { messages: talk }) };
  start = () => answer({ session: session('new') });
  wsFetch.mockImplementation(async (url, opts) => {
    if (url.includes('/design/earlier')) return answer({ designs: [] });
    if (url.includes('/design/session')) return answer({ session: sessions[url.split('featureCode=')[1] ?? 'product'] ?? null });
    if (url.includes('/design/start')) return start(JSON.parse(opts.body));
    if (url.includes('/design/message')) {
      const decisions = [{ question: 'Which store?', selectedOption: { id: 'A', title: 'Postgres' }, comment: null, superseded: false }];
      return answer({ session: { ...sessions.product, decisions } });
    }
    return answer({});
  });
});
afterEach(() => { cleanup(); useDesignStore.getState().disconnectSSE(); });

test('the question stands above its cards', async () => {
  render(<DesignView />);
  expect(await screen.findByText('Which store?')).toBeTruthy();
});

test('the document has a decision as soon as it is saved, without waiting for the next answer', async () => {
  render(<DesignView />);
  fireEvent.click(await screen.findByText(/Postgres/));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(useDesignStore.getState().draftDoc).toContain('Which store?'));
});

test('a document a person edited is not replaced by a new decision', async () => {
  render(<DesignView />);
  await screen.findByText(/Postgres/);
  useDesignStore.getState().updateDraftDoc('# Mine');
  await useDesignStore.getState().selectCard('A');
  expect(useDesignStore.getState().decisions).toHaveLength(1);
  expect(useDesignStore.getState().draftDoc).toBe('# Mine');
});

test('a completed design without a document says so, one with a document does not', async () => {
  sessions.product = session('p', { status: 'complete', document: '# A draft', documentFile: null });
  render(<DesignView />);
  expect(await screen.findByText(/No document was written/)).toBeTruthy();
  cleanup();
  sessions.product = session('p', { status: 'complete', document: '# Plan', documentFile: 'docs/design.md' });
  render(<DesignView />);
  await screen.findByText('Design complete.');
  expect(screen.getByText('docs/design.md')).toBeTruthy();
  expect(screen.queryByText(/No document was/)).toBeNull();
});

test('from the product design a person reaches the design of a feature that is already open, and back', async () => {
  sessions['RD-4'] = session('f', { scope: 'feature', featureCode: 'RD-4', messages: [{ role: 'human', type: 'text', content: 'About four' }] });
  start = () => answer({ error: 'Session already active' }, 409);
  ask.mockResolvedValue('RD-4');
  render(<DesignView />);
  fireEvent.click(await screen.findByRole('button', { name: 'Feature design' }));
  expect(await screen.findByText('About four')).toBeTruthy();
  expect(screen.getByText('Design of RD-4')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Product design' }));
  expect(await screen.findByText('We sell bikes')).toBeTruthy();
});

test('a feature that does not exist leaves the open design where it is and says why', async () => {
  start = () => answer({ error: 'RD-99 is not a feature of this project.' }, 404);
  ask.mockResolvedValue('RD-99');
  render(<DesignView />);
  fireEvent.click(await screen.findByRole('button', { name: 'Feature design' }));
  expect(await screen.findByText(/RD-99 is not a feature/)).toBeTruthy();
  expect(screen.getByText('We sell bikes')).toBeTruthy();
});

test('a new design does not start with the document of the one before', async () => {
  useDesignStore.setState({ session: session('p'), draftDoc: '# Old', docManuallyEdited: true });
  await useDesignStore.getState().startSession('feature', 'RD-5');
  expect(useDesignStore.getState().draftDoc).toBe('');
  expect(useDesignStore.getState().docManuallyEdited).toBe(false);
});
