// COMP-ROOM-IDEAS, row R03 · the planning drafts that came out of ideas: read, edit, put in the plan once, trace back.
import React, { useRef, useState } from 'react';
import { button, Form, signed } from '../../shared/RecordDiscussions.jsx';
import { ideaHref } from '../../vision/ideaLinks.js';
import { DraftForm, labelOf } from '../../vision/research/PlanningDraft.jsx';
import { Limits } from '../../vision/research/QuestionEvidence.jsx';
import { DRAFTS, questionHref, useResearch } from '../../vision/research/useResearch.js';
import { PlaceInPlan } from './PlaceInPlan.jsx';
import { ProposalDesk } from './ProposalDesk.jsx';
import { address } from './proposalApi.js';
import { useRoute } from './useReader.js';

/**
 * 1. Words
 * 2. What a draft says: Snapshot
 * 3. What a person can do with it: Edit, Aside
 * 4. In the plan: Placed
 * 5. One draft, the list: Draft, DraftList
 * 6. Where it stands: ResearchDrafts, DraftsWithoutPlan, FeatureOrigin
 */

// ---- 1. Words --------------------------------------------------------------------------------------------------------------
const STATE = { draft: 'Awaiting placement', placing: 'Not finished', placed: 'In plan', 'set-aside': 'Set aside' };
const DOT = { draft: 'PLANNED', placing: 'BLOCKED', placed: 'COMPLETE', 'set-aside': 'PARKED' };
const REASON = {
  reason: { label: 'Reason', required: true, max: 1000, rows: 2 },
  by: { label: 'Your name (optional)', max: 60 },
};
const State = ({ draft }) => <span className="rr-status" data-status={DOT[draft.state]}>{STATE[draft.state]}</span>;

// ---- 2. What a draft says ----------------------------------------------------------------------------------------------------
const Part = ({ title, children }) => <div><dt><small>{title}</small></dt><dd className="whitespace-pre-wrap">{children || 'Not written down'}</dd></div>;

function EvidenceRow({ workspace, question, row }) {
  return <li className="rr-inset space-y-1">
    <strong>{row.title || 'Source not named'}</strong>
    <p className="whitespace-pre-wrap">{row.shows}</p>
    <Limits text={row.limits} />
    {question && row.from && <a className="underline" href={`${questionHref(workspace, question.id)}&evidence=${encodeURIComponent(row.from)}`}>See it in the question</a>}
  </li>;
}

function Origin({ workspace, draft, question }) {
  return <div className="rr-line" data-origin>
    {question && <a className="underline" href={questionHref(workspace, question.id)}>Return to the question</a>}
    {draft.question && !question && <span>The question cannot be found any more.</span>}
    <a className="underline" href={ideaHref(workspace, draft.idea)}>Open the idea</a>
  </div>;
}

function Snapshot({ workspace, draft, question }) {
  return <>
    <dl className="grid gap-3">
      {draft.question && <Part title="Question">{question?.text ?? 'Unknown'}</Part>}
      <Part title={labelOf('outcome')}>{draft.outcome}</Part>
      <Part title={labelOf('rationale')}>{draft.rationale}</Part>
      <Part title={labelOf('uncertainty')}>{draft.uncertainty}</Part>
      <Part title={labelOf('check')}>{draft.check}</Part>
    </dl>
    <h3>Evidence</h3>
    {!draft.evidence.length && <p>No evidence is written down.</p>}
    <ul className="grid gap-2">{draft.evidence.map((row, index) => <EvidenceRow key={index} {...{ workspace, question, row }} />)}</ul>
    <h3>Other options</h3>
    {!draft.alternatives.length && <p>No other option is written down.</p>}
    <ul className="grid gap-2">{draft.alternatives.map((text, index) => <li key={index} className="rr-inset whitespace-pre-wrap">{text}</li>)}</ul>
  </>;
}

