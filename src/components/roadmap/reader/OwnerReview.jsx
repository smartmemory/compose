import React, { useMemo, useState } from 'react';
import { ownerGroups, saveOwnerPlan } from './ownerPlan.js';

export function OwnerDestinations({ family, index, picks, holds, width, go, refresh, onRoadmapSwitch, temporary, fromInitiative }) {
  const groups = useMemo(() => ownerGroups(family, index, picks, holds), [family, index, picks, holds]);
  const [error, report] = useState('');
  if (!go || !groups.length) return null;
  const review = group => {
    let place;
    try {
      place = saveOwnerPlan(group, { ...family, fromInitiative }, width);
    } catch {
      report('This selection could not be saved in this tab. Keep the preview open and check browser storage.');
      return;
    }
    if (group.owner.id !== family.root) return onRoadmapSwitch(group.owner.id, place);
    go(place);
    refresh?.();
  };
  return <section className="rc-owners" aria-label="Owner readiness">
    <strong>Check readiness by workspace</strong>
    <small>Each workspace checks its own prerequisites, jobs and capacity. No work starts here.</small>
    {groups.map(group => {
      const { owner, ids, outside } = group;
      const remote = owner.id !== family.root;
      return <div key={owner.id}>
        {!!ids.length && owner.portfolioOnly && <small>{owner.id} · {ids.length} for planning only. Open this workspace with Switch project to check readiness.</small>}
        {!!ids.length && !owner.portfolioOnly && <button className="rr-primary" disabled={temporary || (remote && !onRoadmapSwitch)}
          data-rm={'review-owner-' + owner.id} onClick={() => review(group)}>
          {remote ? 'Switch to ' + owner.id + ' and review' : 'Review in ' + owner.id} · {ids.length}
        </button>}
        {!!outside.length && <small>{owner.id} · {outside.join(', ')} {outside.length === 1 ? 'stays' : 'stay'} in Portfolio because a prerequisite belongs to another workspace.</small>}
      </div>;
    })}
    {temporary && <small>Workspace review requires tab storage.</small>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function OwnerReview({ batch, data, go, onRoadmapSwitch }) {
  const source = batch?.source;
  const remote = source && source !== data.workspace;
  const back = () => {
    const place = { tab: 'portfolio', fromInitiative: batch?.fromInitiative ?? '', peers: batch?.peers ?? '', reviewShortlist: '1', batch: '',
      item: '', watch: '', wave: '', project: '', target: '', selection: '', cohort: '' };
    if (remote) return onRoadmapSwitch(source, place);
    go(place);
  };
  return <div className="rr-panel rr-pad rr-line rr-between">
    {batch?.ids
      ? <strong>{data.workspace} · {batch.ids.size} from the Portfolio shortlist</strong>
      : <span role="alert">{batch?.error || 'This private selection is unavailable. Reopen it from Portfolio.'}</span>}
    <button onClick={back} disabled={remote && !onRoadmapSwitch}>
      {remote ? 'Switch back to ' + source + ' shortlist' : 'Back to Portfolio'}
    </button>
  </div>;
}
