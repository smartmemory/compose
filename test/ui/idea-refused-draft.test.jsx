// V2.1 capture truth: a retry the server refuses while newer words wait behind it keeps both drafts.
// The real server's refusal is covered in e2e/v21-capture-truth.spec.js; these are the ways out of that state.
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import NewIdeaForm from '../../src/components/vision/NewIdeaForm.jsx';
import CaptureSheet from '../../src/mobile/components/CaptureSheet.jsx';

const field = name => screen.getByRole('textbox', { name });
const title = () => field('Idea title');
const value = name => field(name).value;
const type = (element, words) => fireEvent.change(element, { target: { value: words } });
const press = name => act(async () => { fireEvent.click(screen.getByRole('button', { name, exact: true })); });
const refusal = status => Object.assign(new Error(status ? 'Refused.' : 'Offline.'), status ? { status } : {});
const newer = () => ({ title: 'Newer words', description: 'Newer reason', author: 'Noor' });

beforeEach(() => { cleanup(); sessionStorage.clear(); });

// "Earlier words" by Mira were sent and never answered. The form comes back over newer words and Retry is refused.
async function refusedBehind(workspace) {
  const typed = {};
  const onClose = vi.fn();
  const add = vi.fn(async () => { throw refusal(); });
  const form = () => <NewIdeaForm workspace={workspace} typed={typed} onAdd={add} onClose={onClose} />;
  const first = render(form());
  type(title(), 'Earlier words');
  type(field('Author'), 'Mira');
  await press('Add idea');
  first.unmount();
  Object.assign(typed, newer());
  const view = render(form());
  add.mockImplementation(async () => { throw refusal(400); });
  await press('Retry save');
  return { typed, onClose, add, view, form };
}

const shows = (words, author) => { expect(title().value).toBe(words); expect(value('Author')).toBe(author); };

describe('a retry refused with newer words behind it', () => {
  it('opens the refused draft and gives the newer one back on Cancel', async () => {
    const { onClose, add } = await refusedBehind('test-cancel');
    shows('Earlier words', 'Mira');
    expect(screen.queryByRole('button', { name: 'Retry save' })).toBeNull();
    await press('Cancel');
    shows('Newer words', 'Noor');
    expect(value('Idea description')).toBe('Newer reason');
    expect(onClose).not.toHaveBeenCalled();
    expect(add).toHaveBeenCalledTimes(2);
  });

  it('gives the newer draft back after the corrected one is saved', async () => {
    const { onClose, add } = await refusedBehind('test-saved');
    type(title(), 'Corrected words');
    add.mockImplementation(async () => ({ id: 'IDEA-1' }));
    await press('Add idea');
    expect(add.mock.lastCall[0]).toMatchObject({ title: 'Corrected words', author: 'Mira' });
    shows('Newer words', 'Noor');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps both when the corrected one is refused or unanswered, and restores on discard', async () => {
    const { add } = await refusedBehind('test-failing');
    await press('Add idea');
    shows('Earlier words', 'Mira');
    add.mockImplementation(async () => { throw refusal(); });
    await press('Add idea');
    expect(screen.getByRole('button', { name: 'Retry save' })).toBeTruthy();
    await press('Discard local draft');
    shows('Newer words', 'Noor');
  });

  it('still holds both after the form was left', async () => {
    const { view, form } = await refusedBehind('test-left');
    view.unmount();
    render(form());
    shows('Earlier words', 'Mira');
    await press('Cancel');
    shows('Newer words', 'Noor');
  });

  it('gives the newer draft back when the corrected save succeeds after the form was left', async () => {
    const { add, view, form } = await refusedBehind('test-late');
    let finish;
    add.mockImplementation(() => new Promise(done => { finish = done; }));
    await press('Add idea');
    view.unmount();
    await act(async () => finish({ id: 'IDEA-1' }));
    render(form());
    shows('Newer words', 'Noor');
  });

  it('keeps the earlier save retryable when its form is gone at the refusal', async () => {
    const typed = {};
    const add = vi.fn(async () => { throw refusal(); });
    const form = () => <NewIdeaForm workspace="test-gone" typed={typed} onAdd={add} onClose={() => {}} />;
    const first = render(form());
    type(title(), 'Earlier words');
    await press('Add idea');
    first.unmount();
    Object.assign(typed, newer());
    const second = render(form());
    let refuse;
    add.mockImplementation(() => new Promise((done, fail) => { refuse = fail; }));
    await press('Retry save');
    second.unmount();
    await act(async () => refuse(refusal(400)));
    render(form());
    expect(title().value).toBe('Earlier words');
    add.mockImplementation(async () => { throw refusal(400); });
    await press('Retry save');
    shows('Earlier words', '');
    await press('Cancel');
    shows('Newer words', 'Noor');
  });
});

describe('the same on the phone', () => {
  it('keeps tags and cluster of both drafts', async () => {
    const typed = {};
    const closed = vi.fn();
    const add = vi.fn(async () => { throw refusal(); });
    const sheet = () => <CaptureSheet open workspace="test-phone" typed={typed} onSubmit={add} onClose={closed} />;
    const first = render(sheet());
    const box = name => screen.getByTestId('capture-' + name);
    type(box('title'), 'Earlier words');
    type(box('tag-input'), 'earlier');
    await press('Add');
    type(box('cluster'), 'Exports');
    await press('Capture');
    first.unmount();
    Object.assign(typed, { title: 'Newer words', tags: ['newer'], tagDraft: 'half', cluster: 'Imports' });
    render(sheet());
    add.mockImplementation(async () => { throw refusal(400); });
    await press('Retry save');
    expect([box('title').value, box('cluster').value, box('tags').textContent]).toEqual(['Earlier words', 'Exports', expect.stringContaining('earlier')]);
    type(box('cluster'), 'CLUSTER-1');
    add.mockImplementation(async () => ({ id: 'IDEA-1' }));
    await press('Capture');
    await waitFor(() => expect(box('title').value).toBe('Newer words'));
    expect([box('cluster').value, box('tag-input').value, box('tags').textContent]).toEqual(['Imports', 'half', expect.stringContaining('newer')]);
    expect(box('tags').textContent).not.toContain('earlier');
    expect(closed).not.toHaveBeenCalled();
    expect(box('submit').disabled).toBe(false);
  });
});
