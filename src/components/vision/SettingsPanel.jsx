import React, { useCallback, useState, useEffect } from 'react';
import { LIFECYCLE_PHASE_LABELS } from './constants.js';
import { useConfirm } from '@/components/ui/DialogProvider.jsx';
import { VIEW_KEYS, VIEW_LABELS, DEFAULT_VIEW } from '../../../lib/view-keys.js';

const POLICY_PHASES = [
  'explore_design', 'prd', 'architecture', 'blueprint', 'verification',
  'plan', 'execute', 'report', 'docs', 'ship',
];
const POLICY_MODES = ['gate', 'flag', 'skip'];
const THEMES = ['light', 'dark', 'system'];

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
    `Iteration limits: review ${iterations.review?.maxIterations ?? 10}, coverage ${iterations.coverage?.maxIterations ?? 15}`,
    `Agent models: ${Object.entries(models).map(([key, model]) => `${key} ${model}`).join(', ')}`,
    `Appearance: theme ${ui.theme || 'system'}, first view ${VIEW_LABELS[ui.defaultView] || ui.defaultView || DEFAULT_VIEW}, and saved layout choices`,
    `Capability enforcement: ${capabilities.enforcement || 'log'}`,
    `Quality score: ${health.gate_threshold == null ? 'no lowest score' : `lowest score ${health.gate_threshold}`}, and its weights`,
    `Thinking: ${thinking.mode || 'tier'}, effort ${thinking.effort ?? 'by model'}`,
  ];
}

function Section({ title, children }) {
  return (
    <div className="mb-6">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">{title}</h3>
      {children}
    </div>
  );
}

function FieldRow({ label, children }) {
  return (
    <div className="flex items-center justify-between py-1.5 px-1">
      <label className="text-sm text-foreground">{label}</label>
      {children}
    </div>
  );
}

function ModelInput({ value: propValue, className, onCommit }) {
  const [local, setLocal] = useState(propValue || '');
  useEffect(() => { setLocal(propValue || ''); }, [propValue]);
  return (
    <input
      type="text"
      className={className}
      value={local}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => { if (local.trim() && local.trim() !== propValue) onCommit(local.trim()); }}
    />
  );
}

