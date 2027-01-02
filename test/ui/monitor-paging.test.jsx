// How many records one page of a Monitor list holds, in the popup and in Command center.
import React from 'react';
import { expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { WorkList } from '../../src/overview/monitor/ProjectRecords.jsx';

const group = { key: 'atlas', product: 'Atlas', project: 'Atlas' };
const entries = Array.from({ length: 30 }, (_, i) => ({ group, row: {
  key: 'job-' + i, status: 'ready', latest: Date.parse('2026-12-31T10:00:00Z'), events: [], unit: { id: 'JOB-' + i, title: 'Task ' + i },
} }));
const rows = () => document.querySelectorAll('button.pm-row').length;
const place = () => document.querySelector('.pm-pages').textContent;

test('the records popup shows twelve rows per page', () => {
  render(<WorkList entries={entries} inspect={() => {}} />);
  expect(rows()).toBe(12);
  expect(place()).toContain('1–12 of 30');
  fireEvent.click(screen.getByLabelText('Next items'));
  fireEvent.click(screen.getByLabelText('Next items'));
  expect(place()).toContain('25–30 of 30');
  expect(rows()).toBe(6);
});

test('the Command center table keeps eight rows per page', () => {
  render(<WorkList table entries={entries} inspect={() => {}} />);
  expect(rows()).toBe(8);
  expect(place()).toContain('1–8 of 30');
});
