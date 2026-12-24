import React, { useEffect, useId, useRef, useState } from 'react';
import { day } from '../../../lib/lessonView.js';
import { button, field, Form, signed, useSend } from '../../shared/RecordDiscussions.jsx';
import { featureHref } from '../ideaLinks.js';
import { QUESTIONS, readResearch } from './useResearch.js';

/**
 * QuestionEvidence: what a question rests on, and what each piece does not show (COMP-ROOM-IDEAS, row R02).
 *
 * 1. Adding or correcting one: EvidenceForm
 * 2. One piece and the list: Piece, Evidence
 * 3. The opened source: Source
 */
const KINDS = { observation: 'User observation', document: 'Document in this project', note: 'Own note' };
const FIELDS = {
  shows: { label: 'What it shows', required: true, max: 2000, rows: 3 },
  limits: { label: 'What it does not show', max: 1000, rows: 2 },
  by: { label: 'Your name (optional)', max: 60 },
};
const seen = (row) => `${row.seenOn ? day(row.seenOn) : 'Date unknown'} · ${row.happened ?? 'what happened is unknown'}`;
const short = (text) => (text.length > 90 ? `${text.slice(0, 90)}…` : text);

// ---- 1. Adding or correcting one -------------------------------------------------------------------------------------------
function SourceChoice({ at, workspace, source, setSource, name, setName, busy }) {
  const [choices, setChoices] = useState({ observations: null, files: [], error: null });
  useEffect(() => {
    let here = true;
    readResearch(workspace, '/choices').then((answer) => here && setChoices(answer), (error) => here && setChoices({ observations: [], files: [], error: error.message }));
    return () => { here = false; };
  }, [workspace]);
  return <>
    <label className="block" htmlFor={at + 'kind'}>Where it comes from
      <select id={at + 'kind'} className={field} disabled={busy} value={source} onChange={(event) => { setSource(event.target.value); setName(''); }}>
        {Object.entries(KINDS).map(([kind, words]) => <option key={kind} value={kind}>{words}</option>)}</select></label>
    {source === 'observation' && <label className="block" htmlFor={at + 'name'}>Observation
      <select id={at + 'name'} className={field} required disabled={busy} value={name} onChange={(event) => setName(event.target.value)}>
        <option value="">{choices.observations ? 'Choose one' : 'Reading…'}</option>
        {choices.observations?.map((row) => <option key={row.id} value={row.id}>{short(seen(row))}</option>)}</select></label>}
    {source === 'observation' && choices.observations?.length === 0 && !choices.error && <p>Nobody has written down what a user saw. That is done in Process, under User observations.</p>}
    {source === 'document' && <label className="block" htmlFor={at + 'name'}>Document
      <input id={at + 'name'} className={field} required maxLength={500} autoComplete="off" list={at + 'files'} disabled={busy} value={name} onChange={(event) => setName(event.target.value)} /></label>}
    <datalist id={at + 'files'}>{choices.files.map((file) => <option key={file} value={file} />)}</datalist>
    {choices.error && <p role="alert">{choices.error}</p>}
  </>;
}

/** `row` is the piece that is corrected. Its source stays, only the words change. */
function EvidenceForm({ workspace, question, row, read, onClose }) {
  const at = useId();
  const [source, setSource] = useState(row?.source ?? 'observation');
  const [name, setName] = useState(row?.name ?? '');
  return <Form label={row ? 'Correct this evidence' : 'New evidence'} submit="Save evidence" route={QUESTIONS} fields={FIELDS} names={['shows', 'limits', 'by']}
    initial={{ shows: row?.shows ?? '', limits: row?.limits ?? '' }} read={read} onClose={onClose}
    before={(busy) => !row && <SourceChoice {...{ at, workspace, source, setSource, name, setName, busy }} />}
    make={(typed) => ({ action: 'evidence', id: question.id, of: row?.mark ?? null, source, name: source === 'note' ? null : name, ...typed })} />;
}

// ---- 2. One piece and the list -----------------------------------------------------------------------------------------------
export function Limits({ text }) {
  return <p className={text ? 'whitespace-pre-wrap' : 'text-muted-foreground'}>{text ? `Does not show: ${text}` : 'Nobody wrote down what it does not show.'}</p>;
}
const changedWords = (row) => (row.changed ? (row.source === 'document' ? 'This document has changed since.' : 'This observation was corrected or withdrawn since.') : null);

