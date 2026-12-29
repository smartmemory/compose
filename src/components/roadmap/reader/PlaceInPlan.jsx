// COMP-ROOM-IDEAS, row R03 · a draft gets a target and prerequisites, or none, and one confirmation puts it in the plan.
import React, { useEffect, useId, useRef, useState } from 'react';
import './placement.css';
import { needing } from '../../../../lib/roadmap-prerequisite.js';
import { useSend } from '../../shared/RecordDiscussions.jsx';
import { DRAFTS, readResearch } from '../../vision/research/useResearch.js';

/**
 * 1. Which open work can be chosen: useOpenWork, earlier
 * 2. The prerequisites: Prerequisites
 * 3. The form with its one confirmation: PlaceInPlan
 */
const SHOWN = 60;

// ---- 1. Which open work can be chosen ----------------------------------------------------------------------------------------
function useOpenWork(workspace) {
  const [state, setState] = useState({ features: null, error: null });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let here = true;
    readResearch(workspace, '/plan').then(({ features }) => here && setState({ features, error: null }), (error) => here && setState({ features: null, error: error.message }));
    return () => { here = false; };
  }, [workspace, turn]);
  return { ...state, again: () => setTurn((n) => n + 1) };
}

/** Work that already waits for the target cannot come before it. */
function earlier(features, target) {
  const later = needing(features, target, (row) => row.needs);
  return features.filter((row) => row.id !== target && !later.has(row.id));
}
const nameOf = (row) => `${row.title ?? 'Without a title'} (${row.id})`;

// ---- 2. The prerequisites ------------------------------------------------------------------------------------------------------
function Prerequisites({ rows, chosen, setChosen, busy }) {
  const at = useId();
  const [find, setFind] = useState('');
  const wanted = find.trim().toLowerCase();
  const found = rows.filter((row) => chosen.includes(row.id) || !wanted || nameOf(row).toLowerCase().includes(wanted))
    .sort((a, b) => chosen.includes(b.id) - chosen.includes(a.id));
  const toggle = (id) => setChosen(chosen.includes(id) ? chosen.filter((one) => one !== id) : [...chosen, id]);
  return <fieldset disabled={busy} className="min-w-0 space-y-2"><legend>Prerequisites</legend>
    <p>Only eligible earlier work is listed. Downstream steps would create a cycle.</p>
    {rows.length > 8 && <label className="block" htmlFor={at}>Find work<input id={at} type="search" className="w-full" value={find} onChange={(event) => setFind(event.target.value)} /></label>}
    {!rows.length && <p>There is no earlier open work.</p>}
    <ul className="max-h-72 space-y-1 overflow-auto">{found.slice(0, SHOWN).map((row) => <li key={row.id}>
      <label className="flex min-h-8 items-start gap-2 py-1"><input type="checkbox" className="mt-0.5 !min-h-4 shrink-0" checked={chosen.includes(row.id)} onChange={() => toggle(row.id)} /><span className="min-w-0">{nameOf(row)}</span></label></li>)}</ul>
    {found.length > SHOWN && <p>{found.length - SHOWN} more. Search to find them.</p>}
  </fieldset>;
}

// ---- 3. The form with its one confirmation ---------------------------------------------------------------------------------------
// Read top to bottom. A target depends on the draft, which depends on
// every chosen prerequisite. These are local choices until confirmation.
function Preview({ draft, target, chosen, features }) {
  const byId = new Map(features.map(row => [row.id, row]));
  const label = id => byId.has(id) ? nameOf(byId.get(id)) : id + ' · unavailable';
  return <ol className="rr-placement" aria-label="Placement preview" aria-live="polite">
    {!!chosen.length && <li><small>Needed first</small>{chosen.map(id => <span key={id}>{label(id)}</span>)}</li>}
    <li aria-current="step"><small>New work item</small><strong>{draft.title}</strong></li>
    {target && <li><small>Needed by</small><span>{label(target)}</span></li>}
  </ol>;
}

