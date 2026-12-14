/**
 * BriefingTab.jsx — COMP-TAB-BRIEFING-1: the Briefing. A spoken opening, Waiting on you, up to four moving efforts, one "Also moving"
 * line, "Done since you looked", one "Parked" line. Every row opens in place through the shared <Unfold> (layers 1 to 4), so depth is the
 * same as in the other two tabs. Built from shared/ pieces only; nothing here reads a store or a route.
 */
import { useMemo } from 'react';
import { changeIdOf, useEffortsContext } from '../shared/EffortsContext.js';
import Rewrite from '../shared/Rewrite.jsx';
import SourceCite from '../shared/SourceCite.jsx';
import Unfold from '../shared/Unfold.jsx';
import WaitingOnYou from '../shared/WaitingOnYou.jsx';
import { AlsoMoving, DoneSince, Parked } from './BriefingBands.jsx';
import { FIT_CLASS, splitEfforts } from './briefingRules.js';

export default function BriefingTab({ data, since = null }) {
  const ctx = useEffortsContext();
  const { lead, also } = useMemo(() => splitEfforts(data.efforts, data.waiting), [data.efforts, data.waiting]);
  const byId = useMemo(() => new Map((data.efforts ?? []).map((e) => [e.id, e])), [data.efforts]);
  return (
    <div className="mx-auto max-w-[880px] space-y-7" data-testid="tab-briefing">
      <h2 className="text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] text-foreground" data-line="opening" data-testid="briefing-opening">
        <Rewrite changeId={changeIdOf(ctx, 'opening')}><SourceCite text={data.opening?.text ?? ''} cites={data.opening?.cites ?? []} /></Rewrite>
      </h2>
      <div data-line="waiting"><WaitingOnYou waiting={data.waiting} /></div>
      <section aria-label="Moving" className="space-y-1" data-testid="briefing-moving">
        {lead.length === 0 && <p className="text-[13px] text-muted-foreground" data-line="moving-none">No effort is waiting on you, held or moving in the sources right now.</p>}
        {lead.map((e) => <div key={e.id} data-line="effort" className={'-mx-2 rounded-md px-2 py-1 hover:bg-muted/40 ' + FIT_CLASS}><Unfold effort={e} /></div>)}
        <AlsoMoving efforts={also} />
      </section>
      <DoneSince done={data.done} since={data.since ?? since} byId={byId} />
      <Parked parked={data.parked} />
    </div>
  );
}
