/**
 * A13-F4 and A14-F4: text typed into the create forms, a review comment and a journal entry comes back after the form
 * was closed or the room was left, for the same project (and gate) only, until it is sent or cleared.
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const createItem = vi.fn();
vi.mock('../../src/components/vision/useVisionStore.js', () => ({
  useVisionStore: (pick) => pick({ createItem }),
}));

import ItemFormDialog from '../../src/components/vision/shared/ItemFormDialog.jsx';
import NewFeatureDialog from '../../src/components/vision/NewFeatureDialog.jsx';
import GateControls from '../../src/components/cockpit/notify/GateControls.jsx';
import JournalView from '../../src/components/vision/JournalView.jsx';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';

const type = (el, value) => fireEvent.change(el, { target: { value } });
let reply;

beforeEach(() => {
  sessionStorage.clear();
  setWorkspaceId('one');
  createItem.mockReset().mockResolvedValue({ id: 'x' });
  reply = { status: 200, body: { entries: [] } };
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(reply.body), { status: reply.status }));
});
afterEach(() => { cleanup(); setWorkspaceId(null); });

describe('create form', () => {
  const form = (open, workspaceId = 'one') => <ItemFormDialog open={open} workspaceId={workspaceId} onClose={() => {}} />;
  const title = () => screen.getByLabelText('Item title');
  const reopen = (ui, workspace) => { ui.rerender(form(false, workspace)); setWorkspaceId(workspace); ui.rerender(form(true, workspace)); };

  it('gives typed text back in the same project, and in no other', async () => {
    const ui = render(form(true));
    type(title(), 'Half a thought');
    type(screen.getByLabelText('Description (optional)'), 'and its reason');
    reopen(ui, 'two');
    expect(title().value).toBe('');
    reopen(ui, 'one');
    expect(title().value).toBe('Half a thought');
    expect(screen.getByLabelText('Description (optional)').value).toBe('and its reason');
    fireEvent.click(screen.getByText('Clear it'));
    expect(title().value).toBe('');
    reopen(ui, 'one');
    expect(title().value).toBe('');
  });

  it('keeps text when sending fails and drops it once it is sent', async () => {
    const ui = render(form(true));
    type(title(), 'Send me');
    createItem.mockResolvedValueOnce({ error: 'no' });
    fireEvent.click(screen.getByText('Create'));
    await screen.findByRole('alert');
    reopen(ui, 'one');
    expect(title().value).toBe('Send me');
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => expect(createItem).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(sessionStorage.length).toBe(0));
    reopen(ui, 'one');
    expect(title().value).toBe('');
  });
});

describe('feature form', () => {
  it('gives typed text back until the feature is made', async () => {
    const form = (open) => <NewFeatureDialog open={open} onClose={() => {}} />;
    const ui = render(form(true));
    type(screen.getByPlaceholderText('e.g. COMP-FOO-1'), 'comp-a-1');
    type(screen.getByPlaceholderText(/One-line description/), 'First words');
    ui.rerender(form(false)); ui.rerender(form(true));
    expect(screen.getByPlaceholderText('e.g. COMP-FOO-1').value).toBe('COMP-A-1');
    expect(screen.getByPlaceholderText(/One-line description/).value).toBe('First words');
    reply.body = { code: 'COMP-A-1' };
    fireEvent.click(screen.getByText('Create Feature'));
    await screen.findByText('Created!');
    ui.rerender(form(false)); ui.rerender(form(true));
    expect(screen.getByPlaceholderText('e.g. COMP-FOO-1').value).toBe('');
  });
});

describe('review comment', () => {
  const resolveGate = vi.fn();
  const row = (gateId, scope = 'one') => (
    <NavigationContext.Provider value={{ resolveGate, gateOf: () => ({ gate: {}, actionable: true }) }}>
      <GateControls key={gateId + scope} gateId={gateId} scope={scope} />
    </NavigationContext.Provider>
  );
  const comment = () => screen.getByTestId('gate-comment');
  const open = (mode) => fireEvent.click(screen.getByTestId(`gate-${mode}`));

  it('comes back after Escape and after the list was closed, never under another gate, project or decision', async () => {
    let ui = render(row('g1'));
    open('revise');
    type(comment(), 'Name the owner');
    fireEvent.keyDown(comment(), { key: 'Escape' });
    expect(screen.queryByTestId('gate-comment')).toBeNull();
    open('revise');
    expect(comment().value).toBe('Name the owner');
    open('kill');
    expect(comment().value).toBe('');
    ui.unmount();

    for (const other of [row('g2'), row('g1', 'two')]) {
      ui = render(other);
      open('revise');
      expect(comment().value).toBe('');
      ui.unmount();
    }
    ui = render(row('g1'));
    open('revise');
    expect(comment().value).toBe('Name the owner');

    resolveGate.mockResolvedValue({ ok: true });
    fireEvent.click(screen.getByTestId('gate-submit'));
    await waitFor(() => expect(screen.queryByTestId('gate-comment')).toBeNull());
    open('revise');
    expect(comment().value).toBe('');
  });
});

describe('journal entry', () => {
  it('comes back after the room was left, not in another project, and goes when it is written', async () => {
    let ui = render(<JournalView />);
    fireEvent.click(screen.getByText('New entry'));
    type(screen.getByLabelText('Summary'), 'Today');
    type(screen.getByLabelText('What happened'), 'A lot');
    ui.unmount();

    setWorkspaceId('two');
    ui = render(<JournalView />);
    expect(screen.queryByTestId('journal-write-form')).toBeNull();
    ui.unmount();

    setWorkspaceId('one');
    ui = render(<JournalView />);
    expect(screen.getByLabelText('Summary').value).toBe('Today');
    expect(screen.getByLabelText('What happened').value).toBe('A lot');
    for (const part of ['What we built', 'What we learned', 'Open threads']) type(screen.getByLabelText(part), 'None');
    fireEvent.click(screen.getByText('Write entry'));
    await waitFor(() => expect(screen.queryByTestId('journal-write-form')).toBeNull());
    ui.unmount();
    render(<JournalView />);
    expect(screen.queryByTestId('journal-write-form')).toBeNull();
  });

  it('can be cleared by the person', () => {
    const ui = render(<JournalView />);
    fireEvent.click(screen.getByText('New entry'));
    type(screen.getByLabelText('Summary'), 'Never mind');
    fireEvent.click(screen.getByText('Clear text'));
    expect(screen.getByLabelText('Summary').value).toBe('');
    ui.unmount();
    render(<JournalView />);
    expect(screen.queryByTestId('journal-write-form')).toBeNull();
  });
});
