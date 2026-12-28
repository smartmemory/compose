import React from 'react';
import { searchWithInitiative } from '../../../../lib/view-keys.js';
import { stamp } from './model.js';
import { summaryTitle } from './shortlist.js';
import './initiativeReview.css';

export function InitiativeReview({ family, selection, go, open }) {
  const { scope, draft, stale, show, toggle, update } = selection;
  const { pick, error, rows, eligible, name } = scope;
  const groups = [
    ['For planning', rows.filter(r => !r.reason)],
    ['On hold or inactive', rows.filter(r => r.id && r.reason)],
    ['Check source', rows.filter(r => !r.id)],
  ].filter(([, items]) => items.length);
  const extra = [...eligible].filter(id => !draft.picks.includes(id));
  const add = () => {
    update({ ...draft, revision: family.revision, picks: [...draft.picks, ...extra] });
    show(true);
  };
  const close = () => go({ fromInitiative: '', reviewShortlist: '', branch: '', record: '', kept: '' });
  return <section className="rc-reading" aria-label="Held initiative">
    <div className="rr-line rr-between">
      <strong>{name || 'Initiative review'} · {rows.length} steps</strong>
      <small>Held {stamp(family.initiative.observedAt)}</small>
    </div>
    {error ? <p role="alert">{error}</p> : <>
      <div className="rc-segments" aria-hidden="true">
        {groups.map(([label, items]) => <span key={label} data-kind={label} style={{ flex: items.length }} />)}
      </div>
      {rows.some(r => r.entry?.reason === 'missing') && <p className="rr-warn">
        Some sources are outside this view. Open the owning workspace on this server and include it in Compare roadmaps.
      </p>}
      {groups.map(([label, items]) => <details key={label}>
        <summary><i data-kind={label} />{label} · {items.length}</summary>
        <ul>{items.map(({ code, entry, id, reason }) => {
          const picked = draft.picks.includes(id);
          return <li key={code}>
            <div>
              {id ? <button onClick={() => open(entry.match.workspace, entry.match.id)}>{id}</button>
                : <strong>{entry?.source && entry.source + ' / '}{code}</strong>}
              <div>{summaryTitle(entry?.title)}</div>
              {reason && <small>{reason}</small>}
              {!reason && entry.caution && <small>{entry.caution}</small>}
              {!!entry?.later?.length && <small>Needed later · {entry.later.join(', ')}</small>}
            </div>
            {!reason && <button aria-pressed={picked} aria-label={'Shortlist ' + id} disabled={!picked && stale}
              onClick={() => toggle(id)}>{picked ? 'Remove' : 'Add'}</button>}
          </li>;
        })}</ul>
      </details>)}
      <small>Planning only. Check current capacity, file conflicts and approval in the owning workspace.</small>
    </>}
    <div className="rr-line">
      {!!extra.length && <button className="rr-primary" disabled={stale} onClick={add}>Add {extra.length} to shortlist</button>}
      {pick && <a href={searchWithInitiative('?view=first', pick)}>Back to Dependencies</a>}
      <button onClick={close}>Close initiative review</button>
    </div>
  </section>;
}
