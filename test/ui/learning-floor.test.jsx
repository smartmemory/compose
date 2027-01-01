/** COMP-V21-3: a baseline keeps the "Too few to compare" caution, counted after the exclusions. */
import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import SampleResults from '../../src/components/cockpit/process/SampleResults.jsx';

const row = (runId, offered, outcome = 'held') => ({ runId, at: '2026-12-20T12:00:00Z', outcome, offered, reportedUse: null });
const five = offered => [1, 2, 3, 4, 5].map(n => row((offered ? 'offered-' : 'other-') + n, offered));
const sample = { stepId: 'plan', minKnown: 5, rows: [...five(true), ...five(false)] };
const caution = () => screen.queryByText('Too few to compare.')?.parentElement.textContent ?? null;
const words = 'Too few to compare. Each side needs at least 5 runs with a known result.';

afterEach(cleanup);

it('says nothing while each side has enough known results', () => {
  render(<SampleResults sample={sample} exclusions={[]} />);
  expect(caution()).toBeNull();
});

it.each(['offered-1', 'other-1'])('cautions when excluding %s leaves that side short', runId => {
  const exclusions = [{ runId, reason: 'Test runner was offline.' }];
  const view = render(<SampleResults sample={sample} exclusions={[]} />);
  view.rerender(<SampleResults sample={sample} exclusions={exclusions} />);
  expect(caution()).toBe(words);
});

it('does not count an unknown result towards the floor', () => {
  const rows = [...five(true).slice(1), row('offered-1', true, 'unknown'), ...five(false)];
  render(<SampleResults sample={{ ...sample, rows }} exclusions={[]} />);
  expect(caution()).toBe(words);
});
