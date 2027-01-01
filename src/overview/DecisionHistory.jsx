import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { taskAt } from '../../lib/decision-place.js';
import { useDecisionRead } from './useDecisionRead.js';
import { restorePlace } from './place.js';
import { draftSlot, readDraft, saveDraft } from '../lib/formDraft.js';
import { useNavigation } from '../lib/navigation.jsx';
import DecisionsPane from '../components/cockpit/DecisionsPane.jsx';
import { dateLabel, HistoryEvent, InEffect } from './DecisionEvidence.jsx';

const stateLabel = value => value === 'open' ? 'Open record' : value === 'partly_replaced' ? 'Partly replaced' : value;
const unique = values => [...new Set(values.filter(Boolean))].sort();
function Select({ label, value, values, choose }) {
  return <label className="decision-select">{label}
    <select aria-label={label} value={value || ''} onChange={e => choose(e.target.value)}>
      <option value="">All</option>
      {unique([value, ...values]).map(v => <option value={v} key={v}>{label === 'State' ? stateLabel(v) : v}</option>)}
    </select>
  </label>;
}

export default function DecisionHistory({ workspaceId, review, decision, browse, projectRoot, data, open, busy, place }) {
  const slot = draftSlot(workspaceId, 'review-history');
  const [q, setQuery] = useState(() => {
    const value = readDraft(slot)?.q;
    return typeof value === 'string' ? value.slice(0, 200) : '';
  });
  const nav = useNavigation();
  const { mode, record, source, approval } = review;
  const cursor = Math.max(0, Number.parseInt(review.cursor, 10) || 0);
  const isHistory = mode === 'history';
  const ledger = isHistory && source === 'ledger';
  const reading = useDecisionRead(workspaceId, review, q, busy);
  const restored = useRef(null);
  useEffect(() => {
    if (!place?.focus?.startsWith('history-') || restored.current === place || reading.loading || reading.error) return;
    restorePlace(place);
    restored.current = place;
  }, [place, reading.loading, reading.error]);
  const task = taskAt(data, decision, workspaceId);
  const attempt = task?.p.recorded;
  const list = { ...review, record: null, approval: null, version: null };
  const update = (changes, replace = false) => browse({ ...list, cursor: null, ...changes }, replace);
  const visit = id => browse({ ...list, mode: 'history', workspace: workspaceId, record: id });
  const props = { workspaceId, data, open, visit };
  const reset = () => {
    saveDraft(slot, '');
    setQuery('');
    browse({ mode, workspace: workspaceId });
  };
  return (
    <section className="decision-context" aria-label={isHistory ? 'Decision history' : 'Applicable decisions'}>
      {isHistory && <div className="decision-source-tabs" role="group" aria-label="History source">
        <button type="button" aria-label="Project records" aria-pressed={!ledger} onClick={() => update({ source: null })}>Project<span> records</span></button>
        <button type="button" aria-label="Ledger and answers" aria-pressed={ledger} onClick={() => update({ source: 'ledger' })}>Ledger<span> and answers</span></button>
      </div>}
      {ledger ? <div className="ov-plain">
        <p>Operations history · Standing entries here have no verified scope.</p>
        <DecisionsPane projectRoot={projectRoot} onOpenFile={nav?.openFile} />
      </div> : <>
        {!record && isHistory && review.scope === 'unverified' &&
          <button type="button" className="decision-unverified" onClick={() => update({ scope: null, state: null })}>
            Showing unverified decisions · Show all
          </button>}
        {record || approval ? <div className="decision-links">
          <strong>{approval || record}</strong><button type="button" onClick={() => browse(list)}>Show filtered history</button>
        </div> : <Filters {...{ review, isHistory, q, setQuery, slot, cursor, update, attempt, reset }} body={reading.body} />}
        <Results {...{ isHistory, reading, update, props, cursor }} at={review.at}
          clearAndShow={open => {
            saveDraft(slot, '');
            setQuery('');
            browse({ mode: 'history', workspace: workspaceId, scope: 'unverified', state: open ? 'open' : null });
          }} />
      </>}
    </section>
  );
}

