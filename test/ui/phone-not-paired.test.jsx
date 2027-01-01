/** What a phone that is not paired reads when it tries to change something: why, and the way to pair (fix15, point 4). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', async (original) => ({ ...(await original()), wsFetch: vi.fn() }));
const { wsFetch } = await import('../../src/lib/wsFetch.js');
const { default: StartBuildSheet } = await import('../../src/mobile/components/StartBuildSheet.jsx');
const { default: CreateItemSheet } = await import('../../src/mobile/components/CreateItemSheet.jsx');
const { default: CaptureSheet } = await import('../../src/mobile/components/CaptureSheet.jsx');
const { default: IdeaDetailSheet } = await import('../../src/mobile/components/IdeaDetailSheet.jsx');
const { default: ItemDetailSheet } = await import('../../src/mobile/components/ItemDetailSheet.jsx');
const { default: GatePromptSheet } = await import('../../src/mobile/components/GatePromptSheet.jsx');
const { default: AgentCard } = await import('../../src/mobile/components/AgentCard.jsx');
const { default: AgentDetailView } = await import('../../src/mobile/components/AgentDetailView.jsx');
const { default: InteractiveSessionCard } = await import('../../src/mobile/components/InteractiveSessionCard.jsx');
const { default: Toast } = await import('../../src/mobile/components/Toast.jsx');
const { default: IdeaPromotion } = await import('../../src/components/shared/IdeaPromotion.jsx');
const { ideaPromotionRequests } = await import('../../src/components/shared/ideaPromotionRequests.js');

const refused = () => Promise.reject(Object.assign(new Error('Unauthorized'), { status: 401 }));
const answer = (status, body) => ({ ok: status < 400, status, json: async () => body, clone() { return this; } });
const type = (el, value) => fireEvent.change(el, { target: { value } });

async function readsHowToPair() {
  const link = await screen.findByRole('link', { name: 'Pair this browser' });
  expect(link.getAttribute('href')).toMatch(/^\/m\/pair\?next=/);
  expect(document.body.textContent).toMatch(/not paired with Compose|may not change the project/);
  expect(document.body.textContent).not.toContain('Unauthorized');
}

describe('a phone that is not paired', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    Element.prototype.scrollIntoView = vi.fn();
    wsFetch.mockImplementation(async (url, opts) => (opts?.method === 'POST' ? answer(401, { error: 'Unauthorized' }) : answer(200, { items: [], state: 'ready', title: 'T', plan: null })));
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); wsFetch.mockReset(); });

  it('starts a build', async () => {
    render(<StartBuildSheet open onClose={() => {}} onSubmit={refused} />);
    type(screen.getByTestId('mobile-build-feature-input'), 'F-1');
    fireEvent.click(screen.getByTestId('mobile-build-submit'));
    const confirm = await screen.findByRole('button', { name: 'Confirm start' });
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    await readsHowToPair();
  });

  it('creates an item', async () => {
    const { container } = render(<CreateItemSheet open onClose={() => {}} onCreate={refused} groupOptions={[]} />);
    type(container.querySelector('input[type="text"]'), 'New one');
    fireEvent.submit(container.querySelector('form'));
    await readsHowToPair();
  });

  it('captures an idea', async () => {
    const { container } = render(<CaptureSheet open workspace="w" onClose={() => {}} onSubmit={refused} existingClusters={[]} />);
    type(container.querySelector('input[type="text"]'), 'An idea');
    fireEvent.submit(container.querySelector('form'));
    await readsHowToPair();
    // The way to pair leaves the page, and what is typed on it, where they are.
    expect(screen.getByRole('link', { name: 'Pair this browser' }).target).toBe('_blank');
    expect(document.body.textContent).toContain('this page stays as it is');
    expect(container.querySelector('input[type="text"]').value).toBe('An idea');
  });

  it('kills an idea', async () => {
    render(<IdeaDetailSheet open idea={{ id: 'IDEA-1', title: 'I' }} workspace="w" onKill={refused} onClose={() => {}} />);
    fireEvent.click(screen.getByTestId('detail-kill'));
    await readsHowToPair();
  });

  it('comments on an idea', async () => {
    render(<IdeaDetailSheet open idea={{ id: 'IDEA-1', title: 'I' }} workspace="w" onAddDiscussion={refused} onClose={() => {}} />);
    type(screen.getByLabelText('Comment'), 'Well');
    fireEvent.click(screen.getByLabelText('Post comment'));
    await readsHowToPair();
  });

  it('promotes an idea', async () => {
    const { previewPromotion } = ideaPromotionRequests(refused, async () => {});
    render(<IdeaPromotion mobile idea={{ id: 'IDEA-1', title: 'I', tags: [] }} roadmap={{ workspace: 'w' }} previewPromotion={previewPromotion} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await readsHowToPair();
  });

  it('connects an item with another one', async () => {
    const item = { id: 'a', title: 'A', status: 'planned' };
    const no = async () => ({ ok: false, error: 'Unauthorized' });
    render(<ItemDetailSheet item={item} allItems={[item, { id: 'b', title: 'Bee', status: 'planned' }]} addConnection={no} removeConnection={no}
      fetchItemDetail={async () => ({ ok: true, item: { connections: [{ id: 'c', fromId: 'a', toId: 'b', type: 'informs' }] } })} onClose={() => {}} onSave={() => {}} />);
    const remove = await screen.findByTestId('mobile-item-conn-remove-0');
    fireEvent.click(remove);
    fireEvent.click(remove);
    await readsHowToPair();
  });

  it('answers a gate', async () => {
    render(<GatePromptSheet gate={{ id: 'g' }} onResolve={refused} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Approve' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await readsHowToPair();
  });

  it('stops an agent, on its card and on its page', async () => {
    const agent = { agentId: 'x', status: 'running' };
    const { unmount } = render(<AgentCard agent={agent} />);
    fireEvent.click(screen.getByRole('button', { name: 'Kill' }));
    await readsHowToPair();
    unmount();
    render(<AgentDetailView agent={agent} events={[]} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Kill' }));
    await readsHowToPair();
  });

  it('writes to the session', async () => {
    const { container } = render(<InteractiveSessionCard session={{ sendMessage: refused }} />);
    type(container.querySelector('input'), 'Hello');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await readsHowToPair();
  });

  it('reads it in a message at the edge too, which then stays long enough to be tapped', async () => {
    vi.useFakeTimers();
    try {
      const gone = vi.fn();
      render(<Toast message="Unauthorized" onDismiss={gone} />);
      vi.advanceTimersByTime(5000);
      expect(gone).not.toHaveBeenCalled();
      vi.advanceTimersByTime(6000);
      expect(gone).toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
    await readsHowToPair();
  });

  it('a tap closes that message, which may lie over a button', () => {
    const gone = vi.fn();
    render(<Toast message="Unauthorized" onDismiss={gone} />);
    fireEvent.click(screen.getByRole('link', { name: 'Pair this browser' }));
    expect(gone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('mobile-toast'));
    expect(gone).toHaveBeenCalledOnce();
  });

  it('another reason stays as it was said', () => {
    render(<Toast message="A build of F-1 is already running." />);
    expect(screen.getByTestId('mobile-toast').textContent).toBe('A build of F-1 is already running.');
    expect(screen.queryByRole('link')).toBeNull();
  });
});
