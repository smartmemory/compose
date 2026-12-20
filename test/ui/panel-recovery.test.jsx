import React from 'react';
import { expect, it } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import PanelErrorBoundary from '../../src/components/PanelErrorBoundary.jsx';

function Panel({ fail }) {
  if (fail) throw Error('Cannot render current reading');
  return <input aria-label="Local draft" />;
}

it('isolates a failed panel until retry or navigation and keeps healthy shared state', () => {
  const page = (view, fail) => <>
    <input aria-label="Search" defaultValue="keep this"/>
    <PanelErrorBoundary view={view}><Panel fail={fail}/></PanelErrorBoundary>
  </>;
  const { rerender, unmount } = render(page('cadence', true));
  expect(screen.getByRole('alert').textContent).toContain('Cannot render');
  const search = screen.getByLabelText('Search');
  rerender(page('cadence', false));
  fireEvent.click(screen.getByRole('button', {name:'Retry panel'}));
  fireEvent.change(screen.getByLabelText('Local draft'), {target:{value:'draft'}});
  rerender(page('stratum', false));
  expect(screen.getByLabelText('Local draft').value).toBe('draft');
  rerender(page('stratum', true));
  expect(screen.getByRole('alert')).toBeTruthy();
  rerender(page('cadence', false));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByLabelText('Local draft')).toBeTruthy();
  expect(screen.getByLabelText('Search')).toBe(search);
  unmount();
});
