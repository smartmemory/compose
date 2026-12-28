// COMP-V2-ACCEPTANCE-FIXES-1, third round: the way on in the design room (A05-N12, N13, N14, N15, N16).
import React from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const { prompt } = vi.hoisted(() => ({ prompt: vi.fn() }));
vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn() }));
vi.mock('@/components/ui/DialogProvider.jsx', () => ({ usePrompt: () => prompt }));

import { setWorkspaceId, wsFetch } from '../../src/lib/wsFetch.js';
import { useDesignStore } from '../../src/components/vision/useDesignStore.js';
import DesignView from '../../src/components/vision/DesignView.jsx';
import DesignDocPanel from '../../src/components/cockpit/DesignDocPanel.jsx';

const store = useDesignStore.getState;
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });
const click = async (name) => { fireEvent.click(screen.getByRole('button', { name })); await settle(); };
const block = (question) => '```decision\n' + JSON.stringify({ question, options: [{ id: 'A', title: `${question} yes`, bullets: [] }] }) + '\n```';
const said = (content) => ({ role: 'human', type: 'text', content });
const design = (id, extra = {}) => ({ id, scope: 'product', featureCode: null, status: 'active', messages: [said(`words of ${id}`)], decisions: [], createdAt: '2026-12-24T10:00:00Z', ...extra });
const complete = { status: 'complete', completedAt: '2026-12-25T10:00:00Z', document: '# As saved', documentFile: 'docs/design.md' };

/** The designs the service has, by place, and what it was asked to do. */
let saved; let started; let sent; let openedMeanwhile;
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  setWorkspaceId('/a');
  globalThis.EventSource = class { addEventListener() {} close() {} };
  Element.prototype.scrollIntoView = () => {};
  store().reset();
  prompt.mockReset().mockResolvedValue('RD-4');
  saved = {}; started = []; sent = []; openedMeanwhile = null;
  wsFetch.mockReset().mockImplementation(async (url, opts) => {
    const body = opts?.body && JSON.parse(opts.body);
    if (url.includes('/design/earlier')) return answer({ designs: [] });
    if (url.includes('/design/session')) return answer({ session: saved[url.split('featureCode=')[1] ?? 'product'] ?? null });
    if (url.includes('/design/start')) {
      const place = body.featureCode ?? 'product';
      if (openedMeanwhile) saved[place] = openedMeanwhile;
      if (saved[place]?.status === 'active') return answer({ error: `Session already active for ${place}`, code: 'DESIGN_ACTIVE' }, 409);
      started.push(place);
      saved[place] = design('new one', { scope: body.scope, featureCode: body.featureCode });
      return answer({ session: saved[place] });
    }
    if (url.includes('/design/message')) { sent.push(body); return answer({ session: saved.product }); }
    return answer({});
  });
});
afterEach(() => { cleanup(); store().disconnectSSE(); setWorkspaceId(null); });
const page = async () => { const ui = render(<DesignView />); await settle(); return ui; };

describe('N14: the design that was asked for is finished', () => {
  beforeEach(() => { saved['RD-4'] = design('finished', { scope: 'feature', featureCode: 'RD-4', ...complete }); });

  test('from the start page: the person is asked, and a new one starts', async () => {
    await page();
    await click('Feature Design');
    const choice = within(screen.getByRole('group', { name: 'This design is finished' }));
    expect(choice.getByText(/The design of RD-4 is complete/)).toBeTruthy();
    expect(started).toEqual([]);
    await click('Start a new design');
    expect(started).toEqual(['RD-4']);
    expect(screen.getByText('words of new one')).toBeTruthy();
    expect(screen.getByText(/A new design of RD-4 was started\. The finished one is kept/)).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'This design is finished' })).toBeNull();
  });

  test('the finished one opens on the same question, above an open design too, and cancel leaves all as it is', async () => {
    saved.product = design('of the product');
    await page();
    await click('Feature design');
    await click('Cancel');
    expect(screen.getByText('words of of the product')).toBeTruthy();
    await click('Feature design');
    await click('Open the finished design');
    expect(screen.getByText('words of finished')).toBeTruthy();
    expect(screen.getByText('Design complete.')).toBeTruthy();
    expect(started).toEqual([]);
  });

  test('a saved feature can request its review after reopening without regenerating the document', async () => {
    localStorage.setItem('compose:designSession:/a', JSON.stringify({ scope: 'feature', featureCode: 'RD-4' }));
    await page();
    wsFetch.mockImplementationOnce(async () => answer({ gateId: 'g1', status: 'pending' }));
    await click('Request review');
    const [url, opts] = wsFetch.mock.calls.at(-1);
    expect(url).toBe('/api/design/review');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({
      scope: 'feature', featureCode: 'RD-4', designId: 'finished', designVersion: 1,
    });
    expect(screen.getByText(/saved document is waiting for review/i)).toBeTruthy();
    expect(started).toEqual([]);
    expect(store().session.document).toBe('# As saved');
  });

  test('a finished design with text but no stored path asks the server to verify its file', async () => {
    localStorage.setItem('compose:designSession:/a', JSON.stringify({ scope: 'feature', featureCode: 'RD-4' }));
    delete saved['RD-4'].documentFile;
    await page();
    wsFetch.mockImplementationOnce(async () => answer({ gateId: 'g2', status: 'pending' }));
    await click('Request review');
    expect(screen.getByText(/saved document is waiting for review/i)).toBeTruthy();
    expect(started).toEqual([]);
  });

  test('the page of the finished design starts the next one of the same item', async () => {
    localStorage.setItem('compose:designSession:/a', JSON.stringify({ scope: 'feature', featureCode: 'RD-4' }));
    await page();
    await click('New design of RD-4');
    expect(started).toEqual(['RD-4']);
  });
});

