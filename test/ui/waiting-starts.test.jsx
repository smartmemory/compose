/** B-LQ (COMP-ROOM-PROJECT): the Day page lists the waiting starts with their project and filters by it. */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import WaitingStarts from '../../src/components/ribbon/WaitingStarts.jsx';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const row = (label, project, over = {}) => ({ label, mark: `${label}:1`, project, project_source: project ? 'start' : null, at: '2026-12-24T11:50:00Z', attempt: 0, retry_max: 3, frees_at: '2026-12-24T13:00:00Z', reason: 'The seat is full', ...over });
const QUEUE = { entries: [row('Access checker', 'Northwind'), row('Old start', null, { at: undefined, frees_at: null, attempt: undefined })], refused: [row('Mail import', 'Beacon', { attempt: 1, retry_max: undefined })] };
const names = () => screen.queryAllByTestId('waiting-start').map((n) => within(n).getByTestId('waiting-start-project').textContent);
afterEach(cleanup);

describe('Waiting starts', () => {
  it('each start says project, reason, next try and tries; what nobody recorded says unknown', () => {
    render(<WaitingStarts queue={QUEUE} now={NOW} />);
    const [a, b, c] = screen.getAllByTestId('waiting-start').map((n) => n.textContent);
    expect(a).toMatch(/Access checker.*Northwind.*Queued 10 min ago.*The seat is full.*Next try after.*Tried once, at most 3 retries/);
    expect(b).toMatch(/Project unknown.*Queued, time not recorded.*Next try: time unknown.*Tries so far unknown/);
    expect(c).toMatch(/Beacon.*Refused.*not tried again by itself.*Tried 2 times/);
    expect(document.body.textContent).not.toMatch(/ready/i);
  });
  it('the desktop Day page hands the time as text: the wait still reads in minutes', () => {
    render(<WaitingStarts queue={QUEUE} now="2026-12-24T20:00:00+08:00" />);
    const [a] = screen.getAllByTestId('waiting-start').map((n) => n.textContent);
    expect(a).toMatch(/Queued 10 min ago.*Next try after/);
    expect(document.body.textContent).not.toMatch(/NaN/);
  });
  it('filters by project, and an emptied project does not widen the list by itself', () => {
    const { rerender } = render(<WaitingStarts queue={QUEUE} now={NOW} />);
    const pick = screen.getByLabelText('Project of the waiting starts');
    fireEvent.change(pick, { target: { value: 'p:Beacon' } });
    expect(names()).toEqual(['Beacon']);
    expect(screen.getByText('Waiting starts (1 of 3)')).toBeTruthy();
    rerender(<WaitingStarts queue={{ entries: QUEUE.entries, refused: [] }} now={NOW} />);
    expect(names()).toEqual([]);
    expect(screen.getByText('No start of this project is queued or was refused.')).toBeTruthy();
    fireEvent.change(pick, { target: { value: 'unknown' } });
    expect(names()).toEqual(['Project unknown']);
  });
  it('an unread record is unknown, an empty one is empty, an old server draws nothing', () => {
    const { rerender, container } = render(<WaitingStarts queue={null} now={NOW} />);
    expect(container.textContent).toMatch(/unknown/);
    rerender(<WaitingStarts queue={{ entries: [], refused: [] }} now={NOW} />);
    expect(container.textContent).toMatch(/No start is queued or was refused/);
    rerender(<WaitingStarts now={NOW} />);
    expect(container.textContent).toBe('');
  });
});
