// Shared pieces for the builder pane return tests: a real builder, no server.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { docText, freshDoc } from '../../src/components/cockpit/builderMemory.js';

export const linked = typeof __STRATUM_UI__ !== 'undefined' && __STRATUM_UI__;
export const button = name => screen.getByRole('button', { name });
export const field = name => screen.getByLabelText(name);
export const input = (el, value) => fireEvent.change(el, { target: { value } });
export const settle = () => act(async () => {});

export function saved(name = 'project', doc = freshDoc()) {
  const source = { name, version: name + '-disk', workflowVersion: name + '-workflow' };
  return { doc, name, source, clean: docText(doc) };
}

export function paste(text) {
  fireEvent.click(button('Import'));
  const dialog = within(screen.getByRole('dialog'));
  input(dialog.getByLabelText('import text'), text);
  return dialog;
}
