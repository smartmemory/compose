/** launch-review.test.jsx (A07-X9): the preview names the computer and the limits before anything starts. */
import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import LaunchReview from '../../src/components/LaunchReview.jsx';

afterEach(cleanup);
const words = { briefSha256: 'a'.repeat(64), prerequisites: [], machine: 'desk-mac.local' };

it('names the computer, the places in use and what the launcher still checks', () => {
  render(<LaunchReview words={{ ...words, limits: { used: 1, max: 4, wave: { running: 2, max: 3 } } }} />);
  const said = screen.getByTestId('launch-where').textContent;
  expect(said).toContain('Runs on this computer (desk-mac.local).');
  expect(said).toContain('1 of 4 places for jobs is in use.');
  expect(said).toContain('2 of 3 places for wave steps are in use.');
  expect(said).toMatch(/launcher.*start/);
});

it('says no number it does not have, and nothing for a start that was made before', () => {
  render(<LaunchReview words={words} />);
  expect(screen.getByTestId('launch-where').textContent).not.toMatch(/places/);
  cleanup();
  render(<LaunchReview words={words} recorded />);
  expect(screen.queryByTestId('launch-where')).toBeNull();
});
