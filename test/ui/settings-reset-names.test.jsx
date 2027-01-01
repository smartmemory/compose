/** A13-F6: the reset question names what goes, the policies of this project too. */
import React from 'react';
import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SettingsPanel from '../../src/components/vision/SettingsPanel.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';

const ask = async (settings) => {
  const view = render(<DialogProvider><SettingsPanel settings={settings} onSettingsChange={() => {}} onReset={() => {}} /></DialogProvider>);
  fireEvent.click(screen.getByText('Reset to Defaults'));
  const text = (await screen.findByRole('dialog')).textContent;
  view.unmount();
  return text;
};

it('names the stop at the feature limit only when it is in effect', async () => {
  const line = 'When a feature reaches its limit: Start no new step goes back to Warn and go on';
  expect(await ask({ budget: { at_ceiling: 'stop' } })).toContain(line);
  expect(await ask({ budget: { at_ceiling: 'warn' } })).not.toContain('reaches its limit');
});

it('names the changed policies and the other settings before anything is reset', async () => {
  const onReset = vi.fn();
  const settings = {
    policies: { blueprint: 'gate', plan: 'flag' },
    policySources: { blueprint: { inherited: false }, plan: { inherited: true } },
    iterations: { review: { maxIterations: 3 }, coverage: { maxIterations: 15 } },
    models: { interactive: 'model-a' },
    ui: { theme: 'dark', defaultView: 'first' },
    capabilities: { enforcement: 'block' },
  };
  render(<DialogProvider><SettingsPanel settings={settings} onSettingsChange={() => {}} onReset={onReset} /></DialogProvider>);
  fireEvent.click(screen.getByText('Reset to Defaults'));
  const text = (await screen.findByRole('dialog')).textContent;
  expect(text).toMatch(/Phase policies of this project: Blueprint \(gate\)/);
  expect(text).not.toMatch(/Plan \(/);
  for (const part of ['review 3', 'model-a', 'theme dark', 'enforcement: block', 'cannot be undone']) expect(text).toContain(part);
  expect(onReset).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Cancel'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(onReset).not.toHaveBeenCalled();
});
