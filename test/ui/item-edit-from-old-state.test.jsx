/** A01-N7: every page that edits an item says what it was when the edit began, and a refused edit is not lost. */
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { wsFetch, socket } = vi.hoisted(() => ({ wsFetch: vi.fn(async () => new Response('{}')), socket: {} }));
vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch, getWorkspaceId: () => 'w', setWorkspaceId() {} }));
vi.mock('../../src/lib/wsReconnect.js', () => ({ createReconnectingWS: (o) => { Object.assign(socket, o); return { close() {}, send() {} }; } }));

import ItemDetailPanel from '../../src/components/vision/ItemDetailPanel.jsx';
import ItemDetailSheet from '../../src/mobile/components/ItemDetailSheet.jsx';
import { useVisionStore } from '../../src/components/vision/useVisionStore.js';
import { useRoadmapItems } from '../../src/mobile/hooks/useRoadmapItems.js';

const noop = () => {};
const old = { id: 'i-1', title: 'old title', type: 'task', status: 'planned', description: 'old text', group: 'A', confidence: 1 };
const theirs = { ...old, title: 'their title', description: 'their text', status: 'review' };
const refusal = { code: 'ItemChanged', error: 'The title of this item changed after you started.', item: theirs };
const reply = (status, body) => new Response(JSON.stringify(body), { status });
const sent = () => wsFetch.mock.calls.filter(([, o]) => o?.method === 'PATCH').map(([, o]) => JSON.parse(o.body));
const refuse = () => wsFetch.mockImplementation(async (url, o) => (o?.method === 'PATCH' ? reply(409, refusal) : reply(200, {})));

beforeEach(() => refuse());
afterEach(() => { cleanup(); wsFetch.mockReset(); });

describe('the computer', () => {
  const panel = (item, onUpdate) => (
    <ItemDetailPanel item={item} items={[]} connections={[]} gates={[]} onUpdate={onUpdate} onDelete={noop} onCreateConnection={noop}
      onDeleteConnection={noop} onSelect={noop} onClose={noop} onPressureTest={noop} onResolveGate={noop} />
  );

  it('the store sends what the page showed, and takes over the item of a refusal', async () => {
    useVisionStore.setState({ items: [old] });
    const answer = await useVisionStore.getState().updateItem('i-1', { status: 'complete' });
    expect(sent()[0]).toEqual({ status: 'complete', was: { status: 'planned' } });
    expect(answer.code).toBe('ItemChanged');
    expect(useVisionStore.getState().items[0].title).toBe('their title');
  });

  it('a title typed over a newer one stays in the field, and saving again names the newer one', async () => {
    const onUpdate = vi.fn(async () => ({ error: refusal.error, notified: true, code: 'ItemChanged', item: theirs }));
    const { rerender } = render(panel(old, onUpdate));
    fireEvent.doubleClick(screen.getByTestId('item-detail-title'));
    fireEvent.change(screen.getByDisplayValue('old title'), { target: { value: 'my title' } });
    rerender(panel(theirs, onUpdate));
    fireEvent.blur(screen.getByDisplayValue('my title'));
    expect(onUpdate).toHaveBeenLastCalledWith('i-1', { title: 'my title' }, { title: 'old title' });
    const again = await screen.findByDisplayValue('my title');
    await act(async () => {});
    fireEvent.blur(again);
    expect(onUpdate).toHaveBeenLastCalledWith('i-1', { title: 'my title' }, { title: 'their title' });
    await act(async () => {});
  });

  it('a title displayed from the record carries its original value through the edit', async () => {
    const item = { ...old, featureCode: 'AX-1', title: 'AX-1', record: { title: 'First' } };
    const onUpdate = vi.fn(async () => ({ ...refusal, notified: true, item: { ...item, record: { title: 'Second' } } }));
    const { rerender } = render(panel(item, onUpdate));
    fireEvent.doubleClick(screen.getByTestId('item-detail-title'));
    fireEvent.change(screen.getByDisplayValue('First'), { target: { value: 'Third' } });
    rerender(panel({ ...item, record: { title: 'Second' } }, onUpdate));
    fireEvent.blur(screen.getByDisplayValue('Third'));
    expect(onUpdate).toHaveBeenLastCalledWith('i-1', { title: 'Third' }, { title: 'AX-1', record: { title: 'First' } });
    const again = await screen.findByDisplayValue('Third');
    await act(async () => {});
    fireEvent.blur(again);
    expect(onUpdate).toHaveBeenLastCalledWith('i-1', { title: 'Third' }, { title: 'AX-1', record: { title: 'Second' } });
    await act(async () => {});
  });

  it('an edited group stays put across a refresh and the retry uses the latest record', async () => {
    const before = { ...old, group: 'A', recordFields: { group: 'A' } };
    const newer = { ...old, group: 'B', recordFields: { group: 'B' } };
    const onUpdate = vi.fn(async () => ({ ...refusal, notified: true, item: newer }));
    const { rerender } = render(panel(before, onUpdate));
    const group = () => screen.getByTestId('item-detail-group-input');
    fireEvent.change(group(), { target: { value: 'Mine' } });
    rerender(panel(newer, onUpdate));
    expect(group().value).toBe('Mine');
    await act(async () => { fireEvent.blur(group()); });
    expect(onUpdate).toHaveBeenLastCalledWith('i-1', { group: 'Mine' }, { group: 'A', recordFields: { group: 'A' } });
    expect(group().value).toBe('Mine');
    await act(async () => { fireEvent.blur(group()); });
    expect(onUpdate).toHaveBeenLastCalledWith('i-1', { group: 'Mine' }, { group: 'B', recordFields: { group: 'B' } });
    group().focus();
    fireEvent.keyDown(group(), { key: 'Escape' });
    expect(group().value).toBe('B');
    expect(onUpdate).toHaveBeenCalledTimes(2);
  });

  it('shows independent notes and record text and requires an explicit choice to replace the record', async () => {
    const item = { ...old, ownDescription: true, recordFields: { description: 'Feature text on disk' } };
    const onUpdate = vi.fn(async () => ({ ok: true }));
    render(panel(item, onUpdate));
    expect(screen.getByText('Feature text on disk')).toBeTruthy();
    fireEvent.click(screen.getByTestId('item-detail-description'));
    const draft = screen.getByDisplayValue('old text');
    fireEvent.change(draft, { target: { value: 'new notes' } });
    fireEvent.blur(draft);
    expect(onUpdate).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Replace feature description' })); });
    expect(onUpdate).toHaveBeenCalledWith('i-1', { description: 'new notes' }, {
      description: 'old text', recordFields: item.recordFields, reviewedDescription: 'Feature text on disk',
    });
  });

  it('a description from the record keeps the file values seen at the start of the edit', async () => {
    const first = { ...old, recordFields: { description: 'old text', group: null } };
    const onUpdate = vi.fn(async () => ({ ok: true }));
    const { rerender } = render(panel(first, onUpdate));
    fireEvent.click(screen.getByText('old text'));
    fireEvent.change(screen.getByDisplayValue('old text'), { target: { value: 'new text' } });
    rerender(panel({ ...old, recordFields: { description: null, group: null } }, onUpdate));
    await act(async () => { fireEvent.blur(screen.getByDisplayValue('new text')); });
    expect(onUpdate).toHaveBeenCalledWith('i-1', { description: 'new text' },
      { description: 'old text', recordFields: first.recordFields });
  });

  it('a description too', async () => {
    const onUpdate = vi.fn(async () => ({ error: refusal.error, notified: true, code: 'ItemChanged', item: theirs }));
    const { rerender } = render(panel(old, onUpdate));
    fireEvent.click(screen.getByText('old text'));
    fireEvent.change(screen.getByDisplayValue('old text'), { target: { value: 'my text' } });
    rerender(panel(theirs, onUpdate));
    fireEvent.blur(screen.getByDisplayValue('my text'));
    expect(onUpdate).toHaveBeenLastCalledWith('i-1', { description: 'my text' }, { description: 'old text' });
    await screen.findByDisplayValue('my text');
    await act(async () => {});
  });
});

