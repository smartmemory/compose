// COMP-V2-ACCEPTANCE-FIXES-1 (E2, E3, E6): a late answer never lands in another project or design, and unsent text stays with its own.
import React from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const { prompt } = vi.hoisted(() => ({ prompt: vi.fn() }));
vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn() }));
vi.mock('@/components/ui/DialogProvider.jsx', () => ({ usePrompt: () => prompt }));

import { setWorkspaceId, wsFetch } from '../../src/lib/wsFetch.js';
import { useDesignStore } from '../../src/components/vision/useDesignStore.js';
import DesignView from '../../src/components/vision/DesignView.jsx';

const store = useDesignStore.getState;
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const later = () => { let give; const promise = new Promise((resolve) => { give = resolve; }); return { promise, give }; };
const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
const old = (words) => ({ id: words, scope: 'product', featureCode: null, status: 'complete', createdAt: '2026-12-20T10:00:00Z', document: words, messages: [], decisions: [] });
const CARD = '```decision\n' + JSON.stringify({ question: 'Which store?', options: [{ id: 'A', title: 'Postgres', bullets: ['One server'] }], recommendation: { id: 'A', rationale: 'known' } }) + '\n```';
const session = (id, extra = {}) => ({ id, scope: 'product', featureCode: null, status: 'active', messages: [{ role: 'assistant', type: 'text', content: CARD }], decisions: [], ...extra });
const featureB = session('feature-b', { scope: 'feature', featureCode: 'B' });

/** `replies` holds for each address part an answer, a promise of one, or a list that is used up one by one. */
let replies;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setWorkspaceId('/a');
  globalThis.EventSource = class { addEventListener() {} close() {} };
  Element.prototype.scrollIntoView = () => {};
  store().reset();
  useDesignStore.setState({ earlierDesigns: [] });
  replies = { 'featureCode=B': answer({ session: featureB }), session: answer({ session: session('a') }), earlier: answer({ designs: [] }) };
  wsFetch.mockReset().mockImplementation(async (url) => {
    const reply = replies[Object.keys(replies).find((part) => url.includes(part))];
    return Array.isArray(reply) ? reply.shift() : reply;
  });
});
afterEach(() => { cleanup(); store().disconnectSSE(); });

describe('E2: earlier designs belong to the project that is open', () => {
  test('the late answer of the project before is dropped', async () => {
    const first = later();
    replies.earlier = [first.promise, answer({ designs: [old('of B')] })];
    const a = store().loadEarlierDesigns();
    setWorkspaceId('/b');
    await store().loadEarlierDesigns();
    first.give(answer({ designs: [old('secret of A')] }));
    await a;
    expect(store().earlierDesigns.map((d) => d.document)).toEqual(['of B']);
  });

  test('the list of the project before is gone while the new one is read, also when that fails', async () => {
    useDesignStore.setState({ earlierDesigns: [old('secret of A')] });
    setWorkspaceId('/b');
    replies.earlier = later().promise;
    render(<DesignView />);
    await settle();
    expect(screen.queryByTestId('earlier-designs')).toBeNull();
  });

  test('coming back to a project opens the design one left there (A05-N17)', async () => {
    const open = async () => { useDesignStore.setState({ scope: null, featureCode: null }); await store().hydrate(); };
    await store().openDesign('feature', 'B');
    setWorkspaceId('/b');
    await open();
    expect(store().scope).toBe('product');
    await store().openDesign('product');
    store().reset(); // "New Session" in this project forgets only the design of this one
    setWorkspaceId('/a');
    await open();
    expect([store().scope, store().featureCode, store().session.id]).toEqual(['feature', 'B', 'feature-b']);
  });

  test('a design that opens late starts nothing in the project opened meanwhile', async () => {
    const first = later();
    replies['featureCode=B'] = first.promise;
    const opening = store().openDesign('feature', 'B');
    setWorkspaceId('/b');
    first.give(answer({ session: null }));
    await opening;
    expect(wsFetch.mock.calls.filter(([url]) => url.includes('/design/start'))).toEqual([]);
    expect(localStorage.getItem('compose:designSession:/b')).toBeNull();
  });

  test.each([
    ['a completion', 'complete', () => store().completeDesign(), answer({ session: session('a', { status: 'complete' }) })],
    ['a refused message', 'message', () => store().sendMessage('hello'), answer({ error: 'No.' }, 500)],
    ['a refused choice', 'message', () => store().selectCard('A'), answer({ error: 'No.' }, 500)],
  ])('%s that is answered late leaves the design opened meanwhile alone', async (_, part, act_, reply) => {
    await store().hydrate('product');
    const first = later();
    replies[part] = first.promise;
    const acting = act_();
    await store().hydrate('feature', 'B');
    first.give(reply);
    await acting;
    expect([store().session.id, store().status, store().error]).toEqual(['feature-b', 'active', null]);
  });
});

describe('E3: unsent text stays with its design', () => {
  const box = () => screen.getByPlaceholderText('Type a response...');
  const comment = () => screen.getByPlaceholderText('Add a comment (optional)...');
  const goToB = async () => { prompt.mockResolvedValue('B'); fireEvent.click(screen.getByText('Feature design')); await settle(); };
  const chooseA = async () => { fireEvent.click(screen.getByText(/Postgres/)); await settle(); };

  test('a comment on a card stays when the other design cannot be opened', async () => {
    render(<DesignView />); await settle();
    await chooseA();
    fireEvent.change(comment(), { target: { value: 'we know it' } });
    replies['featureCode=B'] = answer({ error: 'No.' }, 500);
    await goToB();
    expect(comment().value).toBe('we know it');
  });

  test('text and comment wait in their design and do not go to the other one', async () => {
    render(<DesignView />); await settle();
    fireEvent.change(box(), { target: { value: 'about the product' } });
    await goToB();
    expect(screen.getByText('Design of B')).toBeTruthy();
    expect(box().value).toBe('');
    await chooseA();
    fireEvent.change(comment(), { target: { value: 'for B' } });
    fireEvent.click(screen.getByText('Product design')); await settle();
    expect(box().value).toBe('about the product');
    await goToB();
    expect(comment().value).toBe('for B');
  });

  test('a comment that was not saved comes back beside text that waits', async () => {
    render(<DesignView />); await settle();
    fireEvent.change(box(), { target: { value: 'waiting' } });
    await chooseA();
    fireEvent.change(comment(), { target: { value: 'we know it' } });
    replies.message = answer({ error: 'No.' }, 500);
    fireEvent.click(screen.getByText('Send')); await settle();
    expect(box().value).toContain('waiting');
    expect(box().value).toContain('we know it');
  });
});

describe('E6: a draft edited while the design is completed', () => {
  async function completeWith(edit) {
    await store().hydrate('product');
    store().updateDraftDoc('# sent');
    const first = later();
    replies.complete = first.promise;
    const completing = store().completeDesign();
    if (edit) store().updateDraftDoc(edit);
    first.give(answer({ session: session('a', { status: 'complete' }) }));
    await completing;
  }

  test('stays in the browser, is shown after a reload, and the page says it is not in the document', async () => {
    await completeWith('# sent and more');
    expect(localStorage.getItem('compose:designDraft:a')).toBe('# sent and more');
    expect(store().draftDoc).toBe('# sent and more');
    expect(store().notice).toMatch(/not in the written document/);
  });

  test('goes when it is what was sent', async () => {
    await completeWith(null);
    expect(localStorage.getItem('compose:designDraft:a')).toBeNull();
    expect(store().notice).toBeNull();
  });
});