/** `placing` is an earlier confirmation that did not finish: confirming its choice again finishes it. */
export function PlaceInPlan({ workspace, draft, read, refresh }) {
  const at = useId();
  const { features, error: unread, again } = useOpenWork(workspace);
  const [target, setTarget] = useState(draft.placing?.target ?? '');
  const [chosen, setChosen] = useState(draft.placing?.prerequisites ?? []);
  const [cancelled, cancel] = useState(false);
  const moveFocus = useRef(false), resume = useRef(null), pick = useRef(null);
  useEffect(() => {
    const next = cancelled ? resume.current : pick.current;
    if (moveFocus.current && next) {
      next.focus();
      moveFocus.current = false;
    }
  }, [cancelled, features]);
  const { busy, error, send } = useSend(read, DRAFTS);
  // Whether an unfinished one may go on is known by the server: its item may be there already.
  const known = draft.current === true || draft.state === 'placing';
  const rows = features ? earlier(features, target) : [];
  const targetMissing = !!target && features && !features.some(row => row.id === target && row.canRequire);
  const missing = !!features && draft.state === 'draft' &&
    (targetMissing || chosen.some(id => !rows.some(row => row.id === id)));
  function reset() {
    setTarget('');
    setChosen([]);
    moveFocus.current = true;
    cancel(true);
  }
  function aim(id) {
    setTarget(id);
    const left = new Set(earlier(features, id).map((row) => row.id));
    setChosen((was) => was.filter((one) => left.has(one)));
  }
  async function add(event) {
    event.preventDefault();
    if (busy || !features || !known || missing || cancelled) return;
    if (await send({ action: 'place', id: draft.id, of: draft.mark, version: draft.version, target: target || null, prerequisites: chosen })) refresh();
    else again();
  }
  if (cancelled) return <div className="space-y-2">
    <h2>Draft saved</h2>
    <p role="status">Placement canceled. Your draft is still here. The roadmap is unchanged.</p>
    <button type="button" ref={resume} onClick={() => { moveFocus.current = true; cancel(false); again(); }}>Resume placement</button>
  </div>;
  return <form aria-label="Place in plan" className="space-y-3" onSubmit={add}>
    <h2>Place in plan</h2>
    {draft.state === 'placing' && <p role="status" className="rr-warn">An earlier confirmation did not finish. Add it to the plan again to finish it. It is made only once.</p>}
    {unread && <p role="alert">{unread} <button type="button" onClick={again}>Read it again</button></p>}
    {!features && !unread && <p role="status">Reading…</p>}
    {features && <>
      <label className="block" htmlFor={at}>Required for
        <select ref={pick} id={at} className="w-full" disabled={busy} value={target} onChange={(event) => aim(event.target.value)}>
          <option value="">Leave unlinked</option>
          {targetMissing &&
            <option disabled value={target}>{target} · unavailable</option>}
          {features.filter((row) => row.canRequire).map((row) => <option key={row.id} value={row.id}>{nameOf(row)}</option>)}</select></label>
      <Prerequisites {...{ rows, chosen, setChosen, busy }} />
      <Preview {...{ draft, target, chosen, features }} />
      {missing && <p role="alert">Some work is no longer available. <button type="button" onClick={() => aim(targetMissing ? '' : target)}>Clear unavailable choices</button></p>}
      <p>{!chosen.length && !target ? 'Adds one unlinked item.' : 'Adds one item with these links.'} No work starts.</p>
      {!known && draft.current === false && <p className="rr-warn">Save the draft again first: the idea has changed.</p>}
      {!known && draft.current === null && <p className="rr-warn">The idea of this draft cannot be found any more.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="rr-line">
        <button type="submit" className="rr-primary" disabled={busy || !known || missing}>{busy ? 'Adding…' : 'Add to plan'}</button>
        {draft.state === 'draft' && !error && <button type="button" disabled={busy} onClick={reset}>Cancel placement</button>}
      </div></>}
  </form>;
}