describe('the phone', () => {
  it('keeps the notes and the independent feature text visible together', () => {
    const item = { ...old, ownDescription: true, recordFields: { description: 'Separate feature text' } };
    render(<ItemDetailSheet item={item} onClose={noop} onSave={noop} />);
    expect(screen.getByText('old text')).toBeTruthy();
    expect(screen.getByText('Separate feature text')).toBeTruthy();
  });

  it('the sheet names what the field was when it was first touched, keeps the edit, and can save again', async () => {
    const onSave = vi.fn(async () => ({ ok: false, item: theirs }));
    const { container, rerender } = render(<ItemDetailSheet item={old} onClose={noop} onSave={onSave} />);
    const group = () => container.querySelector('input[type="text"], input:not([type])');
    fireEvent.change(group(), { target: { value: 'Mine' } });
    const newer = { ...old, group: 'Theirs' };
    onSave.mockResolvedValue({ ok: false, item: newer });
    rerender(<ItemDetailSheet item={newer} onClose={noop} onSave={onSave} />);
    const save = screen.getByText(/^Save/);
    await act(async () => { fireEvent.click(save); });
    expect(onSave).toHaveBeenLastCalledWith('i-1', { group: 'Mine' }, { group: 'A' });
    expect(group().value).toBe('Mine');
    await act(async () => { fireEvent.click(save); });
    expect(onSave).toHaveBeenLastCalledWith('i-1', { group: 'Mine' }, { group: 'Theirs' });
  });

  it('the list sends it, shows the newer item after a refusal, and a late answer does not undo newer news', async () => {
    wsFetch.mockImplementation(async (url, o) => (o?.method === 'PATCH' ? reply(409, refusal) : reply(200, { items: [old] })));
    const { result } = renderHook(() => useRoadmapItems());
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    let answer;
    await act(async () => { answer = await result.current.applyOptimisticEdit('i-1', { status: 'complete' }); });
    expect(sent()[0]).toEqual({ status: 'complete', was: { status: 'planned' } });
    expect(answer).toMatchObject({ ok: false, item: { title: 'their title' } });
    expect(result.current.items[0]).toMatchObject({ title: 'their title', status: 'review' });

    let settle;
    wsFetch.mockImplementation((url, o) => (o?.method === 'PATCH' ? new Promise((done) => { settle = done; }) : Promise.resolve(reply(200, {}))));
    let saving;
    act(() => { saving = result.current.applyOptimisticEdit('i-1', { status: 'complete' }); });
    act(() => { socket.onMessage({ data: JSON.stringify({ type: 'visionState', items: [{ ...theirs, title: 'newest', updatedAt: '2026-01-02T00:00:00.000Z' }] }) }); });
    await act(async () => { settle(reply(200, { ...theirs, status: 'complete', updatedAt: '2026-01-01T00:00:00.000Z' })); await saving; });
    expect(result.current.items[0].title).toBe('newest');
  });
});
