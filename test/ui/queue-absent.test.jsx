/**
 * queue-absent.test.jsx — A01-N9: a computer that never had Cadence or a fleet. The queue says so in plain words and the capacity page
 * names no reading it never had. One that is set up and cannot be read is still named. No network, no live store.
 */
import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { model } from '../../src/overview/model.js';
import { Capacity, Queue } from '../../src/overview/Capacity.jsx';

const data = (absent) => {
  const gone = { value: null, error: 'reader missing: gone', ...(absent && { absent: true }) };
  return model('demo', { sources: {}, efforts: [], waiting: [] }, { sources: { cadence: gone, sm_status: gone, stratum: { value: null, error: 'none' } } });
};
afterEach(cleanup);

it('never set up: said plainly, and no reading is called unknown', () => {
  render(<Queue data={data(true)} />);
  expect(document.body.textContent).toBe('No Cadence is set up on this computer, so there is no queue to show.');
  cleanup();
  render(<Capacity data={data(true)} go={() => {}} />);
  expect(document.body.textContent).toBe('CapacityNo seats or fleet are set up on this computer.');
});
it('only the seats, or only the fleet, set up: the page stays, without the part that never was', () => {
  render(<Capacity data={{ ...data(true), missing: ['seats'] }} go={() => {}} />);
  expect(document.body.textContent).toMatch(/Seat data unavailable/);
  expect(document.body.textContent).not.toMatch(/Cadence queue|Busy sessions|Open jobs|Jobs unavailable|Show diagnostics/);
});
it('set up and not readable: still named', () => {
  render(<Queue data={data(false)} />);
  expect(document.body.textContent).toMatch(/^Cadence queue unavailable/);
  cleanup();
  render(<Capacity data={data(false)} go={() => {}} />);
  expect(screen.getByTestId('overview-jobs-unavailable')).toBeTruthy();
  expect(document.body.textContent).toMatch(/Cadence queue.*Unknown/);
});