function Piece({ workspace, question, row, editable, returned, read, onOpen }) {
  const [editing, setEditing] = useState(false);
  const { busy, error, send } = useSend(read, QUESTIONS);
  const box = useRef(null);
  useEffect(() => { if (returned) { box.current?.scrollIntoView?.({ block: 'nearest' }); box.current?.focus({ preventScroll: true }); } }, [returned]);
  return <li ref={box} tabIndex={-1} className="space-y-1 rounded border border-border p-2" data-evidence={row.source}>
    <p className="font-medium">{row.title ?? KINDS[row.source] ?? 'Source unknown'}</p>
    <p className="whitespace-pre-wrap">{row.shows}</p>
    <Limits text={row.limits} />
    {row.changed && <p>{changedWords(row)}</p>}
    {row.source === 'observation' && !row.observation && <p>The observation cannot be found any more.</p>}
    <p className="text-muted-foreground">{signed(row)}</p>
    {editing ? <EvidenceForm {...{ workspace, question, row, read }} onClose={() => setEditing(false)} /> : <div className="flex flex-wrap gap-2">
      {(row.source === 'document' || row.observation) && <button type="button" className={button} onClick={() => onOpen(row.mark)}>Open source</button>}
      {editable && row.mark && <button type="button" className={button} onClick={() => setEditing(true)}>Correct</button>}
      {editable && row.mark && <button type="button" className={button} disabled={busy} onClick={() => send({ action: 'drop', id: question.id, of: row.mark })}>Remove</button>}
    </div>}
    {error && <p role="alert">{error}</p>}
  </li>;
}

export function Evidence({ workspace, question, returned, read, onOpen }) {
  const [adding, setAdding] = useState(false);
  const editable = question.state === 'open';
  return <section aria-label="Evidence" className="space-y-2">
    <h4 className="font-semibold">Evidence</h4>
    {!question.evidence.length && <p className="text-muted-foreground">Nothing is attached yet.</p>}
    <ul className="space-y-2">{question.evidence.map((row, index) => <Piece key={row.mark ?? index} {...{ workspace, question, row, editable, read, onOpen }} returned={!!row.mark && row.mark === returned} />)}</ul>
    {editable && (adding ? <EvidenceForm {...{ workspace, question, read }} onClose={() => setAdding(false)} />
      : <button type="button" className={button} onClick={() => setAdding(true)}>＋ Add evidence</button>)}
  </section>;
}

// ---- 3. The opened source ------------------------------------------------------------------------------------------------------
function Seen({ workspace, observation }) {
  const href = observation.feature && featureHref({ workspace }, observation.feature);
  return <dl className="space-y-2">
    {[['Seen', `${observation.seenOn ? day(observation.seenOn) : 'Date unknown'} · ${observation.seenBy ?? 'who saw it is unknown'}`], ['Expected', observation.expected ?? 'Not recorded'], ['What happened', observation.happened ?? 'Not recorded']]
      .map(([name, value]) => <div key={name}><dt className="text-muted-foreground">{name}</dt><dd className="whitespace-pre-wrap">{value}</dd></div>)}
    <div><dt className="text-muted-foreground">Feature</dt><dd>{href ? <a className="underline" href={href}>{observation.feature}</a> : 'Unknown'}</dd></div>
    {observation.withdrawn && <div><dt className="font-medium">Withdrawn. It is kept for the record.</dt><dd /></div>}
  </dl>;
}

function DocumentText({ workspace, question, row }) {
  const [state, setState] = useState({});
  useEffect(() => {
    let here = true;
    readResearch(workspace, '/source?' + new URLSearchParams({ id: question.id, evidence: row.mark })).then((answer) => here && setState(answer), (error) => here && setState({ error: error.message }));
    return () => { here = false; };
  }, [workspace, question.id, row.mark]);
  if (state.error) return <p role="alert">{state.error}</p>;
  if (state.text === undefined) return <p role="status">Reading…</p>;
  return <>{state.changed && <p role="status" className="font-medium">This document has changed since it was attached.</p>}
    <div role="region" aria-label={row.title} tabIndex={0} className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded border border-border bg-background p-2">{state.text}</div></>;
}

export function Source({ workspace, question, row, onBack }) {
  const back = useRef(null);
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  return <section aria-label="Source" className="space-y-3">
    <button ref={back} type="button" className={button} onClick={onBack}>‹ Back to the question</button>
    <p className="text-muted-foreground">{question.text}</p>
    {!row && <p role="alert">This evidence is not part of the question any more.</p>}
    {row && <><h3 className="text-sm font-semibold">{row.title}</h3>
      <div className="rounded bg-muted/40 p-2"><p className="whitespace-pre-wrap">Attached because: {row.shows}</p><Limits text={row.limits} /></div>
      {row.observation ? <Seen workspace={workspace} observation={row.observation} /> : <DocumentText {...{ workspace, question, row }} />}</>}
  </section>;
}
