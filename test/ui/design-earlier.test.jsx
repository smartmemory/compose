// COMP-V2-ACCEPTANCE-FIXES-1 (N1, N4): the design page shows earlier designs and says when the saved ones cannot be read.
import React from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn() }));
vi.mock('@/components/ui/DialogProvider.jsx', () => ({ usePrompt: () => vi.fn() }));

import { wsFetch } from '../../src/lib/wsFetch.js';
import { useDesignStore } from '../../src/components/vision/useDesignStore.js';
import DesignView from '../../src/components/vision/DesignView.jsx';

const earlier = {
  id: 'old', scope: 'product', featureCode: null, status: 'complete', createdAt: '2026-12-20T10:00:00Z', document: '# The plan',
  messages: [{ role: 'human', type: 'text', content: 'We sell bikes' }],
  decisions: [{ question: 'Which store?', selectedOption: { id: 'A', title: 'Postgres', bullets: ['One server'] }, comment: 'we know it', superseded: false }],
};
const session = (id, extra = {}) => ({ id, scope: 'product', featureCode: null, status: 'active', messages: [], decisions: [], ...extra });
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
let replies;

beforeEach(() => {
  localStorage.clear();
  globalThis.EventSource = class { addEventListener() {} close() {} };
  Element.prototype.scrollIntoView = () => {};
  useDesignStore.getState().reset();
  useDesignStore.setState({ earlierDesigns: [] });
  replies = { session: answer({ session: null }), earlier: answer({ designs: [] }), message: answer({}) };
  wsFetch.mockImplementation(async (url) => replies[Object.keys(replies).find(key => url.includes(`/design/${key}`))]);
});
afterEach(() => { cleanup(); useDesignStore.getState().disconnectSSE(); });

describe('earlier designs', () => {
  test.each([['before a new design', null], ['during a new design', session('new')]])('%s they are listed with decision, reason and conversation', async (_, current) => {
    replies.session = answer({ session: current });
    replies.earlier = answer({ designs: [earlier] });
    render(<DesignView />);
    expect(await screen.findByText('Earlier designs (1)')).toBeTruthy();
    const card = screen.getByTestId('earlier-design').textContent;
    for (const text of ['Product design', '1 decision', 'Which store?', 'Postgres', 'One server', 'Reason: we know it', '# The plan', 'We sell bikes']) expect(card).toContain(text);
    expect(card).not.toContain('old');
  });

  test('no earlier design, no list', async () => {
    render(<DesignView />);
    await waitFor(() => expect(wsFetch).toHaveBeenCalled());
    expect(screen.queryByTestId('earlier-designs')).toBeNull();
  });
});

describe('nothing is lost without a word', () => {
  test('saved designs that cannot be read are said on the start page', async () => {
    const text = 'The file with your saved designs cannot be read.';
    replies.session = answer({ error: text }, 503);
    replies.earlier = answer({ error: text }, 503);
    render(<DesignView />);
    expect(await screen.findByText(text)).toBeTruthy();
  });

  test('a message that was not saved is said in the words of the service', async () => {
    replies.session = answer({ session: session('a') });
    replies.message = answer({ error: 'Compose could not save this design.' }, 500);
    await useDesignStore.getState().hydrate('product');
    await useDesignStore.getState().sendMessage('hello');
    expect(useDesignStore.getState().error).toBe('Compose could not save this design.');
  });

  test('an edited draft survives a reload and stays with its own design', async () => {
    const store = useDesignStore.getState;
    replies.session = answer({ session: session('a') });
    await store().hydrate('product');
    store().updateDraftDoc('# mine');
    replies.session = answer({ session: session('b') });
    await store().hydrate('product');
    expect(store().draftDoc).not.toBe('# mine');
    useDesignStore.setState({ session: null, draftDoc: '', docManuallyEdited: false }); // a new page
    replies.session = answer({ session: session('a') });
    await store().hydrate('product');
    expect(store().draftDoc).toBe('# mine');
    expect(store().docManuallyEdited).toBe(true);
  });
});
