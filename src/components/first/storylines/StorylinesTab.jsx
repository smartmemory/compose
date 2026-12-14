/**
 * StorylinesTab.jsx — COMP-TAB-STORYLINES-1: the Storylines tab. "Waiting on you" first, then one strip per effort (its moments in
 * words with times, newest largest), then what is parked. Nothing here reads a source itself: the payload and the shared pieces do.
 */
import { changeIdOf, useEffortsContext } from '../shared/EffortsContext.js';
import Rewrite from '../shared/Rewrite.jsx';
import SourceCite from '../shared/SourceCite.jsx';
import WaitingOnYou from '../shared/WaitingOnYou.jsx';
import { useState } from 'react';
import Strip from './Strip.jsx';
import { splitEfforts, moreWords } from './storylinesRules.js';
import { STORYLINES_CSS } from './storylinesCss.js';

export default function StorylinesTab({ data }) {
  const ctx = useEffortsContext();
  const [moreOpen, setMoreOpen] = useState(false);
  if (!data) return null;
  const { shown, more } = splitEfforts(data.efforts ?? []);
  const parked = data.parked ?? [];
  return (
    <div data-testid="storylines-tab" className="space-y-3">
      <style>{STORYLINES_CSS}</style>
      {data.opening?.text && (
        <p className="sl-clamp2 text-[15px] text-foreground" data-testid="storylines-opening" title={data.opening.text}>
          <Rewrite changeId={changeIdOf(ctx, 'opening')}><SourceCite text={data.opening.text} cites={data.opening.cites ?? []} /></Rewrite>
        </p>
      )}
      <WaitingOnYou waiting={data.waiting ?? []} />
      <section aria-label="Storylines">
        {shown.length === 0 && more.length === 0 && <p className="text-[13px] text-muted-foreground">No efforts are listed by the sources right now.</p>}
        {shown.map((e) => <Strip key={e.id} effort={e} />)}
      </section>
      {more.length > 0 && (
        <section aria-label="More efforts" data-testid="storylines-more">
          <button type="button" aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)} title={moreWords(more, more.length)} className="sl-clamp2 text-left text-[12px] text-muted-foreground hover:text-foreground">
            {moreOpen ? 'Fold the other efforts' : moreWords(more)}
          </button>
          {moreOpen && <div className="first-layer">{more.map((e) => <Strip key={e.id} effort={e} />)}</div>}
        </section>
      )}
      <section aria-label="Parked" data-testid="storylines-parked" className="border-t border-border/50 pt-2 text-[12px] text-muted-foreground">
        <span className="mr-3 font-medium">Parked</span>
        {parked.length === 0 ? 'Nothing is parked.' : parked.map((p, i) => (
          <span key={p.name + i} className="mr-2 inline-block rounded-full border border-dashed border-border px-2 py-0.5"><SourceCite text={p.name} cites={p.cite ? [p.cite] : []} /></span>
        ))}
      </section>
    </div>
  );
}
