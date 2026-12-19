import React from 'react';
import { afterEach, it, expect } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QuotaDetail } from '../../src/components/roadmap/reader/QuotaDetail.jsx';
import { seatRows } from '../../server/usage-routes.js';
import { seatOf } from '../../lib/efforts-sources.js';

afterEach(cleanup);

it('shows the age of each actual window and keeps an old reading distinct from missing quota', () => {
  const generated_at = Date.now() / 1000;
  const bars = seatRows({
    generated_at,
    accounts: [
      {
        id: 'alpha',
        status: 'ok',
        windows: {
          '5h': { used_pct: 31, source_age_s: 1320, status: 'ok', resets_at: generated_at + 8000 },
          '7d': { used_pct: 48, source_age_s: 55, status: 'ok', idle: true, resets_at: generated_at + 12000 },
        },
      },
      { id: 'beta', status: 'missing', windows: {} },
      { id: 'skip', retired: true },
    ],
  }).map(seatOf);
  render(<QuotaDetail bars={bars} />);
  fireEvent.click(screen.getByText('Seat allowances · 2 listed'));
  expect(screen.getByRole('meter', { name: '5h remaining' }).value).toBe(69);
  expect(screen.getByRole('meter', { name: '7d remaining' }).value).toBe(52);
  expect(screen.getByText(/Last known · stale/)).toBeTruthy();
  expect(screen.getAllByText(/^Resets /)).toHaveLength(1);
  expect(screen.getByText('Idle')).toBeTruthy();
  expect(screen.getAllByText('Unavailable')).toHaveLength(2);
  expect(screen.getByText('Retired · skip')).toBeTruthy();
});

it('keeps both readings and shows why the numbers cannot confirm capacity', () => {
  const generated_at = Date.now() / 1000;
  const bars = seatRows({
    generated_at,
    accounts: [
      {
        id: 'alpha',
        status: 'ok',
        windows: {
          '5h': {
            source: 'poll',
            source_age_s: 10,
            used_pct: 20,
            resets_at: generated_at + 100,
            stream: { used_pct: 95, source: 'job-stream', reading_ts: generated_at - 3, resets_at: generated_at + 100 },
          },
          '7d': { source_age_s: -2, used_pct: 10, resets_at: generated_at + 250 },
        },
      },
    ],
  }).map(seatOf);
  render(<QuotaDetail bars={bars} />);
  fireEvent.click(screen.getByText('Seat allowances · 1 listed'));
  expect(screen.getByText('poll')).toBeTruthy();
  expect(screen.getByRole('meter', { name: '5h remaining' }).value).toBe(80);
  expect(screen.getByText(/job-stream · 5% left/)).toBeTruthy();
  expect(screen.getByText(/Last known · conflicting readings/)).toBeTruthy();
  expect(screen.getByText(/Last known · clock skew/)).toBeTruthy();
});
