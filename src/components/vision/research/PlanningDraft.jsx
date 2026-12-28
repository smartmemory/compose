import React, { useId, useState } from 'react';
import { button, field, Form } from '../../shared/RecordDiscussions.jsx';
import { DRAFTS } from './useResearch.js';

/**
 * PlanningDraft: what an idea would become in the plan, written and edited before anything is planned (COMP-ROOM-IDEAS,
 * row R03). Saving it changes no idea and no roadmap.
 *
 * 1. The parts that are lists: Alternatives, EvidenceFields
 * 2. The form: DraftForm
 * 3. Starting one from an idea: startOf, StartDraft
 */
const FIELDS = {
  title: { label: 'Title', required: true, max: 200 },
  outcome: { label: 'Expected outcome', max: 2000, rows: 2 },
  rationale: { label: 'Why this', max: 4000, rows: 3 },
  uncertainty: { label: 'What is still uncertain', max: 4000, rows: 3 },
  check: { label: 'How to check that it worked', max: 2000, rows: 2 },
  by: { label: 'Your name (optional)', max: 60 },
};
const NAMES = ['title', 'outcome', 'rationale', 'uncertainty', 'check', 'by'];
export const labelOf = (name) => FIELDS[name].label;

// ---- 1. The parts that are lists ---------------------------------------------------------------------------------------------
const changeAt = (set, index, next) => set((was) => (next === null ? was.filter((_, n) => n !== index) : was.map((old, n) => (n === index ? next : old))));

function Alternatives({ at, rows, setRows, busy }) {
  return <fieldset className="space-y-2" disabled={busy}><legend className="font-medium">Other options</legend>
    {rows.map((text, index) => <div key={index}>
      <label className="block" htmlFor={`${at}other${index}`}>Option {index + 1}
        <textarea id={`${at}other${index}`} rows={2} maxLength={2000} className={field} value={text} onChange={(event) => changeAt(setRows, index, event.target.value)} /></label>
      <button type="button" className={`${button} mt-1`} aria-label={`Remove option ${index + 1}`} onClick={() => changeAt(setRows, index, null)}>Remove</button></div>)}
    {rows.length < 8 && <button type="button" className={button} onClick={() => setRows((was) => [...was, ''])}>＋ Add an option</button>}
  </fieldset>;
}

function EvidenceFields({ at, rows, setRows, busy }) {
  return <fieldset className="space-y-2" disabled={busy}><legend className="font-medium">Evidence</legend>
    {rows.map((row, index) => <div key={index} className="space-y-1 rounded border border-border p-2">
      {[['title', 'Evidence', 300], ['shows', 'What it shows', 2000], ['limits', 'What it does not show', 1000]].map(([name, words, max]) => <label key={name} className="block" htmlFor={`${at}${name}${index}`}>
        {words}{name === 'title' && ` ${index + 1}`}
        <textarea id={`${at}${name}${index}`} rows={name === 'shows' ? 2 : 1} maxLength={max} required={name === 'shows'} className={field} value={row[name] ?? ''}
          onChange={(event) => changeAt(setRows, index, { ...row, [name]: event.target.value })} /></label>)}
      <button type="button" className={button} aria-label={`Remove evidence ${index + 1}`} onClick={() => changeAt(setRows, index, null)}>Remove</button></div>)}
    {rows.length < 30 && <button type="button" className={button} onClick={() => setRows((was) => [...was, { title: '', shows: '', limits: '', from: null }])}>＋ Add evidence</button>}
  </fieldset>;
}

// ---- 2. The form ---------------------------------------------------------------------------------------------------------------
/** `from` holds the texts the form starts with, `make` adds what the draft belongs to. */
export function DraftForm({ label, from, make, read, onClose }) {
  const at = useId();
  const [others, setOthers] = useState(from.alternatives);
  const [evidence, setEvidence] = useState(from.evidence);
  const initial = Object.fromEntries(NAMES.map((name) => [name, from[name] ?? '']).filter(([name]) => name !== 'by'));
  return <Form label={label} submit="Save draft" route={DRAFTS} fields={FIELDS} names={NAMES} initial={initial} read={read} onClose={onClose}
    after={(busy) => <><EvidenceFields at={at} rows={evidence} setRows={setEvidence} busy={busy} /><Alternatives at={at} rows={others} setRows={setOthers} busy={busy} />
      <p>Saving keeps this draft for discussion. The roadmap and the idea stay as they are.</p></>}
    make={(typed) => make({ ...typed, alternatives: others.map((text) => text.trim()).filter(Boolean), evidence })} />;
}

// ---- 3. Starting one from an idea ------------------------------------------------------------------------------------------------
/** What the question already says. The person reads and changes it before it is saved. */
export function startOf(idea, question, titles) {
  return {
    title: idea.title, outcome: '', check: '', rationale: question?.finding?.text ?? '',
    uncertainty: question ? question.unresolved.filter((row) => !row.answer).map((row) => row.text).join('\n') : idea.uncertainty ?? '',
    evidence: (question?.evidence ?? []).map((row) => ({ title: row.title ?? 'Own note', shows: row.shows, limits: row.limits ?? '', from: row.mark })),
    alternatives: (question?.ideas ?? []).filter((id) => id !== idea.id).map((id) => titles.get(id)).filter(Boolean).slice(0, 8),
  };
}

export function StartDraft({ idea, question, titles, read, onClose }) {
  return <DraftForm label="Preview for planning" from={startOf(idea, question, titles)} read={read} onClose={onClose}
    make={(content) => ({ action: 'start', idea: idea.id, question: question?.id ?? null, ...content })} />;
}
