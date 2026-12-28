/** pipeline-draft-refused.test.jsx: COMP-V2-ACCEPTANCE-FIXES-1. A draft that was not approved or rejected says so in plain words. */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

const _state = { gates: [], items: [], resolveGate: null, iterationStates: new Map(), pipelineDraftUnreadable: null };
const wsFetch = vi.fn(), notify = vi.fn();
vi.mock('../../src/components/vision/useVisionStore.js', () => ({ useVisionStore: (sel) => (sel ? sel(_state) : _state) }));
vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: (...args) => wsFetch(...args) }));
vi.mock('../../src/components/cockpit/NotificationBar.jsx', async (load) => ({ ...await load(), notify: (...args) => notify(...args) }));
const { default: PipelineView } = await import('../../src/components/vision/PipelineView.jsx');

const draft = { draftId: 'd1', metadata: { label: 'Small change' }, steps: [] };
const press = async (name) => {
  render(<PipelineView pipelineDraft={draft} onSelectStep={() => {}} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
  return notify.mock.calls.at(-1);
};
const INTERNAL = /\d{3}|failed|fetch/i;

describe.each([['Reject', /rejected/], ['Approve', /approved/]])('%s that did not work', (name, word) => {
  const button = new RegExp(`^${name}`);
  let logged;
  beforeEach(() => { notify.mockClear(); logged = vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { cleanup(); logged.mockRestore(); });

  it('shows the sentence of the server', async () => {
    const error = 'It is still waiting, because Compose may not change the project folder.';
    wsFetch.mockResolvedValue({ ok: false, status: 500, json: async () => ({ error }) });
    expect(await press(button)).toEqual([error, 'error']);
  });
  it('says what to do when the server gave no reason, and logs the status', async () => {
    wsFetch.mockResolvedValue({ ok: false, status: 500, json: async () => { throw new Error('no body'); } });
    const [text] = await press(button);
    expect(text).toMatch(word);
    expect(text).toMatch(/still waiting/);
    expect(text).toMatch(/try again/);
    expect(text).not.toMatch(INTERNAL);
    expect(JSON.stringify(logged.mock.calls)).toContain('500');
  });
  it('says what to do when Compose does not answer', async () => {
    wsFetch.mockRejectedValue(new TypeError('Failed to fetch'));
    const [text] = await press(button);
    expect(text).toMatch(/does not answer/);
    expect(text).toMatch(/try again/);
    expect(text).not.toMatch(INTERNAL);
  });
});
