import React, { useId, useState } from 'react';
import { withComposeToken } from '../../../lib/compose-api.js';
import { day, person, reviewWords } from '../../../lib/lessonView.js';
import { wsFetch } from '../../../lib/wsFetch.js';

/**
 * LessonActions — propose a text, decide on it, review it, withdraw it (COMP-ROOM-LEARNING, row B-LD). Each is one row in
 * Stratum's record, written once by the person who presses. An approval adds nothing to the guidance and offers nothing.
 *
 * 1. Sending: useChange
 * 2. The proposal: ProposeForm, Proposal
 * 3. What can be done now: LessonActions
 */
const button = 'rounded-md border border-border px-3 py-1.5 font-medium hover:bg-accent disabled:opacity-60';
const field = 'mt-1 block w-full rounded border border-border bg-background px-2 py-1.5 text-foreground';

// ---- 1. Sending ----------------------------------------------------------------------------------------------------------
const NOT_ALLOWED = 'Nothing was saved: this window may not change lessons. Open Compose in a browser on the computer it runs on.';

/** `seen` is the version of the lesson this person is looking at: the server refuses it once somebody else has written. */
function useChange(lesson, onChanged) {
  const [state, setState] = useState({ busy: false, error: null, stale: false });
  async function send(body) {
    setState({ busy: true, error: null, stale: false });
    try {
      const response = await wsFetch('/api/process/lessons', { method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }), body: JSON.stringify({ ...body, seen: lesson.version }) });
      if (!response.ok) {
        const { error } = await response.json().catch(() => ({}));
        setState({ busy: false, stale: response.status === 409, error: [401, 403].includes(response.status) ? NOT_ALLOWED : error ?? 'This could not be saved.' });
        return false;
      }
    } catch {
      setState({ busy: false, stale: true, error: 'No answer came back, so it is not known whether this was saved.' });
      return false;
    }
    setState({ busy: false, error: null, stale: false });
    await onChanged();
    return true;
  }
  return { ...state, send };
}

function Problem({ change, onChanged }) {
  if (!change.error) return null;
  return <div role="alert" className="flex flex-wrap items-center gap-2"><span>{change.error}</span>
    {change.stale && <button type="button" className={button} onClick={onChanged}>Read it again</button>}</div>;
}

// ---- 2. The proposal -----------------------------------------------------------------------------------------------------
export function touchesWords({ flow, steps, otherSteps }) {
  return `${steps.length === 1 ? 'Step' : 'Steps'} ${steps.join(', ')} of ${flow}${otherSteps ? ', and other steps that answer in the same form' : ''}`;
}

function ProposeForm({ lesson, lane, change, onDone }) {
  const id = useId();
  const texts = lesson.texts.filter((text) => text.guidance);
  const [form, setForm] = useState({ revisionId: (texts.find((t) => t === lesson.current) ?? texts[0]).revisionId, reason: '', measure: '', reviewOn: '', lane: '' });
  const set = (key) => (event) => setForm((was) => ({ ...was, [key]: event.target.value }));
  const text = texts.find((t) => t.revisionId === form.revisionId) ?? texts[0];
  async function submit(event) {
    event.preventDefault();
    const { lane: forLane, ...rest } = form;
    if (await change.send({ action: 'propose', ...rest, ...(forLane && { lane: forLane }) })) onDone();
  }
  return <form aria-label="Propose this text" className="space-y-3 rounded border border-border p-3" onSubmit={submit}>
    <fieldset disabled={change.busy} className="space-y-3">
    {texts.length > 1 && <label className="block" htmlFor={`${id}t`}>Which text
      <select id={`${id}t`} className={field} value={form.revisionId} onChange={set('revisionId')}>
        {texts.map((t) => <option key={t.revisionId} value={t.revisionId}>Text {t.number}</option>)}
      </select></label>}
    <div><span className="font-semibold">Proposed guidance</span>
      <p className="mt-1 whitespace-pre-wrap border-l-2 border-primary pl-3">{text.guidance}</p></div>
    <div><span className="font-semibold">Who gets it</span>
      <p>{touchesWords({ flow: text.flow, steps: text.steps ?? [], otherSteps: text.otherSteps })}, in this project.</p>
      {lane && <label className="mt-1 block" htmlFor={`${id}l`}>Meant for
        <select id={`${id}l`} className={field} value={form.lane} onChange={set('lane')}>
          <option value="">All lanes</option><option value={lane.id}>{lane.label}</option>
        </select></label>}
      {form.lane && <p className="text-muted-foreground">Offers go by step. Runs of other lanes with this step get it too.</p>}</div>
    <label className="block" htmlFor={`${id}w`}>Why
      <textarea id={`${id}w`} required maxLength={2000} rows={2} className={field} value={form.reason} onChange={set('reason')} /></label>
    <label className="block" htmlFor={`${id}m`}>How will you judge it?
      <textarea id={`${id}m`} required maxLength={2000} rows={2} className={field} value={form.measure} onChange={set('measure')} /></label>
    <label className="block" htmlFor={`${id}d`}>Review date
      <input id={`${id}d`} required type="date" className={field} value={form.reviewOn} onChange={set('reviewOn')} /></label>
    </fieldset>
    <div className="flex flex-wrap gap-2"><button type="submit" className={button} disabled={change.busy}>{change.busy ? 'Saving…' : 'Propose'}</button>
      <button type="button" className={button} onClick={onDone}>Cancel</button></div>
  </form>;
}