describe('N15: a design is open already', () => {
  test('"Product Design" on the start page opens it', async () => {
    await page();
    saved.product = design('open one'); // started on another page, or left by "New Session"
    await click('Product Design');
    expect(screen.getByText('words of open one')).toBeTruthy();
    expect(started).toEqual([]);
  });

  test('also when it is started between the look and the start', async () => {
    await page();
    openedMeanwhile = design('just opened');
    await click('Product Design');
    expect(screen.getByText('words of just opened')).toBeTruthy();
    expect(screen.getByText(/open already/)).toBeTruthy();
    expect(store().error).toBeNull();
  });
});

test('N12: only the chosen card of two questions is marked, and its question is sent', async () => {
  saved.product = design('p', { messages: [{ role: 'assistant', type: 'text', content: `${block('Which store?')}\n${block('Which format?')}` }] });
  await page();
  fireEvent.click(screen.getByText(/Which format\? yes/)); await settle();
  expect(screen.getByText(/for "Which format\?"/)).toBeTruthy();
  await click('Send');
  expect(sent[0]).toMatchObject({ cardId: 'A', messageIndex: 0, questionIndex: 1 });
});

describe('N13: the document pane of a completed design', () => {
  test('shows the text as it was saved, not the draft, and nothing to edit', async () => {
    saved.product = design('p', { ...complete, decisions: [{ question: 'Which store?', selectedOption: { id: 'A' }, superseded: false }], completedFrom: { design: 2, work: {} } });
    await store().hydrate('product');
    render(<DesignDocPanel />);
    expect(screen.getByText('As saved')).toBeTruthy();
    expect(screen.getByText('complete')).toBeTruthy();
    expect(screen.getByTestId('design-completed').textContent).toMatch(/^Design of the product, complete since 2026-12-25, design version 2/);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  test('text typed while it was completed is one click away', async () => {
    saved.product = design('p', complete);
    localStorage.setItem('compose:designDraft:p', '# Typed since');
    await store().hydrate('product');
    render(<DesignDocPanel />);
    expect(screen.getByText('As saved')).toBeTruthy();
    await click('Show my text');
    expect(screen.getByText('Typed since')).toBeTruthy();
    await click('Show the document');
    expect(screen.getByText('As saved')).toBeTruthy();
  });
});

describe('N16: words that are not sent', () => {
  const box = () => screen.getByPlaceholderText('Type a response...');

  test('wait in their project and are not shown in another one', async () => {
    saved.product = design('p');
    const a = await page();
    fireEvent.change(box(), { target: { value: 'half a thought' } });
    setWorkspaceId('/b'); // the name changes first, then the page is replaced
    fireEvent.change(box(), { target: { value: 'half a thought more' } });
    a.unmount();
    const b = await page();
    expect(box().value).toBe('');
    b.unmount();
    setWorkspaceId('/a');
    await page();
    expect(box().value).toBe('half a thought more');
  });

  test('a card of the design before is not chosen in the new one', async () => {
    saved.product = design('p', { messages: [{ role: 'assistant', type: 'text', content: block('Which store?') }] });
    const before = await page();
    fireEvent.click(screen.getByText(/Which store\? yes/)); await settle();
    before.unmount();
    const same = await page();
    expect(screen.getByPlaceholderText('Add a comment (optional)...')).toBeTruthy();
    same.unmount();
    saved.product = { ...saved.product, id: 'q' };
    await page();
    expect(box()).toBeTruthy();
  });
});
