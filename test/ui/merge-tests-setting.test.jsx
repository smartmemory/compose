/** The project exception must be a visible choice next to the final approval. */
import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import RulesForm from '../../src/components/settings/RulesForm.jsx';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';

afterEach(() => { cleanup(); localStorage.clear(); setWorkspaceId(null); });

it('shows the test command, time limit and safe default before an exception can be put into effect', () => {
  setWorkspaceId('test-no-tests-setting');
  const settings = { revision: 'r', delivery: { tests: 'required' }, mergeCheck: { command: 'npm test', timeoutSeconds: 120 } };
  render(<RulesForm settings={settings} />);
  const field = screen.getByRole('combobox', { name: /tests before merge/i });
  expect(field.value).toBe('required');
  expect(screen.getByText(/npm test.*120 seconds/i)).toBeTruthy();
  fireEvent.change(field, { target: { value: 'no-tests' } });
  expect(field.value).toBe('no-tests');
  expect(screen.getByText(/this project has no tests/i)).toBeTruthy();
  expect(settings.delivery.tests).toBe('required');
});
