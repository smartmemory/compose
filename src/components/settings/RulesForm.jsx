import React, { useMemo, useState } from 'react';
import { ITERATION_LIMIT, flattenSettings, mergePatches, patchFor, settingAffects, settingAt } from '../../../lib/settings-fields.js';
import { LIFECYCLE_PHASE_LABELS } from '../vision/constants.js';
import { draftSlot, dropDraft, readDraft, saveDraft, withoutSent } from '../../lib/formDraft.js';
import { getWorkspaceId } from '../../lib/wsFetch.js';
import RulesChanges from './RulesChanges.jsx';
import { CONTROL, Field, Section } from './settingsParts.jsx';
import useMovedUnder from './useMovedUnder.js';

/**
 * RulesForm.jsx: the rules and defaults of the project. A choice is first only a change on this page. It is put into effect,
 * kept as a draft that can be opened again, or thrown away (RulesChanges.jsx).
 */

// 1. What can be chosen

export const POLICY_PHASES = [
  'explore_design', 'prd', 'architecture', 'blueprint', 'verification',
  'plan', 'execute', 'report', 'docs', 'ship',
];
const POLICY_MODES = ['gate', 'flag', 'skip'];
const LIMITS = ['iterations.review.maxIterations', 'iterations.coverage.maxIterations'];
const MODELS = ['models.interactive', 'models.agentRun', 'models.summarizer'];
const ENFORCEMENT = [['log', 'Log'], ['block', 'Block']];
const AT_LIMIT = [['warn', 'Warn and go on'], ['stop', 'Start no new step']];
const MERGE_TESTS = [['required', 'Require passing tests'], ['no-tests', 'This project has no tests']];

const LIMIT_TEXT = `Use a whole number from ${ITERATION_LIMIT.min} to ${ITERATION_LIMIT.max}.`;
const EFFECTIVE_LIMITS = { 'iterations.review.maxIterations': 10, 'iterations.coverage.maxIterations': 15 };
const FALLBACKS = { 'capabilities.enforcement': 'log', 'budget.at_ceiling': 'warn', 'delivery.tests': 'required' };
const effectiveOf = (settings, path) => settingAt(settings, path) ?? EFFECTIVE_LIMITS[path] ?? FALLBACKS[path] ?? null;

/** What is wrong with a typed value, or null. */
export function problemOf(path, value) {
  if (LIMITS.includes(path)) {
    const number = Number(value);
    return String(value).trim() !== '' && Number.isInteger(number) && number >= ITERATION_LIMIT.min && number <= ITERATION_LIMIT.max ? null : LIMIT_TEXT;
  }
  if (MODELS.includes(path)) return String(value ?? '').trim() ? null : 'Enter the name of a model.';
  return null;
}
const cleaned = (path, value) => (LIMITS.includes(path) ? Number(value) : MODELS.includes(path) ? value.trim() : value);

// 2. The changes on the page

/** The kept draft with the edits of this page on top, compared with what is in effect. The edits stay when the page is left. */
function useChanges(settings) {
  const slot = draftSlot(getWorkspaceId(), 'rules');
  const [state, setState] = useState(() => ({ slot, edits: readDraft(slot) ?? {} }));
  const edits = state.slot === slot ? state.edits : readDraft(slot) ?? {};
  const keep = (next) => { saveDraft(slot, next, Object.keys(next)); setState({ slot, edits: next }); };
  const kept = useMemo(() => flattenSettings(settings.draft?.changes), [settings.draft]);
  const typed = { ...kept, ...edits };
  const problems = {};
  const changes = [];
  for (const [path, value] of Object.entries(typed)) {
    const problem = Object.hasOwn(edits, path) ? problemOf(path, value) : null;
    if (problem) { problems[path] = problem; continue; }
    const next = cleaned(path, value);
    const now = effectiveOf(settings, path);
    if (next !== now) changes.push({ path, now, next });
  }
  const moved = useMovedUnder(Object.keys(edits), (path) => effectiveOf(settings, path)).filter((path) => changes.some((change) => change.path === path));
  const edited = Object.keys(edits).some((path) => problems[path]
    || (cleaned(path, edits[path]) ?? null) !== (Object.hasOwn(kept, path) ? kept[path] : effectiveOf(settings, path)));
  return {
    changes, problems, edited, moved,
    patch: changes.reduce((all, { path, next }) => mergePatches(all, patchFor(path, next)), {}),
    valueOf: (path) => (Object.hasOwn(typed, path) ? typed[path] : effectiveOf(settings, path)),
    edit: (path, value) => keep({ ...edits, [path]: value }),
    clear: () => { dropDraft(slot); setState({ slot, edits: {} }); },
    /** To be called when `edits` are sent; what it answers clears them, and leaves what was edited since then. */
    sending: () => () => {
      const left = withoutSent(readDraft(slot), edits);
      saveDraft(slot, left, Object.keys(left));
      setState((now) => (now.slot === slot ? { slot, edits: withoutSent(now.edits, edits) } : now));
    },
  };
}

