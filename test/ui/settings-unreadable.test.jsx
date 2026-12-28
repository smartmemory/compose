/** A11 F1: damaged settings: the page says so and offers nothing that cannot be saved. */
import React from 'react';
import { it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import SettingsPanel from '../../src/components/vision/SettingsPanel.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';

const page = (settings) => render(<DialogProvider><SettingsPanel settings={{ policies: {}, ...settings }} onSettingsChange={() => {}} onReset={() => {}} /></DialogProvider>);

it('names the damaged file and holds every control', () => {
  page({ unreadable: 'The saved settings cannot be read. Repair the file.' });
  expect(screen.getByRole('alert').textContent).toContain('Repair the file');
  for (const control of [...screen.getAllByRole('combobox'), ...screen.getAllByRole('spinbutton'), screen.getByText('Reset to Defaults')]) expect(control.matches(':disabled')).toBe(true);
});

it('says nothing when the settings are readable', () => {
  page({});
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Reset to Defaults').matches(':disabled')).toBe(false);
});