// ---- 3. What a person can do with it -------------------------------------------------------------------------------------------
function Edit({ draft, read, onClose }) {
  return <DraftForm label="Edit the draft" from={draft} read={read} onClose={onClose}
    make={(content) => ({ action: 'save', id: draft.id, of: draft.mark, ...content })} />;
}

function Aside({ draft, read }) {
  const [asking, setAsking] = useState(false);
  const aside = draft.state === 'set-aside';
  const words = aside ? 'Open it again' : 'Set aside';
  return <>
    {aside && <p>Set aside. Reason: {draft.closed?.reason ?? 'unknown'} · {signed(draft.closed ?? {})}</p>}
    {asking ? <Form label={words} submit={words} route={DRAFTS} fields={REASON} names={['reason', 'by']} read={read} onClose={() => setAsking(false)}
      make={(typed) => ({ action: aside ? 'reopen' : 'set-aside', id: draft.id, ...typed })} />
      : <button type="button" className={`${button} justify-self-start`} onClick={() => setAsking(true)}>{words}</button>}
  </>;
}

// ---- 4. In the plan --------------------------------------------------------------------------------------------------------------
const idOf = (placed) => (placed.project ? `${placed.project}:${placed.code}` : placed.code);

function Placed({ draft, index, go }) {
  const { placed } = draft;
  const row = index?.resolve(idOf(placed));
  const name = (id) => index?.resolve(id)?.title ?? id;
  return <>
    <h2>In plan</h2>
    <p>{signed(placed)}</p>
    <dl className="grid gap-3">
      <Part title="Work item">{row ? row.title : placed.code}</Part>
      <Part title="Required for">{placed.target ? name(placed.target) : 'Left unlinked'}</Part>
      <Part title="Prerequisites">{placed.prerequisites.map(name).join('\n') || 'None chosen'}</Part>
    </dl>
    {row ? <div><button type="button" className="rr-primary" onClick={() => go({ tab: 'list', item: row.id })}>Open the work item</button></div>
      : <p>The item is not in this reading of the roadmap.</p>}
  </>;
}

// ---- 5. One draft, the list ------------------------------------------------------------------------------------------------------
function Draft({ workspace, draft, question, read, refresh, index, go }) {
  const [editing, setEditing] = useState(false);
  const open = ['draft', 'placing'].includes(draft.state);
  return <article aria-label="Research draft">
    <button type="button" onClick={() => go({ tab: 'drafts', draft: '' })}>‹ All research drafts</button>
    <div className="rr-layout">
      <div className="rr-panel rr-pad grid min-w-0 gap-4">
        <div>
          <div className="rr-line rr-between"><small>From Research & ideas</small><State draft={draft} /></div>
          <h2>{draft.title}</h2>
          <small>Saved · {signed({ at: draft.savedAt, by: draft.savedBy })}{draft.saves > 1 && ` · edited ${draft.saves - 1} ${draft.saves === 2 ? 'time' : 'times'}`}</small>
        </div>
        <Origin {...{ workspace, draft, question }} />
        {open && draft.current === false && <p role="status" className="rr-warn">The idea has changed since this draft was saved. Read the draft again, edit it if needed, and save it.</p>}
        {editing && open ? <Edit {...{ draft, read }} onClose={() => setEditing(false)} /> : <Snapshot {...{ workspace, draft, question }} />}
        {open && !editing && <div className="rr-line"><button type="button" className={button} onClick={() => setEditing(true)}>Edit the draft</button></div>}
        {index && draft.state === 'draft' && !editing && <button type="button" data-rm="draft-proposal"
          onClick={() => go(address('new', '', '', draft.id))}>Start a proposal from this draft</button>}
        {draft.state !== 'placed' && !editing && <Aside {...{ draft, read }} />}
      </div>
      <aside className="rr-panel rr-pad rr-side" aria-label="Place in plan">
        {draft.state === 'placed' && <Placed {...{ draft, index, go }} />}
        {draft.state === 'set-aside' && <p>This draft is set aside. Open it again to put it in the plan.</p>}
        {open && editing && <p>Save or cancel your edits first.</p>}
        {open && !editing && <PlaceInPlan key={draft.mark} {...{ workspace, draft, read, refresh }} />}
      </aside>
    </div>
  </article>;
}