// `views`: the view keys reachable by clicks (App computes it with reachableViews); VIEW_KEYS when omitted.
export default function SettingsPanel({ settings, onSettingsChange, onReset, views }) {
  const viewOptions = views || VIEW_KEYS;
  const confirm = useConfirm(); // COMP-COCKPIT-1: in-app confirm (was window.confirm)
  const handlePolicy = useCallback((phase, value) => {
    const mode = value === 'null' ? null : value;
    onSettingsChange({ policies: { [phase]: mode } });
  }, [onSettingsChange]);

  const handleIteration = useCallback((type, value) => {
    const n = parseInt(value, 10);
    if (n >= 1 && n <= 100) {
      onSettingsChange({ iterations: { [type]: { maxIterations: n } } });
    }
  }, [onSettingsChange]);

  const handleModel = useCallback((key, value) => {
    if (value.trim()) {
      onSettingsChange({ models: { [key]: value.trim() } });
    }
  }, [onSettingsChange]);

  const handleTheme = useCallback((value) => {
    onSettingsChange({ ui: { theme: value } });
    // Apply to DOM immediately
    if (value === 'system') {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.classList.toggle('dark', prefersDark);
      localStorage.removeItem('compose:theme');
    } else {
      document.documentElement.classList.toggle('dark', value === 'dark');
      localStorage.setItem('compose:theme', value);
    }
  }, [onSettingsChange]);

  const handleDefaultView = useCallback((value) => {
    onSettingsChange({ ui: { defaultView: value } });
  }, [onSettingsChange]);

  const handleEnforcement = useCallback((value) => {
    onSettingsChange({ capabilities: { enforcement: value } });
  }, [onSettingsChange]);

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

  // COMP-UI-AUDIT-FIXES-1 (F12): the early return sits after every hook. It used to sit above
  // the useCallbacks, so a first render with settings=null and a later one with settings
  // ran a different number of hooks and React threw ("Rendered more hooks than during the previous render").
  if (!settings) {
    return <div className="p-6 text-sm text-muted-foreground">Loading settings...</div>;
  }

  const selectClass = "h-7 text-xs rounded-md border border-input bg-background px-2 py-1";
  const inputClass = "h-7 text-xs rounded-md border border-input bg-background px-2 py-1 w-24";

  return (
    <div className="flex-1 overflow-auto p-6 max-w-2xl">
      <h2 className="text-lg font-semibold mb-4">Settings</h2>
      {settings.unreadable && (
        <p role="alert" className="mb-4 rounded-md border border-destructive/50 p-3 text-sm text-destructive">{settings.unreadable}</p>
      )}
      {/* Nothing can be saved over a damaged file, so nothing can be changed here either. */}
      <fieldset disabled={Boolean(settings.unreadable)} className={settings.unreadable ? 'min-w-0 opacity-60' : 'min-w-0'}>

      <Section title="Phase Policies">
        <p className="mb-3 text-xs text-muted-foreground">
          Phase defaults and project overrides are shown separately from the build policy for a matching step ID.
          Check the run for its actual decision. A workflow can use a different step ID or decide from step output.
        </p>
        {POLICY_PHASES.map(phase => (
          <FieldRow key={phase} label={LIFECYCLE_PHASE_LABELS[phase] || phase}>
            <div className="text-right">
              <select
                aria-label={(LIFECYCLE_PHASE_LABELS[phase] || phase) + ' policy'}
                className={selectClass}
                value={settings.policies[phase] ?? 'null'}
                onChange={(e) => handlePolicy(phase, e.target.value)}
              >
                {(phase === 'explore_design' || settings.policies[phase] == null) && <option value="null">No policy set</option>}
                {POLICY_MODES.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
              {settings.policySources?.[phase] && <div className="text-xs text-muted-foreground">
                {settings.policySources[phase].inherited ? 'Default' : 'Project override'}
                {' · '}Matching step: {settings.policySources[phase].stepMode}
              </div>}
            </div>
          </FieldRow>
        ))}
      </Section>

      <Section title="Iteration Limits">
        <FieldRow label="Review max iterations">
          <input
            type="number"
            className={inputClass}
            min={1} max={100}
            value={settings.iterations?.review?.maxIterations ?? 10}
            onChange={(e) => handleIteration('review', e.target.value)}
          />
        </FieldRow>
        <FieldRow label="Coverage max iterations">
          <input
            type="number"
            className={inputClass}
            min={1} max={100}
            value={settings.iterations?.coverage?.maxIterations ?? 15}
            onChange={(e) => handleIteration('coverage', e.target.value)}
          />
        </FieldRow>
      </Section>

      <Section title="Agent Models">
        {['interactive', 'agentRun', 'summarizer'].map(key => (
          <FieldRow key={key} label={key}>
            <ModelInput
              key={key}
              className={inputClass + " w-48"}
              value={settings.models?.[key] || ''}
              onCommit={(val) => handleModel(key, val)}
            />
          </FieldRow>
        ))}
      </Section>

      <Section title="Appearance">
        <FieldRow label="Theme">
          <select
            className={selectClass}
            value={settings.ui?.theme || 'system'}
            onChange={(e) => handleTheme(e.target.value)}
          >
            {THEMES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </FieldRow>
        <FieldRow label="Default view">
          <select
            className={selectClass}
            value={viewOptions.includes(settings.ui?.defaultView) ? settings.ui.defaultView : DEFAULT_VIEW}
            onChange={(e) => handleDefaultView(e.target.value)}
          >
            {viewOptions.map(v => <option key={v} value={v}>{VIEW_LABELS[v] || v}</option>)}
          </select>
        </FieldRow>
      </Section>

      <Section title="Capability Enforcement">
        <div className="space-y-2 px-1">
          {[
            { value: 'log',   label: 'Log (default)' },
            { value: 'block', label: 'Block' },
          ].map(({ value, label }) => (
            <label key={value} className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="enforcement"
                value={value}
                checked={(settings.capabilities?.enforcement ?? 'log') === value}
                onChange={() => handleEnforcement(value)}
                className="accent-accent"
              />
              <span className="text-sm text-foreground">{label}</span>
            </label>
          ))}
          <p className="text-[11px] text-muted-foreground pt-1">
            Block stops the build on disallowed tool use; Log records but continues.
          </p>
        </div>
      </Section>

      <button
        onClick={handleReset}
        className="text-xs text-destructive hover:underline mt-2"
      >
        Reset to Defaults
      </button>
      </fieldset>
    </div>
  );
}
