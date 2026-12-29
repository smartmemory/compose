// Only the reviewed version is a source for an approved decision. Keep the
// original file and the work accessible without replacing the filtered list.
import React from 'react';
import { ArrowDown, FileText, History, ShieldCheck } from 'lucide-react';
import { windowLink } from '../components/WindowHistory.jsx';
import EntityLink from '../components/shared/EntityLink.jsx';
import { gatePagePath } from '../lib/gateChange.js';

const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
export function dateLabel(at) {
  if (at == null || !Number.isFinite(+new Date(at))) return 'Date unavailable';
  return fmt.format(new Date(at));
}

function WorkLink({ id, data, open }) {
  const matches = data.workElsewhere ? [] : data.efforts.flatMap(e =>
    e.pieces.filter(p => p.unit === id && !p.gone && !p.today?.gone).map(p => ({ p, e })));
  if (matches.length !== 1) return <EntityLink kind="unit" id={id} />;
  const { p, e } = matches[0];
  return <button type="button" title={p.name} onClick={() => open(p, e)}>{id}</button>;
}

function Source({ entry, workspaceId, label = 'Read approved document' }) {
  if (!entry?.document || !entry.file) return null;
  const path = gatePagePath(entry, 'after', entry.document);
  return <a className="decision-source-link" target="_blank" rel="noreferrer"
    href={'/' + windowLink({ path }, workspaceId)}><FileText aria-hidden="true" />{label}</a>;
}

function Evidence({ entry, workspaceId, data, open, selected }) {
  return <>
    <div className="decision-facts">
      {!selected && <span>{entry.project}</span>}
      {(!selected || entry.repositories.length - entry.except.length > 1) &&
        <span>{entry.repositories.filter(r => !entry.except.includes(r)).join(', ')}</span>}
      {!!entry.except.length && <span>Except {entry.except.join(', ')}</span>}
      {entry.work.map(id => <WorkLink key={id} {...{ id, data, open }} />)}
    </div>
    <p className="decision-when">{entry.neverEffective ? 'Withdrawn before taking effect' :
      <>Effective {dateLabel(entry.start)}{entry.end != null && ' until ' + dateLabel(entry.end)}</>}</p>
    <div className="decision-links">
      <Source {...{ entry, workspaceId }} />
      <details>
        <summary>Evidence</summary>
        <dl>
          <dt>Recorded approval</dt><dd>{dateLabel(entry.approvedAt)}</dd>
          <dt>Decision</dt><dd>{entry.id}</dd>
          <dt>Approval</dt><dd>{entry.gateId}</dd>
          <dt>Reviewed version</dt><dd>{entry.version}</dd>
          <dt>Document</dt><dd>{entry.document}</dd>
        </dl>
      </details>
    </div>
  </>;
}

export function InEffect({ row, visit, ...props }) {
  const { current, previous, repo, project, topic } = row;
  return (
    <article className="decision-scope" data-testid="current-decision">
      <div className="decision-scope-label"><span>{project} / {repo} · {topic}</span>
        {current && <button type="button" data-focus={'history-current-' + current.id + ':' + repo} onClick={() => visit(current.id)}><History /> View history</button>}
      </div>
      {row.problem ? <p className="caution">Uncertain · {row.problem}</p> : <>
        <h3><ShieldCheck aria-hidden="true" /> {current.title}</h3>
        <p className="decision-reason">{current.reason}</p>
        <Evidence {...props} entry={current} selected />
        {!!previous.length && <details className="decision-comparison">
          <summary>Compare with earlier decision</summary>
          {previous.map(prior => <div key={prior.id} className="decision-earlier">
            <ArrowDown aria-hidden="true" />
            <div><h4>{prior.title}</h4>
              <p className="decision-reason">{prior.reason}</p>
              <Evidence {...props} entry={prior} />
            </div>
          </div>)}
        </details>}
      </>}
    </article>
  );
}

const outcome = { approve: 'Approved', revise: 'Revision requested', kill: 'Stopped', void: 'Withdrawn',
  replaced: 'Replaced', partly_replaced: 'Partly replaced', scheduled: 'Scheduled',
  open: 'Open', done: 'Closed', rejected: 'Rejected' };

export function HistoryEvent({ row, visit, ...props }) {
  const repeated = row.reason.replace(/\s+/g, ' ').trim() === row.title;
  const abbreviated = row.title.endsWith('...') && row.reason.replace(/\s+/g, ' ').trim().startsWith(row.title.slice(0, -3));
  return (
    <article className="decision-scope" data-testid="decision-event">
      <div className="decision-scope-label"><span>{dateLabel(row.at)}</span><span>{row.kind === 'decision' ? 'Decision' : 'Approval'} · {Object.hasOwn(outcome, row.state) ? outcome[row.state] : row.state}</span></div>
      <h3>{row.title}</h3>
      {abbreviated ? <details><summary>Full text</summary><p className="decision-reason">{row.reason}</p></details> :
        row.reason && !repeated && <p className="decision-reason">{row.reason}</p>}
      {row.scope ? <Evidence {...props} entry={row.scope} /> : (
        row.kind === 'decision' ? <span className="muted">{row.affected && row.affected.project + ' / ' + row.affected.topic + ' · '}{row.problem || (row.draft ? 'Awaiting review' : 'Scope unverified')}</span> :
        <Source entry={row} workspaceId={props.workspaceId} label="Read reviewed document" />
      )}
      {row.changed && row.changed !== row.at && <p>Changed {dateLabel(row.changed)} · {row.change}</p>}
      <div className="decision-links">
        {row.earlierIds?.filter(id => id !== row.scope?.replaces).map(id =>
          <button type="button" key={id} data-focus={'history-earlier-' + row.id + ':' + id} onClick={() => visit(id)}>Earlier decision · {id}</button>)}
        {row.scope?.replaces && <button type="button" data-focus={'history-earlier-' + row.id} onClick={() => visit(row.scope.replaces)}>Earlier decision</button>}
        {row.replacedBy?.map(item => <button type="button" key={item.id} data-focus={'history-next-' + row.id + ':' + item.id} onClick={() => visit(item.id)}>Replacement · {item.title}</button>)}
        {row.successor && !row.replacedBy?.some(item => item.id === row.successor) &&
          <button type="button" data-focus={'history-next-' + row.id} onClick={() => visit(row.successor)}>Successor · {row.successor}</button>}
        <details>
          <summary>Record</summary>
          <span>{row.id}{row.by && ' · ' + row.by}</span>
          {row.source && <p>Source · {row.source}</p>}
          {row.reference && <p>Replaced by · {row.reference}</p>}
          {row.filed && row.filed !== row.at && <p>Filed · {dateLabel(row.filed)}</p>}
          {row.version && <p>Reviewed version · {row.version}</p>}
        </details>
      </div>
    </article>
  );
}
