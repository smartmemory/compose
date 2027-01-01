/** The pinned Stratum UI owns the toolbar. Compose owns filenames, versions and drafts. */
import { buildExport, parseImport } from '@smartmemory/stratum-ui/builder';
import YAML from 'yaml';
import { docText, freshDoc, isEdited } from './builderMemory.js';

// The pinned 2.0.0 toolbar has no document-change callback. Record the
// control identities at mount, before translation changes their visible labels.
// Unknown toolbar controls cannot clear the document behind the host's back.
export function builderToolbar(root) {
  const toolbar = root?.querySelector('[data-testid="flow-builder"]')?.firstElementChild;
  const buttons = [...(toolbar?.querySelectorAll('button') ?? [])];
  const actions = new Map();
  if (toolbar?.querySelector('[data-testid="flow-name"]') && buttons.length === 5) {
    const [create, validate, plan, paste, download] = buttons;
    if (validate.hasAttribute('title') && plan.hasAttribute('title') &&
        paste.querySelector('[aria-hidden="true"]') && download.querySelector('[aria-hidden="true"]')) {
      actions.set(create, 'new');
      actions.set(paste, 'import');
      for (const control of [validate, plan, download]) actions.set(control, 'other');
    }
  }
  return actions;
}

export function captureBuilderAction(event, { actions, canReplace, replace, unavailable }) {
  const button = event.target.closest?.('button');
  const builder = button?.closest('[data-testid="flow-builder"]');
  if (!builder || button.closest('[role="dialog"]')) return;
  const action = actions?.get(button);
  if (action === 'other' || (!action && !builder.firstElementChild?.contains(button))) return;
  const allowed = action && canReplace();
  if (action === 'import' && allowed) return;
  event.preventDefault();
  event.stopPropagation();
  if (!action) unavailable();
  else if (allowed) replace(freshDoc(), false);
}

// Import calls this reader on submission. Verify the same shape the builder accepts
// before touching any state. Return malformed shapes unchanged for its detailed error.
export function readWorkflowText(text, replace) {
  const input = YAML.parse(text);
  let doc;
  try { doc = buildExport(parseImport(input)); } catch { return input; }
  if (!replace(doc, true)) throw new ReplaceRefused('Finish the current edit before importing a workflow. Nothing was imported.');
  return input;
}

class ReplaceRefused extends Error {}

// The builder's Import dialog words every reader error as bad YAML or JSON. It
// shows an error's own message only when reading the document fails, so a
// refusal is handed over as a document that fails with it.
export function importReader(replace) {
  return (text) => {
    try { return readWorkflowText(text, replace); }
    catch (error) {
      if (!(error instanceof ReplaceRefused)) throw error;
      return { get spec() { throw error; } };
    }
  };
}

// The handle blurs the focused field, but React can draw its validation
// notice later. Read the typed text itself. The free-form instruction and
// Import dialog are not JSON fields. No document bytes are modified here.
export function unfinishedFields(root) {
  const inputs = root?.querySelectorAll('textarea[aria-label^="field "]:not([aria-label="field do"]),textarea[aria-label="step json"]') ?? [];
  const fields = [];
  for (const input of inputs) {
    if (!input.value.trim()) continue;
    try { JSON.parse(input.value); }
    catch {
      const flow = root.querySelector('[data-testid="flow-name"]');
      fields.push({ flow: flow?.value ?? flow?.textContent, step: root.querySelector('[aria-label="field id"]')?.value,
        label: input.getAttribute('aria-label'), text: input.value });
    }
  }
  return fields;
}

export const hasInvalidDraft = root => unfinishedFields(root).length > 0;

// Only restore into the same document's exact flow, step and field. Another
// workflow may use the same names, so each item carries its document's token.
// The builder keeps raw field text in React, separate from getDocument().
export function restoreFields(root, pending, owner) {
  if (!pending?.length) return [];
  const flow = root.querySelector('[data-testid="flow-name"]');
  const step = root.querySelector('[aria-label="field id"]')?.value;
  return pending.filter(item => {
    if (item.document !== owner || item.flow !== (flow?.value ?? flow?.textContent) || item.step !== step) return true;
    const input = [...root.querySelectorAll('textarea')].find(el => el.getAttribute('aria-label') === item.label);
    if (!input) return true;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(input, item.text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const details = input.closest('details');
    if (details) details.open = true;
    return false;
  });
}

export function remainingDrafts({ drafts, name, source, document }, doc, clean, restored, saving) {
  const rest = drafts.filter(item => item !== restored);
  if (saving || isEdited(doc, clean) || (name && name !== source?.name)) {
    rest.push({ doc, name, source, document, clean: clean ?? docText(freshDoc()), ...saving });
  }
  return rest;
}

// A response belongs to the exact edit sent, even if New or Import intervened.
// Keep its version with that draft only. A newer unsent edit remains dirty.
// The name may have changed during the save: the file, its version and any
// "saved" or "could not confirm" label belong to the name sent (`sentAs`).
// A name typed since then is unsaved work too, even when the workflow is not.
export function settleDrafts(drafts, token, sent, result) {
  return drafts.map(draft => {
    if (draft.saving !== token) return draft;
    const { saving, sentAs, ...rest } = draft;
    if (!result?.ok) return { ...rest, failed: sentAs };
    const clean = docText(sent);
    const source = result.version
      ? { name: sentAs, version: result.version, workflowVersion: result.workflowVersion }
      : draft.source;
    const saved = !isEdited(draft.doc, clean) && (!draft.name || draft.name === sentAs);
    return { ...rest, name: saved ? sentAs : draft.name, source, clean, saved };
  });
}
