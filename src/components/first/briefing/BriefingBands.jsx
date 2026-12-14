/** BriefingBands.jsx — COMP-TAB-BRIEFING-1: the three folded bands of the Briefing (Also moving, Done since you looked, Parked). */
import { useRef, useState } from 'react';
import { useEffortsContext } from '../shared/EffortsContext.js';
import Rewrite from '../shared/Rewrite.jsx';
import SourceCite from '../shared/SourceCite.jsx';
import Unfold from '../shared/Unfold.jsx';
import { doneEmptyWords, LEAD_RULE, timeOf } from './briefingRules.js';

const H = ({ children }) => <h3 className="mb-0.5 text-[13px] font-medium text-foreground">{children}</h3>;

/** One line naming every folded effort; a click opens them as ordinary lines (B2). The leading rule shows on hover. */
export function AlsoMoving({ efforts = [] }) {
  const [open, setOpen] = useState(false);
  if (efforts.length === 0) return null;
  return (
    <div data-line="also" data-testid="briefing-also" className="pt-1">
      <button type="button" aria-expanded={open} title={LEAD_RULE} onClick={() => setOpen((o) => !o)}
        className="-mx-2 w-full rounded-md px-2 py-1 text-left text-[13px] text-muted-foreground hover:bg-muted/40">
        <span className="text-foreground">Also moving: </span>{efforts.map((e) => e.name).join('; ')}.
      </button>
      {open && <div className="first-layer space-y-1 pl-2" data-testid="also-open">{efforts.map((e) => <Unfold key={e.id} effort={e} />)}</div>}
    </div>
  );
}

/** Entries seen before the first paint are not new; one that arrives on a later payload fades in (N4). */
function useArrivals(keys, version) {
  const seen = useRef(null);
  const fresh = new Map();
  if (seen.current) for (const k of keys) if (!seen.current.has(k)) fresh.set(k, version);
  seen.current = new Set(keys);
  return fresh;
}

const SHOWN = 3;
export function DoneSince({ done = [], since = null, byId = new Map() }) {
  const ctx = useEffortsContext();
  const [more, setMore] = useState(false);
  const [openId, setOpenId] = useState(null);
  const keyOf = (d) => d.cite + '|' + d.at;
  const fresh = useArrivals(done.map(keyOf), ctx.version);
  const shown = more ? done : done.slice(0, SHOWN);
  const target = openId ? byId.get(openId) : null;
  return (
    <section aria-label="Done since you looked" data-line="done" data-testid="briefing-done">
      <H>Done since you looked</H>
      {done.length === 0 && <p className="text-[13px] text-muted-foreground">{doneEmptyWords(since)}</p>}
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {shown.map((d) => (
          <Rewrite key={keyOf(d)} changeId={fresh.get(keyOf(d)) ?? 0}>
            <button type="button" disabled={!byId.has(d.effort)} aria-expanded={openId === d.effort}
              onClick={() => setOpenId((o) => (o === d.effort ? null : d.effort))}
              className="-mx-2 rounded-md px-2 py-0.5 text-left text-[14px] text-foreground hover:bg-muted/40 disabled:hover:bg-transparent">
              <SourceCite text={d.text} cites={d.cite ? [d.cite] : []} /> <span className="text-[12px] text-muted-foreground">{timeOf(d.at)}</span>
            </button>
          </Rewrite>
        ))}
        {done.length > SHOWN && (
          <button type="button" onClick={() => setMore((m) => !m)} className="text-[12px] text-muted-foreground hover:text-foreground">
            {more ? 'Show fewer' : 'Also finished: ' + done.slice(SHOWN).map((d) => d.text).join('; ')}
          </button>
        )}
      </div>
      {target && <div className="first-layer pt-1" data-testid="done-open"><Unfold key={target.id} effort={target} /></div>}
    </section>
  );
}

export function Parked({ parked = [] }) {
  const [open, setOpen] = useState(false);
  if (parked.length === 0) return <p className="text-[13px] text-muted-foreground" data-line="parked" data-testid="briefing-parked">Nothing is parked in the work map.</p>;
  return (
    <section aria-label="Parked" data-line="parked" data-testid="briefing-parked">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="-mx-2 w-full rounded-md px-2 py-1 text-left text-[13px] text-muted-foreground hover:bg-muted/40">
        <span className="text-foreground">Parked: </span>{parked.map((p) => p.name).join('; ')}.
      </button>
      {open && <ul className="first-layer space-y-0.5 pl-2 text-[13px]" data-testid="parked-open">{parked.map((p) => <li key={p.name}><SourceCite text={p.name} cites={p.cite ? [p.cite] : []} /></li>)}</ul>}
    </section>
  );
}