/** The proposal as it was made, then the decision, then the review: three records, three places. */
export function Proposal({ proposal, number, lane }) {
  const { decision, review } = proposal;
  const rows = [
    ['Why', proposal.reason],
    ['Who gets it', `${touchesWords(proposal)}, in this project`],
    ['Meant for', proposal.lane ? (proposal.lane === lane?.id ? lane.label : proposal.lane) : 'All lanes'],
    ['How it is judged', proposal.measure],
    ['Review date', day(proposal.reviewOn)],
    ['Proposed', `${new Date(proposal.at).toLocaleString()}, ${person(proposal.by)}`],
    ['Decision', decision ? `${decision.outcome === 'approved' ? 'Approved' : 'Declined'} ${new Date(decision.at).toLocaleString()}, ${person(decision.by)}. ${decision.reason}` : 'None yet'],
    ['Review', review.state === 'done' ? `${reviewWords(proposal)}, ${new Date(review.at).toLocaleString()}, ${person(review.by)}. ${review.reason}` : reviewWords(proposal)],
  ];
  return <div className="space-y-2">
    <p className="whitespace-pre-wrap border-l-2 border-primary pl-3">{proposal.text}</p>
    {number && <p className="text-muted-foreground">This is text {number}.</p>}
    <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[8rem_1fr]">
      {rows.map(([name, value]) => <React.Fragment key={name}><dt className="font-semibold">{name}</dt><dd className="min-w-0">{value}</dd></React.Fragment>)}
    </dl>
  </div>;
}

// ---- 3. What can be done now ---------------------------------------------------------------------------------------------
const reviewable = new Set(['planned', 'due', 'overdue']);

function choicesOf(lesson) {
  const { proposal, clusterId, state, active } = lesson;
  if (state === 'withdrawn') return [['Take it up again', { action: 'resume', clusterId }]];
  const withdraw = ['Withdraw', { action: 'withdraw', clusterId }];
  if (proposal?.review.state === 'undecided') return [
    ['Approve', { action: 'decide', proposalId: proposal.proposalId, decision: 'approved' }],
    ['Decline', { action: 'decide', proposalId: proposal.proposalId, decision: 'declined' }],
    ...(active ? [withdraw] : []),
  ];
  const reviewed = lesson.proposals.findLast((p) => reviewable.has(p.review.state));
  if (reviewed) return [['Keep', { action: 'keep', clusterId, proposalId: reviewed.proposalId }], withdraw];
  return active || proposal?.decision?.outcome === 'approved' ? [withdraw] : [];
}

export default function LessonActions({ lesson, lane, onChanged }) {
  const id = useId();
  const [proposing, setProposing] = useState(false);
  const [reason, setReason] = useState('');
  const change = useChange(lesson, onChanged);
  const choices = choicesOf(lesson);
  const canPropose = lesson.state === 'open' && lesson.proposal?.review.state !== 'undecided' && lesson.texts.some((text) => text.guidance);
  const press = async (body) => { if (await change.send({ ...body, reason })) setReason(''); };
  return <div className="space-y-2">
    {choices.length > 0 && <div className="space-y-2">
      <label className="block" htmlFor={id}>Reason<textarea id={id} disabled={change.busy} rows={2} maxLength={2000} className={field} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        {choices.map(([label, body]) => <button key={label} type="button" className={button} disabled={change.busy || !reason.trim()} onClick={() => press(body)}>{label}</button>)}
      </div>
    </div>}
    {canPropose && !proposing && <button type="button" className={button} onClick={() => setProposing(true)}>
      {lesson.proposal ? 'Propose again' : 'Propose this text'}</button>}
    {canPropose && proposing && <ProposeForm lesson={lesson} lane={lane} change={change} onDone={() => setProposing(false)} />}
    <Problem change={change} onChanged={onChanged} />
  </div>;
}
