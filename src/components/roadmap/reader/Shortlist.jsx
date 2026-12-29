import React, { useMemo, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { LaneDiagram } from './LaneDiagram.jsx';
import { WaveSeats } from './WaveSeats.jsx';
import { shortlistPlan, workKey } from './shortlist.js';
import { isOpen } from './schedule.js';
import './parallel.css';
import { OwnerDestinations } from './OwnerReview.jsx';
import './shortlist.css';
import useKeptFilter from '../../../lib/useKeptFilter.js';

export function Pick({ selection, workspace, row }) {
  const id = workKey(workspace, row.id);
  const picked = selection.draft.picks.includes(id);
  if (!picked && !isOpen(row)) return null;
  const action = (picked ? 'Remove from shortlist' : 'Add to shortlist') + ' · ' + id;
  return (
    <button className="rc-pick" title={action} aria-label={action} disabled={!picked && selection.stale}
      aria-pressed={picked} onClick={() => selection.toggle(id)}>
      {picked ? <Check /> : <Plus />}
    </button>
  );
}

export function Shortlist({ selection, family, open, selected, ...navigation }) {
  const { draft, shown, show, temporary } = selection;
  if (!draft.picks.length)
    return selection.scope ? null : <small>Use + beside an open record to compare work across roadmaps in this tab.</small>;
  return (
    <div className="rc-shortlist">
      <button aria-expanded={shown} onClick={() => show(!shown)}>
        {shown ? 'Hide shortlist' : 'Review shortlist'} · {draft.picks.length}
      </button>
      <small role="status">{selection.stale ? 'Sources changed · Review required' :
        temporary ? 'Storage unavailable · Kept in this view only' : 'Private to this tab'}</small>
      {shown && <Preview {...navigation} {...{ selection, family, open, selected }} />}
    </div>
  );
}

function Preview({ selection, family, open, selected, graph: index, ...navigation }) {
  const { draft, stale, update, toggle, view, changeView } = selection;
  const { picks, width } = draft;
  const { path, plan, waves, holds } = useMemo(() => shortlistPlan(index, picks, width), [index, picks, width]);
  const { releaseHolds } = plan;
  const inspect = id => {
    const row = index.byId.get(id);
    if (row) open(row.workspace, row.localId);
  };
  const [kept, keep] = useKeptFilter(['shortlist', 'critical']);
  const critical = kept === 'only';
  const filter = on => keep(on ? 'only' : '');
  const [fleet, compare] = useState(false);
  const [reading, refresh] = useState(0);
  const missing = picks.some(id => !index.byId.has(id) || selection.outside(id));
  return (
    <section className="lane-plan" aria-label="Shortlist preview">
      <Choices {...{ picks, index, inspect, toggle, holds }} />
      {stale ? (
        <div role="status">
          <p>Membership or source records changed. Review the current items before recalculating.
            {missing && ' Restore the missing sources or remove unavailable selections.'}</p>
          <button disabled={missing} onClick={() => update({ ...draft, revision: family.revision })}>Use current readings</button>
        </div>
      ) : <>
        <div className="rr-line lp-facts">
          <strong>{picks.length - holds.size} selected for planning</strong>
          <span>{holds.size} excluded</span>
          {releaseHolds.size > 0 && <span>{releaseHolds.size} on or behind a release hold</span>}
          <span>{path.outside} additional prerequisite{path.outside === 1 ? '' : 's'}</span>
          <span>{path.columns.length} stage{path.columns.length === 1 ? '' : 's'}</span>
          <span>{waves.length} wave{waves.length === 1 ? '' : 's'}</span>
        </div>
        {path.columns.length > 0 && <>
          <Controls {...{ view, changeView, width, critical, filter }} resize={n => update({ ...draft, width: n })} />
          <Schedule {...{ view, waves, plan, path, selected, inspect, critical }} />
          <small>Independent snapshots. Waves separate recorded people, repositories and product files. Missing constraints can hide conflicts. Execution and approvals stay with each owner.</small>
          <div className="rr-line">
            <button aria-expanded={fleet} onClick={() => compare(!fleet)}>{fleet ? 'Hide fleet' : 'Compare with shared fleet'}</button>
            {fleet && <button onClick={() => refresh(n => n + 1)}>Check seats again</button>}
          </div>
          <OwnerDestinations {...navigation} {...{ family, index, picks, holds, width }} temporary={selection.temporary} fromInitiative={selection.fromInitiative} />
          {fleet && <WaveSeats key={reading} workspace={family.root} waves={waves} />}
        </>}
      </>}
    </section>
  );
}

function Controls({ view, changeView, critical, filter, width, resize }) {
  return (
    <div className="rr-line rr-between">
      <div className="rr-line">
        {['Paths', 'Rows', 'Waves'].map(name => (
          <button key={name} aria-pressed={view === name} onClick={() => changeView(name)}>{name}</button>
        ))}
      </div>
      {view !== 'Waves' ? (
        <button aria-pressed={critical} onClick={() => filter(!critical)}>Critical paths only</button>
      ) : (
        <label>Parallel limit{' '}
          <select value={width} onChange={e => resize(Number(e.target.value))}>
            {Array.from({ length: 32 }, (_, i) => <option key={i}>{i + 1}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}

function Schedule({ view, waves, plan, path, selected, inspect, critical }) {
  return view === 'Waves' ? (
    <div className="rc-waves">
      {waves.map(wave => <section key={wave.number}>
        <strong>Wave {wave.number} · {wave.items.length}</strong>
        {wave.items.map(({ row, conflicts, deferred }) => (
          <button key={row.id} data-rm={'wave-' + row.id} onClick={() => inspect(row.id)}>
            <b>{row.id}</b><span title={row.title}>{row.title}</span>
            {!plan.inside(row) && <small>Additional prerequisite</small>}
            {deferred && <small className="rr-warn">{conflicts.length ? 'Shared · ' + conflicts.join(', ') : 'Parallel limit'}</small>}
          </button>
        ))}
      </section>)}
    </div>
  ) : <>
    <small>Arrows point to prerequisites. Orange marks the longest unfinished paths by step count. Dashed cards are outside the selection.</small>
    <LaneDiagram {...{ plan, path, selected, inspect }} rows={view === 'Rows'} criticalOnly={critical} />
  </>;
}

function Choices({ picks, index, inspect, toggle, holds }) {
  return (
        <ul className="rc-picks">
          {picks.map(id => {
            const row = index.byId.get(id);
            return <li key={id}>
              <button disabled={!row} title={row?.title} data-rm={'pick-' + id} onClick={() => inspect(id)}>
                <strong>{id}</strong>{row && <span>{row.title}</span>}
              </button>
              <button aria-label={'Remove ' + id} onClick={() => toggle(id)}><X /></button>
              {holds.has(id) && <small className="rr-warn">{holds.get(id)}</small>}
            </li>;
          })}
        </ul>
  );
}
