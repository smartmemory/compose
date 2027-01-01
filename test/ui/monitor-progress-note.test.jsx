import React from 'react';
import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HandoffDetail, keyOf } from '../../src/overview/Handoffs.jsx';
import { isProgressNote, ProgressNote, recordedNote } from '../../src/overview/ProgressNote.jsx';
import { setRemoteMode, isRemoteMode } from '../../src/lib/wsUrl.js';

const subject = { workspace: 'test_monitor', project: 'docs', work: 'fix-download' };
const attempt = { assignment: 'review', revision: 2, attempt: 'review-2' };
const event = { op: 'progress', actor: 'Jo', at: '2026-12-11T01:00:00Z', attempt,
  evidence: 'notes/Current work.md', progressVersion: 'a'.repeat(64) };
const open = () => screen.queryByRole('button', { name: 'Read progress note' });

it('limits the file viewer to a versioned local text note cited by a progress event', () => {
  for (const evidence of ['note.txt', 'notes/read me.MD', 'work/written.markdown']) {
    expect(isProgressNote({ ...event, evidence })).toBe(true);
  }
  for (const evidence of ['notes', null, 'report.html', 'file.json', '.private/note.md', 'a/../b.txt',
    '/abs/report.md', 'notes//copy.txt', 'work\\report.md', 'https://example.org/note.md', 'first\nsecond.txt']) {
    expect(isProgressNote({ ...event, evidence })).toBe(false);
  }
  expect(isProgressNote({ ...event, op: 'inspect' })).toBe(false);
  expect(isProgressNote({ ...event, progressVersion: 'unsupported' })).toBe(false);
  expect(isProgressNote({ ...event, progressVersion: undefined })).toBe(false);
});

it('never exposes the body of a changed, incomplete or differently named file', () => {
  const data = { path: event.evidence, version: event.progressVersion, content: 'Saved text' };
  expect(recordedNote({}, event)).toEqual({});
  expect(recordedNote({ data }, event)).toEqual({ text: data.content });
  expect(recordedNote({ data: { ...data, content: '' } }, event)).toEqual({ text: '' });
  for (const result of [{ error: 'read failed' }, { none: true }, { data: null },
    { data: { ...data, content: 9 } }, { data: { ...data, path: 'notes/other.md' } },
    { data: { ...data, version: '' } }]) {
    expect(recordedNote(result, event)).toEqual({ issue: 'This note is unavailable.' });
  }
  const changed = recordedNote({ data: { ...data, version: 'b'.repeat(64) } }, event);
  expect(changed.issue).toMatch(/changed/);
  expect(changed).not.toHaveProperty('text');
});

it('keeps stale, remote and out-of-workspace references closed', () => {
  const note = (workspace, stale = false) => <ProgressNote subject={subject} event={event} handoffs={{ workspace, stale }} />;
  const { rerender } = render(note(subject.workspace));
  expect(open()?.getAttribute('aria-expanded')).toBe('false');
  rerender(note('another_workspace'));
  expect(open()).toBeNull();
  rerender(note(subject.workspace, true));
  expect(open()).toBeNull();
  expect(screen.getByText(/Refresh the handoff/)).toBeTruthy();
  const wasRemote = isRemoteMode();
  try {
    setRemoteMode(true);
    rerender(note(subject.workspace));
    expect(open()).toBeNull();
  } finally { setRemoteMode(wasRemote); }
});

it('uses the latest progress on only the selected attempt and never falls back to an older note', () => {
  const previous = { ...event, attempt: { ...attempt, revision: 1 }, evidence: 'other.md' };
  const report = history => {
    const item = { title: 'Check download', state: 'active', subject, attempt, asOf: event.at, history };
    return <HandoffDetail id={keyOf(item)} handoffs={{ items: [item], workspace: subject.workspace, asOf: event.at }} />;
  };
  const { rerender } = render(report([previous, { ...event, op: 'accept' }]));
  expect(open()).toBeNull();
  rerender(report([previous, event]));
  expect(open()).toBeTruthy();
  expect(screen.getByText(/Last progress ·/).textContent).toContain(event.evidence);
  rerender(report([previous, event, { ...event, progressVersion: null, evidence: 'later.md' }]));
  expect(open()).toBeNull();
  expect(screen.getByText(/Last progress ·/).textContent).toContain('later.md');
});
