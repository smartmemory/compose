/** The page shows only the results a text can be proved to have, in both places that read the lesson history. */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { WorkspaceLessons } from '../../src/components/cockpit/process/LessonHistory.jsx';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';

const text = (revisionId, applied) => ({ revisionId: revisionId.repeat(64), clusterId: 'c'.repeat(64), flow: 'plan_work', steps: ['plan'],
  at: applied, claim: 'It failed', guidance: 'Check ' + revisionId, applied: [{ at: applied }], activeReceipt: null, origins: [] });
const offer = (revisionId, offeredAt) => ({ revisionId: revisionId.repeat(64), clusterId: 'c'.repeat(64), runId: 'run-1', stepId: 'plan', offeredAt,
  at: '2026-12-20T10:12:00Z', outcome: 'held', reportedUse: null });
const reading = { schema: 'stratum.lesson-evidence.v1', workspaceId: 'test-history', observedAt: '2026-12-20T11:00:00Z', issues: [], decisions: [],
  deliver: true, inline: false, revisions: [text('a', '2026-12-20T10:00:00Z'), text('b', '2026-12-20T10:10:00Z')],
  offers: [offer('a', '2026-12-20T10:09:00Z'), offer('b', '2026-12-20T10:11:00Z')] };

afterEach(() => { cleanup(); setWorkspaceId(null); vi.unstubAllGlobals(); });

it('does not credit the text that was replaced before the step succeeded, and says why', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(reading))));
  setWorkspaceId('test-history');
  render(<WorkspaceLessons name="Example" id="test-history" />);
  fireEvent.click(screen.getByText('Load lesson history'));
  const version = async (words) => within((await screen.findByText(words, {selector:'strong'})).closest('details'));
  const first = await version(/^Text \d · Check a/), second = await version(/^Text \d · Check b/);
  expect(first.getByText('Outcome unknown · 1')).toBeTruthy();
  expect(first.getByText(/not credited to this text/)).toBeTruthy();
  expect(second.getByText('Step succeeded · 1')).toBeTruthy();
  expect(second.queryByText(/not credited to this text/)).toBeNull();
});