// 3. The fields

function PolicyField({ settings, phase, form }) {
  const path = `policies.${phase}`;
  const name = LIFECYCLE_PHASE_LABELS[phase] || phase;
  const source = settings.policySources?.[phase];
  const inEffect = effectiveOf(settings, path);
  return (
    <Field settings={settings} path={path} label={name} affects={false}
      origin={source ? (source.inherited ? 'Default' : `Project override, default is ${source.defaultMode ?? 'no policy'}`) : undefined}
      note={source ? `Matching step: ${source.stepMode}` : null}>
      {(control) => (
        <select {...control} aria-label={`${name} policy`} className={CONTROL} value={form.valueOf(path) ?? 'null'}
          onChange={(e) => form.edit(path, e.target.value === 'null' ? null : e.target.value)}>
          {(phase === 'explore_design' || inEffect === null) && <option value="null">No policy set</option>}
          {POLICY_MODES.map((mode) => <option key={mode} value={mode}>{mode}</option>)}
        </select>
      )}
    </Field>
  );
}

function LimitField({ settings, path, form }) {
  const problem = form.problems[path];
  return (
    <Field settings={settings} path={path} error={problem && `${problem} In effect: ${effectiveOf(settings, path)}.`}>
      {(control) => (
        <input {...control} type="number" inputMode="numeric" min={ITERATION_LIMIT.min} max={ITERATION_LIMIT.max} className={`${CONTROL} w-24`}
          value={form.valueOf(path)} onChange={(e) => form.edit(path, e.target.value)} />
      )}
    </Field>
  );
}

function ModelField({ settings, path, form }) {
  const value = form.valueOf(path) ?? '';
  const known = settings.modelChoices;
  const problem = form.problems[path];
  return (
    <Field settings={settings} path={path} error={problem && `${problem} In effect: ${effectiveOf(settings, path)}.`}
      note={known && !problem && !known.includes(value.trim()) ? 'Not in the list of models this Compose knows. An agent may refuse it.' : null}>
      {(control) => (
        <input {...control} type="text" list={known ? 'known-models' : undefined} className={`${CONTROL} w-full sm:w-56`}
          value={value} onChange={(e) => form.edit(path, e.target.value)} />
      )}
    </Field>
  );
}

function ChoiceField({ settings, path, form, label, note, choices }) {
  return (
    <Field settings={settings} path={path} label={label} note={note}>
      {(control) => (
        <select {...control} className={CONTROL} value={form.valueOf(path)} onChange={(e) => form.edit(path, e.target.value)}>
          {choices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      )}
    </Field>
  );
}

function mergeTestNote(check) {
  if (!check) return 'The project test command is unknown. Reload Settings to check it.';
  const command = check.unreadable ? 'Could not read the project test settings' : check.command || 'No test command found';
  return command + ' · ' + check.timeoutSeconds + ' seconds maximum. The exception applies only when Compose finds no tests.';
}

// 4. The form

export default function RulesForm({ settings, onSettingsChange, onSaveDraft, onApplyDraft, onDiscardDraft }) {
  const form = useChanges(settings);
  return (
    <>
      <Section title="Phase Policies" scope="rule">
        <p className="mb-2 text-xs text-muted-foreground">
          {settingAffects('policies.plan')} A gate waits for your decision, a flag records a warning, skip leaves the check out.
          A workflow can use another name for a step or decide from its result, so check the run for its actual decision.
        </p>
        {POLICY_PHASES.map((phase) => <PolicyField key={phase} settings={settings} phase={phase} form={form} />)}
        <ChoiceField settings={settings} path="delivery.tests" form={form} choices={MERGE_TESTS}
          label="Tests before merge" note={mergeTestNote(settings.mergeCheck)} />
      </Section>
      <Section title="Capability Enforcement" scope="rule">
        <ChoiceField settings={settings} path="capabilities.enforcement" form={form} choices={ENFORCEMENT}
          label="When an agent uses a tool it may not" note="Log records the use and goes on. Block stops the build." />
      </Section>
      <Section title="Budget of a feature" scope="rule">
        <ChoiceField settings={settings} path="budget.at_ceiling" form={form} choices={AT_LIMIT}
          label="When a feature reaches its limit" note="You set the limit on the feature itself. With the second choice what runs still ends, and you raise or remove the limit to go on." />
      </Section>
      <Section title="Iteration Limits" scope="project">
        {LIMITS.map((path) => <LimitField key={path} settings={settings} path={path} form={form} />)}
      </Section>
      <Section title="Agent Models" scope="project">
        {settings.modelChoices && <datalist id="known-models">{settings.modelChoices.map((name) => <option key={name} value={name} />)}</datalist>}
        {MODELS.map((path) => <ModelField key={path} settings={settings} path={path} form={form} />)}
      </Section>
      <RulesChanges settings={settings} form={form} onSettingsChange={onSettingsChange}
        onSaveDraft={onSaveDraft} onApplyDraft={onApplyDraft} onDiscardDraft={onDiscardDraft} />
    </>
  );
}
