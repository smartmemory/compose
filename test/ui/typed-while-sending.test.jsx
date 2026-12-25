// COMP-V2-ACCEPTANCE-FIXES-1 (E1, E5, E7): an answer clears only what was sent. What a person typed since then stays.
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import RulesForm from '../../src/components/settings/RulesForm.jsx';
import ItemDetailSheet from '../../src/mobile/components/ItemDetailSheet.jsx';
import GatePromptSheet from '../../src/mobile/components/GatePromptSheet.jsx';
import CreateItemSheet from '../../src/mobile/components/CreateItemSheet.jsx';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';

const later = () => { let give; const promise = new Promise((resolve) => { give = resolve; }); return { promise, give }; };
const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
const type = (el, value) => fireEvent.change(el, { target: { value } });

beforeEach(() => { sessionStorage.clear(); setWorkspaceId('/a'); });
afterEach(cleanup);

describe('E1: rules', () => {
  const start = { iterations: { review: { maxIterations: 4 }, coverage: { maxIterations: 5 } }, models: { interactive: 'a', agentRun: 'b', summarizer: 'c' }, policies: {} };
  const reviews = () => screen.getAllByRole('spinbutton')[0];
  const coverage = () => screen.getAllByRole('spinbutton')[1];

  test.each([['Put into effect', 'onSettingsChange'], ['Keep as draft', 'onSaveDraft']])('%s leaves edits made meanwhile', async (button, handler) => {
    const saving = later();
    const page = render(<RulesForm settings={start} onSettingsChange={vi.fn()} onSaveDraft={vi.fn()} {...{ [handler]: () => saving.promise }} />);
    type(reviews(), '7');
    type(coverage(), '8');
    fireEvent.click(screen.getByText(button));
    type(reviews(), '9'); // the same field again
    type(screen.getByDisplayValue('a'), 'newer');
    saving.give({}); await settle();
    expect(reviews().value).toBe('9');
    expect(screen.getByDisplayValue('newer')).toBeTruthy();
    expect(coverage().value).toBe('5'); // sent, so it follows the settings again
    page.unmount();
    render(<RulesForm settings={start} onSettingsChange={vi.fn()} onSaveDraft={vi.fn()} />);
    expect(reviews().value).toBe('9'); // and it is still there when the page is opened again
  });
});

describe('E5: an item on the phone', () => {
  const group = () => screen.getByTestId('mobile-item-sheet-group');
  /** The list shows the edit at once and takes it back when the server refuses it (hooks/useRoadmapItems.js). */
  function Page({ answer }) {
    const [item, setItem] = useState({ id: 'x', title: 'One', status: 'planned', group: 'core', confidence: 2 });
    const save = async (id, patch) => { const was = item; setItem({ ...item, ...patch }); if (!(await answer).ok) setItem(was); };
    return <><button onClick={() => setItem((now) => ({ ...now, status: 'review' }))}>elsewhere</button><ItemDetailSheet item={item} onSave={save} onClose={vi.fn()} /></>;
  }

  test('a refused edit stays in the field', async () => {
    const saving = later();
    render(<Page answer={saving.promise} />);
    type(group(), 'infra');
    fireEvent.click(screen.getByTestId('mobile-item-sheet-save')); await settle();
    expect(group().disabled).toBe(true);
    saving.give({ ok: false }); await settle();
    expect(group().value).toBe('infra');
    expect(screen.getByTestId('mobile-item-sheet-save').disabled).toBe(false);
  });

  test('a change from elsewhere shows and leaves the typed field alone', async () => {
    render(<Page />);
    type(group(), 'infra');
    fireEvent.click(screen.getByText('elsewhere'));
    expect(group().value).toBe('infra');
    expect(screen.getByTestId('mobile-item-sheet-status').value).toBe('review');
  });
});

describe('E7: sheets on the phone hold still while they send', () => {
  test('a gate decision', async () => {
    const sending = later(); const onClose = vi.fn();
    render(<GatePromptSheet gate={{ id: 'g' }} onResolve={() => sending.promise} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('mobile-gate-outcome-approve'));
    fireEvent.click(screen.getByTestId('mobile-gate-submit'));
    for (const id of ['mobile-gate-reason', 'mobile-gate-summary', 'mobile-gate-outcome-kill']) expect(screen.getByTestId(id).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('mobile-gate-sheet'));
    expect(onClose).not.toHaveBeenCalled();
    sending.give({}); await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('a new item', async () => {
    const sending = later(); const onClose = vi.fn();
    render(<CreateItemSheet open onCreate={() => sending.promise} onClose={onClose} />);
    type(screen.getByTestId('mobile-create-title'), 'One');
    fireEvent.click(screen.getByTestId('mobile-create-submit'));
    for (const id of ['title', 'desc', 'group', 'status', 'confidence']) expect(screen.getByTestId(`mobile-create-${id}`).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('mobile-create-sheet'));
    expect(onClose).not.toHaveBeenCalled();
    sending.give({}); await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
