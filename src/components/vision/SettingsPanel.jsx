import React, { useCallback } from 'react';
import { LIFECYCLE_PHASE_LABELS } from './constants.js';
import { useConfirm } from '@/components/ui/DialogProvider.jsx';
import { Button } from '@/components/ui/button.jsx';
import DevinSection from '../settings/DevinSection.jsx';
import DisplayForm from '../settings/DisplayForm.jsx';
import RulesForm, { POLICY_PHASES } from '../settings/RulesForm.jsx';
import { CONTROL, Field, Section, settingName } from '../settings/settingsParts.jsx';
import { VIEW_KEYS, VIEW_LABELS, DEFAULT_VIEW } from '../../../lib/view-keys.js';
import { DISPLAY_DEFAULTS } from '../../../lib/settings-fields.js';

/**
 * SettingsPanel.jsx: the Settings page. How Compose looks (tried first), where it starts, the phones, and the rules and
 * defaults of the project (changed on the page first). Every value says for whom it is, where it comes from and what it affects.
 */

/** What a reset takes away, in the words of this page, with the values that go. */
export function resetLosses(settings) {
  const policies = POLICY_PHASES.filter(phase => settings.policySources?.[phase]?.inherited === false)
    .map(phase => `${LIFECYCLE_PHASE_LABELS[phase] || phase} (${settings.policies?.[phase] ?? 'no policy'})`);
  const steps = Object.entries(settings.governance?.phases ?? {}).filter(([, mode]) => mode)
    .map(([phase, mode]) => `${LIFECYCLE_PHASE_LABELS[phase] || phase} (${mode})`);
  const { iterations = {}, models = {}, ui = {}, capabilities = {}, health = {}, thinking = {} } = settings;
  return [
    policies.length ? `Phase policies of this project: ${policies.join(', ')}` : 'Phase policies: none is changed in this project',
    ...(steps.length ? [`Rules for build steps: ${steps.join(', ')}`] : []),
    ...(settings.delivery?.tests === 'no-tests' ? ['Automatic merges will require passing tests again.'] : []),
    ...(settings.budget?.at_ceiling === 'stop' ? ['When a feature reaches its limit: Start no new step goes back to Warn and go on'] : []),
    `Iteration limits: review ${iterations.review?.maxIterations ?? 10}, coverage ${iterations.coverage?.maxIterations ?? 15}`,
    `Agent models: ${Object.entries(models).map(([key, model]) => `${settingName('models.' + key).replace('Model for ', '')} ${model}`).join(', ')}`,
    `Appearance: theme ${ui.theme || 'system'}, density ${ui.density || DISPLAY_DEFAULTS.density}, text size ${ui.textSize ?? DISPLAY_DEFAULTS.textSize}, contrast ${ui.contrast || DISPLAY_DEFAULTS.contrast}, motion ${ui.motion || DISPLAY_DEFAULTS.motion}, first view ${VIEW_LABELS[ui.defaultView] || ui.defaultView || DEFAULT_VIEW}, and saved layout choices`,
    `Capability enforcement: ${capabilities.enforcement || 'log'}`,
    `Quality score: ${health.gate_threshold == null ? 'no lowest score' : `lowest score ${health.gate_threshold}`}, and its weights`,
    `Thinking: ${thinking.mode || 'tier'}, effort ${thinking.effort ?? 'by model'}`,
    ...(settings.draft ? ['The kept draft stays. It is not in effect.'] : []),
  ];
}

function StartField({ settings, views, onSettingsChange }) {
  const saved = settings.ui?.defaultView;
  return (
    <Section title="Start" scope="personal">
      <Field settings={settings} path="ui.defaultView">
        {(control) => (
          <select {...control} className={CONTROL} value={views.includes(saved) ? saved : DEFAULT_VIEW}
            onChange={(e) => onSettingsChange({ ui: { defaultView: e.target.value } })}>
            {views.map((view) => <option key={view} value={view}>{VIEW_LABELS[view] || view}</option>)}
          </select>
        )}
      </Field>
    </Section>
  );
}

function DevicesSection({ onPairDevice }) {
  return (
    <Section title="Device access">
      <p className="mb-2 text-xs text-muted-foreground">Phones are paired on their own. Nothing else on this page asks a phone for anything.</p>
      <Button size="sm" variant="outline" aria-haspopup="dialog" onClick={onPairDevice}>Pair phone</Button>
    </Section>
  );
}

// `views`: the view keys reachable by clicks (App computes it with reachableViews); VIEW_KEYS when omitted.
export default function SettingsPanel({
  settings, items, onSettingsChange, onReset, views, onSaveDraft, onApplyDraft, onDiscardDraft, onPairDevice,
}) {
  const confirm = useConfirm(); // COMP-COCKPIT-1: in-app confirm (was window.confirm)
  const handleReset = useCallback(async () => {
    const body = (
      <>
        <span className="block">These go back to the defaults for this project. This cannot be undone.</span>
        {resetLosses(settings ?? {}).map(line => <span key={line} className="mt-1 block break-words">{line}</span>)}
      </>
    );
    if (await confirm({ title: 'Reset all settings to defaults?', body, destructive: true })) {
      onReset();
    }
  }, [onReset, confirm, settings]);

  // COMP-UI-AUDIT-FIXES-1 (F12): the early return sits after every hook.
  if (!settings) {
    return <div className="p-6 text-sm text-muted-foreground">Loading settings...</div>;
  }

  return (
    <div className="flex-1 overflow-auto p-4 sm:p-6 max-w-3xl">
      <h2 className="text-lg font-semibold mb-4">Settings</h2>
      {settings.unreadable && (
        <p role="alert" className="mb-4 rounded-md border border-destructive/50 p-3 text-sm text-destructive">{settings.unreadable}</p>
      )}
      {/* Nothing can be saved over a damaged file, so nothing can be changed here either. */}
      <fieldset disabled={Boolean(settings.unreadable)} className={settings.unreadable ? 'min-w-0 opacity-60' : 'min-w-0'}>
        <DisplayForm settings={settings} items={items} onSettingsChange={onSettingsChange} />
        <StartField settings={settings} views={views || VIEW_KEYS} onSettingsChange={onSettingsChange} />
        {onPairDevice && <DevicesSection onPairDevice={onPairDevice} />}
        <RulesForm settings={settings} onSettingsChange={onSettingsChange}
          onSaveDraft={onSaveDraft} onApplyDraft={onApplyDraft} onDiscardDraft={onDiscardDraft} />
        <button type="button" onClick={handleReset} className="text-xs text-destructive hover:underline mt-2">Reset to Defaults</button>
      </fieldset>
      <div className="mt-7"><DevinSection /></div>
    </div>
  );
}
