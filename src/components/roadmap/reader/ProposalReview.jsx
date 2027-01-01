import React from 'react';
import { LinkSummary, ProposalLinks } from './ProposalLinks.jsx';
import { ProposalFiling } from './ProposalFiling.jsx';
import { FactorSummary } from './PlanningFactors.jsx';
import { stamp } from './model.js';
import { address, workName } from './proposalApi.js';

function Item({ row }) {
  return <div>
    <strong>{workName(row.id)} · {row.title}</strong>
    {row.remainingMinutes != null && <p>{row.remainingMinutes} min remaining</p>}
    {!!row.needs.length && <p>Needs {row.needs.map(workName).join(', ')}</p>}
    {row.sourceRevision && <>
      <small title={row.sourceRevision}>{row.status} · {row.product} · Source {row.sourceRevision.slice(0, 10)}</small>
      <FactorSummary value={row.planningFactors} />
    </>}
  </div>;
}

function Output({ row }) {
  return <div><strong>{row.name}</strong><p>{workName(row.producer)} → {workName(row.consumer)}</p><p>{row.check}</p></div>;
}

function Value({ kind, value }) {
  if (value == null) return kind === 'machine' ? 'No additional limit' : 'None';
  if (kind === 'item' || kind === 'source') return <Item row={value} />;
  if (kind === 'suggestion') return <LinkSummary row={value} />;
  if (kind === 'output') return <Output row={value} />;
  if (kind === 'target') return workName(value);
  if (kind === 'alternatives') return value.join(' · ') || 'None';
  return value;
}

const names = { name: 'Name', brief: 'Brief', workers: 'Workers', machine: 'Machine slots', target: 'Target',
  suggestion: 'Suggested link', alternatives: 'Alternatives', item: 'Proposed work', output: 'Output', source: 'Source work' };

export function Comparison({ comparison, selected }) {
  const same = comparison.changes.filter(row => row.change === 'unchanged');
  const changed = comparison.changes.filter(row => row.change !== 'unchanged');
  return <section className="rr-panel rr-pad rp-fields" aria-label="Revision comparison">
    <h3>Revision comparison</h3>
    <small>{comparison.source === selected.source ? 'Same roadmap source' : 'Changed roadmap source'} · {comparison.source.slice(0, 10)}
      {comparison.source !== selected.source && ' → ' + selected.source.slice(0, 10)}</small>
    {changed.map(({ kind, before, after, change }, i) => <div key={i} className="rr-inset">
      <strong>{names[kind]} · {change}</strong>
      <div className="rp-pair">
        <div><small>Before</small><Value kind={kind} value={before} /></div>
        <div><small>Selected</small><Value kind={kind} value={after} /></div>
      </div>
    </div>)}
    {!changed.length && <p>The proposal and source facts are unchanged.</p>}
    {!!same.length && <details><summary>{same.length} unchanged</summary>
      {same.map(({ kind, after }, i) => <div key={i}><small>{names[kind]}</small><Value kind={kind} value={after} /></div>)}
    </details>}
  </section>;
}

export function ProposalReview({ record, go, edit, restore, decide, disabled, changeState, locked, workspace, writable, graph, reload, continueRemaining, data, route }) {
  const { id, selected, history, current, comparison } = record;
  const { content, scope, revision, fromDraft } = selected;
  const latest = current === revision;
  const options = history.map(({ revision, at, number }, n) =>
    <option key={revision} value={revision}>Revision {number ?? n + 1} · {revision.slice(0, 8)} · {stamp(at)}</option>);
  return <>
    <div className="rr-panel rr-pad rp-fields">
      <div className="rr-line rr-between">
        <div><h2>{content.name}</h2><small>{latest ? 'Latest revision' : 'Earlier revision'}{selected.by !== 'unknown' && ' · ' + selected.by} · {stamp(selected.at)}</small></div>
        <div className="rr-line">
          <button data-rm="proposal-waves" onClick={() => go({ ...address(id, revision, comparison?.against), forecast: 'waves' })}>Simulate saved waves</button>
          {latest && <button disabled={locked} onClick={changeState}>{record.aside ? 'Reopen proposal' : 'Set aside'}</button>}
          {latest ? !record.aside && !record.remaining && <button className="rr-primary" disabled={disabled} onClick={edit}>Edit proposal</button> : <>
          <button onClick={() => go(address(id, current, revision))}>Compare with latest</button>
          <button className="rr-primary" disabled={disabled} onClick={restore}>Restore as new revision</button>
        </>}</div>
      </div>
      <div className="rp-pair">
        <label>Saved revision<select value={revision} onChange={e => go(address(id, e.target.value))}>{options}</select></label>
        <label>Compare against<select value={comparison?.against ?? ''} onChange={e => go(address(id, revision, e.target.value))}>
          <option value="">No comparison</option>{options.filter(option => option.key !== revision)}
        </select></label>
      </div>
      {record.aside && <p role="status">Set aside. The saved revisions and forecast are still available.</p>}
      <p>{content.brief}</p>
      <p><b>Target</b> · {workName(content.target)} · {content.workers} {content.workers === 1 ? 'worker' : 'workers'} · {content.machine ?? 'No limit on'} {content.machine === 1 ? 'machine slot' : 'machine slots'}</p>
      {!!content.alternatives.length && <p>Alternatives · {content.alternatives.join(' · ')}</p>}
      {fromDraft && <button onClick={() => go(address('', '', '', fromDraft.id))}>Open original research draft</button>}
      <details><summary>Revision details</summary>
        <p>Revision {revision}</p><p>Saved source {selected.source}</p>
        {selected.restoredFrom && <p>Restored from {selected.restoredFrom}</p>}
        {fromDraft && <p>Research draft version {fromDraft.mark}</p>}
      </details>
    </div>
    <ProposalFiling key={revision} {...{ record, workspace, writable, go, reload, disabled, graph, continueRemaining, data, route }} />
    <ProposalLinks {...{ selected, disabled }} decide={latest && !record.aside ? decide : null} />
    {comparison && <Comparison {...{ comparison, selected }} />}
    <div className="rp-grid">
      <section className="rr-panel rr-pad rp-fields" aria-label="Proposed work">
        <h3>Proposed work · {content.items.length}</h3>
        {content.items.map(row => <Item key={workName(row.id)} row={row} />)}
        {!content.items.length && <p>Existing work only</p>}
      </section>
      <section className="rr-panel rr-pad rp-fields" aria-label="Required outputs">
        <h3>Required outputs · {content.outputs.length}</h3>
        {content.outputs.map((row, i) => <Output key={i} row={row} />)}
        {!content.outputs.length && <p>No output specified</p>}
      </section>
    </div>
    <details className="rr-panel rr-pad"><summary>Saved source work · {scope.length}</summary>
      {scope.map(row => <Item key={workName(row.id)} row={row} />)}
    </details>
  </>;
}
