// Merge unchanged fields only. Collections stay together because renames
// can affect dependencies, producers and consumers in the same proposal.
import React from 'react';
import { draftSlot, readDraft } from '../../../lib/formDraft.js';
import { Comparison } from './ProposalReview.jsx';
import { address, workName } from './proposalApi.js';
import { planIdentity } from '../../../../lib/roadmap-reader/plan-projection.js';

export function mergedEdits(before, mine, latest) {
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const next = { ...mine };
  for (const field of ['name', 'brief', 'alternatives', 'workers', 'machine']) {
    if (equal(before[field], mine[field])) next[field] = latest[field];
  }
  const linked = ['target', 'items', 'outputs'];
  if (linked.every(key => equal(before[key], mine[key]))) {
    for (const key of linked) next[key] = latest[key];
  }
  return next;
}

// Retain each revision's own draft. Reopening the proposal must not strand
// edits at an older address or display them as part of the new saved version.
export function ResumeEdits({ workspace, record, go }) {
  if (!record?.id || record.aside || record.selected.revision !== record.current) return null;
  const revision = ['', ...record.history.map(row => row.revision).reverse()].find(at =>
    readDraft(draftSlot(workspace, 'planning proposal', record.id, at, ''))?.content);
  if (revision === undefined) return null;
  return <div className="rr-line">
    <span>You have unsaved changes in this tab.</span>
    <button type="button" onClick={() => go(address(record.id, revision))}>Resume unsaved edits</button>
  </div>;
}

export function ConcurrentChanges({ latest, reviewed, onReview }) {
  return <section aria-label="Concurrent changes" className="rp-fields rr-panel rr-pad">
    <h3>Another edit was saved</h3>
    <p>Review the latest revision below. Your edits remain in the form. Fields you left alone use the latest values.
      Work, its target and outputs stay together. Saving adds a new revision and keeps both earlier versions.</p>
    <Comparison comparison={latest.comparison} selected={latest.selected} />
    <label className="rp-review"><input type="checkbox" checked={reviewed}
      onChange={event => onReview(event.target.checked)} />I reviewed the latest revision</label>
  </section>;
}

// Reuse the titles already in this workspace. A matching code in another
// project cannot supply a title for a different record.
export function workTitles(data) {
  return new Map((data?.features ?? []).map(row => [
    workName(planIdentity(data.workspace, row.id, row.project)), row.title,
  ]));
}

export function ProposalList({ result, go }) {
  const open = result.proposals.filter(row => !row.aside);
  const aside = result.proposals.filter(row => row.aside);
  const show = row => <button key={row.id} data-rm={'proposal-' + row.id} className="rr-line rr-between"
    onClick={() => go(address(row.id, row.revision))}>
    <span>{row.name} · {workName(row.target)}</span><small>Revision {row.saves} · {row.revision.slice(0, 10)}</small>
  </button>;
  return <div className="rr-panel rr-pad rp-fields">
    <h2>Saved proposals</h2>
    {!!result.damaged?.length && <div role="alert" className="rr-warn">
      <p>These records could not be verified. Check the project records before editing them.</p>
      {result.damaged.map(id => <p key={id}>{id}</p>)}
    </div>}
    {!result.proposals.length && !result.damaged?.length && <p>No proposals yet. Start with a brief or an open research draft.</p>}
    {open.map(show)}
    {!!aside.length && <details><summary>Set aside ({aside.length})</summary>
      <div className="rp-fields">{aside.map(show)}</div>
    </details>}
  </div>;
}