function DraftList({ drafts, questions, go }) {
  return <div className="rr-panel">
    <div className="rr-pad"><h2>Research drafts</h2>
      <p>What an idea would become in the plan. Open one to check its evidence, choose a target and connect its prerequisites. You can also leave it unlinked.</p></div>
    {!drafts.length && <p className="rr-pad">No draft yet. Open an idea in Research & ideas and choose “Preview for planning”.</p>}
    {drafts.map((draft) => <button key={draft.id} type="button" className="rr-record" data-rm={'draft-' + draft.id} onClick={() => go({ tab: 'drafts', draft: draft.id })}>
      <span><strong>{draft.title}</strong><small>{questions.get(draft.question)?.text ?? 'Without a question'}</small></span>
      <State draft={draft} /></button>)}
  </div>;
}

// ---- 6. Where it stands ------------------------------------------------------------------------------------------------------------
export function ResearchDrafts(ctx) {
  if (ctx.route.proposal) return <ProposalDesk {...ctx} />;
  return <>
    <button data-rm="proposals" onClick={() => ctx.go(address('list'))}>Planning proposals</button>
    <DraftReader {...ctx} />
  </>;
}

function DraftReader({ workspace, route, go, index, refresh }) {
  const { data, error, read } = useResearch(workspace);
  const questions = new Map(data?.questions.map((question) => [question.id, question]));
  const draft = data?.drafts.find((row) => row.id === route.draft);
  return <section aria-label="Research drafts">
    {error && <p role="alert">{error} <button type="button" onClick={read}>Read it again</button></p>}
    {!data && !error && <p role="status">Reading…</p>}
    {data && route.draft && !draft && <p role="alert">This draft is not in this project.</p>}
    {data && !draft && <DraftList {...{ questions, go }} drafts={data.drafts} />}
    {draft && <Draft key={draft.id} {...{ workspace, draft, read, refresh, index, go }} question={questions.get(draft.question)} />}
  </section>;
}

/** A project without any work item has no plan to show, but its drafts can be read and the first item made from one. */
export function DraftsWithoutPlan({ workspace, refresh }) {
  const root = useRef(null);
  const [route, go] = useRoute(workspace, root);
  return <div ref={root}>{route.tab === 'drafts' ? <ResearchDrafts {...{ workspace, route, go, refresh }} />
    : <button type="button" onClick={() => go({ tab: 'drafts' })}>Research drafts</button>}</div>;
}

/** On a work item: why it was planned, how it is checked, and the way back to the question. Nothing when it had no draft. */
export function FeatureOrigin({ workspace, row, go }) {
  const { data, error } = useResearch(workspace);
  if (error) return <p role="alert">Where this item came from cannot be read right now.</p>;
  const draft = data?.drafts.find((one) => one.idea === row.promotedFrom && one.placed && idOf(one.placed) === (one.placed.project ? row.id : row.code ?? row.id));
  if (!draft) return null;
  const question = data.questions.find((one) => one.id === draft.question);
  return <details open data-feature-origin><summary>Why this is planned</summary>
    <dl className="mt-2 grid gap-2">
      {draft.question && <Part title="Question">{question ? <a className="underline" href={questionHref(workspace, question.id)}>{question.text}</a> : 'It cannot be found any more.'}</Part>}
      {['rationale', 'uncertainty', 'check'].map((name) => <Part key={name} title={labelOf(name)}>{draft[name]}</Part>)}
    </dl>
    <button type="button" onClick={() => go({ tab: 'drafts', draft: draft.id })}>Return to the research draft</button></details>;
}
