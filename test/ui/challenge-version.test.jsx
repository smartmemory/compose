/** A pressure test names the wording it was made for, and an old question is marked after a change (F-08, F-09). */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: vi.fn() }));
import { wsFetch } from '../../src/lib/wsFetch.js';
import ChallengeModal from '../../src/components/vision/ChallengeModal.jsx';
import { itemRevision } from '../../lib/item-record.js';

const item = { id: 'i1', title: 'Show the cheapest offer', type: 'feature', status: 'planned', phase: 'design' };
const question = { id: 'q1', title: 'Is cheap right?', type: 'question', status: 'planned' };
const OLD = /earlier version of this item/;
const modal = (it, revision) => <ChallengeModal item={it} items={[it, question]} onUpdate={vi.fn()} onClose={vi.fn()}
  connections={[{ id: 'c1', type: 'contradicts', fromId: 'q1', toId: 'i1', revision }]} />;

beforeEach(() => { wsFetch.mockReset(); vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('marks a question after the item has changed, and not when only its status has', () => {
  const made = itemRevision(item);
  const { rerender } = render(modal(item, made));
  expect(screen.queryByText(OLD)).toBeNull();
  rerender(modal({ ...item, status: 'in_progress', updatedAt: 'later' }, made));
  expect(screen.queryByText(OLD)).toBeNull();
  rerender(modal({ ...item, description: 'Only in the north' }, made));
  screen.getByText(OLD);
  rerender(modal(item, undefined));
  screen.getByText(/Not recorded which version/);
});

it('the request names the wording, and a phase the board knows', async () => {
  wsFetch.mockResolvedValue({ ok: true, json: async () => ({ agentId: 'a1' }) });
  render(modal(item));
  await act(async () => { fireEvent.click(screen.getByText('Run Pressure Test')); });
  const { prompt } = JSON.parse(wsFetch.mock.calls[0][1].body);
  expect(prompt).toContain(`--revision ${itemRevision(item)}`);
  expect(prompt).toContain('--phase vision ');
});

it.each([
  ['wrote nothing', { ok: true, json: async () => ({ status: 'complete' }) }, /wrote no new question/],
  ['failed', { ok: true, json: async () => ({ status: 'failed', stderr: 'Error: Cannot find module' }) }, /stopped before it was done/],
  ['is not known any more', { ok: false, status: 404, json: async () => ({}) }, /stopped before it was done/],
])('an agent that %s is said in words, and the test can be run again', async (_, answer, words) => {
  wsFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ agentId: 'a1' }) }).mockResolvedValue(answer);
  render(modal(item));
  await act(async () => { fireEvent.click(screen.getByText('Run Pressure Test')); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
  screen.getByText(words);
  expect(document.body.textContent).not.toMatch(/Cannot find module/);
  screen.getByText('Run Pressure Test');
});
