import React from 'react';
import { it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { inspectIdeaSource } from '../../lib/fluid/idea-source.js';
import IdeaSourceReview from '../../src/components/shared/IdeaSourceReview.jsx';

afterEach(cleanup);

it('keeps headings distinct and compares a repeated ID outside its current section', () => {
  const review = inspectIdeaSource([
    '## Ideas',
    ...Array.from({ length: 21 }, (_, i) => '#### IDEA-' + (i + 1) + ' — Original ' + i),
    '## Promoted Ideas',
    '#### IDEA-2 + IDEA-99 — Combined',
  ].join('\n'));
  render(<IdeaSourceReview review={review} />);
  const button = name => screen.getByRole('button', { name });
  fireEvent.click(button('Next'));
  expect(screen.getByText(/21–22 of 22/)).toBeTruthy();
  fireEvent.click(button('Promoted Ideas (1)'));
  fireEvent.click(button('Compare IDEA-2'));
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(screen.getByText(/Line 3$/)).toBeTruthy();
  expect(screen.getByText(/Line 24$/)).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'IDEA-99' } });
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  fireEvent.click(button('Reset'));
  fireEvent.click(button('Repeated IDs'));
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
});