function localTime(at) {
  if (!at || !Number.isFinite(Date.parse(at))) return '';
  const d = new Date(at);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}

function toInstant(value) {
  return value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
}

function Filters({ review, isHistory, q, setQuery, slot, cursor, update, attempt, reset, body }) {
  const { project, repo, at } = review;
  const scopes = body?.scopes || [];
  return <div className="decision-filters">
    {isHistory && <label>Search history
      <input type="search" placeholder="Search work, text or ID" value={q} maxLength={200} onChange={e => {
        setQuery(e.target.value);
        saveDraft(slot, { q: e.target.value });
        if (cursor) update({}, true);
      }} />
    </label>}
    <Select label="Project" value={project} values={scopes.map(s => s.project)} choose={project => update({ project, repo: null })} />
    <Select label="Repository" value={repo} values={scopes.filter(s => !project || s.project === project).map(s => s.repo)}
      choose={repo => update({ repo })} />
    {isHistory && <Select label="State" value={review.state} values={body?.states || []} choose={state => update({ state })} />}
    {!isHistory && attempt?.at && <button type="button" aria-pressed={at === attempt.at}
      onClick={() => update({ at: at === attempt.at ? null : attempt.at })}>At attempt {attempt.number}</button>}
    {!isHistory && <label>As of
      <input type="datetime-local" step="1" value={localTime(at)}
        onChange={e => update({ at: toInstant(e.target.value) }, true)} />
    </label>}
    <button type="button" onClick={reset}>Reset</button>
  </div>;
}

function Results({ isHistory, reading, update, props, cursor, at, clearAndShow }) {
  const { loading, error, body, retry, good } = reading;
  const errors = Object.values(body?.sourceErrors || {});
  const rows = (isHistory ? body?.rows : body?.effective) || [];
  return loading ? <p role="status">Checking the project records…</p> :
    error ? <p role="alert" className="caution">Project records · {error} {good && 'Last complete reading · ' + dateLabel(good)}
      <button type="button" onClick={retry}>Retry</button></p> : <>
      {errors.length > 0 && <div className="caution" role="alert">{errors.join(' ')} {good && 'Last complete reading · ' + dateLabel(good)}
        <button type="button" onClick={retry}>Retry</button></div>}
      <div className="decision-summary-line">
        <span>{isHistory ? body.total + (body.total === 1 ? ' record' : ' records') :
          (at ? 'As of ' : 'Checked ') + dateLabel(body.at)}</span>
        <button type="button" onClick={retry}><RefreshCw /> Refresh records</button>
      </div>
      {!isHistory && body.unverified > 0 && <div className="decision-links">
        <span>Workspace history · {body.unverified} without verified scope</span>
        <button type="button" className="decision-unverified" onClick={() => clearAndShow(body.unscopedOpen)}>{body.unscopedOpen ? 'Review ' + body.unscopedOpen + ' open' : 'Review history'}</button>
      </div>}
      {!rows.length && !errors.length && <p className="muted">{isHistory ?
        'No matching project records.' : 'No verified decisions apply to this selection.'}</p>}
      <div className="decision-timeline">
        {rows.map(row => isHistory ?
          <HistoryEvent key={row.kind + ':' + row.id} {...props} row={row}
            effective={errors.length ? [] : body.effective} /> :
          <InEffect key={JSON.stringify([row.project, row.repo, row.topic])} {...props} row={row} />)}
      </div>
      {isHistory && (cursor > 0 || body.nextCursor) && <div className="decision-links">
        <button type="button" disabled={!cursor} onClick={() => update({ cursor: String(Math.max(0, cursor - 50)) })}>Newer</button>
        {rows.length > 0 && <span>{cursor + 1}–{cursor + rows.length} of {body.total}</span>}
        <button type="button" disabled={!body.nextCursor} onClick={() => update({ cursor: body.nextCursor })}>Older</button>
      </div>}
  </>;
}
