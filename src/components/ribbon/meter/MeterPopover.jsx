import ExpandVisual from '../../ExpandVisual.jsx';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

const W = 300;
const GAP = 8;

/**
 * MeterPopover — one small card anchored at `rect` (the clicked seat row or money block). The same rules as
 * RIBBON-MARKS-1's MarkPopover: Esc, a press outside, a scroll elsewhere and a resize close it, focus moves in on open and
 * the layer puts it back on the trigger on close, no animation (so reduced motion needs no case). It renders a meterCards
 * card (`rows`, `bars`, `link`); `onLink()` runs the link.
 */
/**
 * U3 (DV#19): the closed hours today as bars with 2 px gaps, the peak bar labelled with its dollars, and the hour still open
 * marked "now" as an empty dashed slot after the last bar (it has no closed total yet). Each bar keeps its hover tooltip.
 */
export function HourBars({ bars }) {
  const peak = bars.hours.reduce((best, b, i) => (Number.isFinite(b.usd) && (best < 0 || b.usd > bars.hours[best].usd) ? i : best), -1);
  const first = bars.hours[0]?.label;
  return (
    <div className="mt-2" role="img" aria-label={`Spend by closed hour today${peak >= 0 ? `, peak $${Math.round(bars.hours[peak].usd)} at ${bars.hours[peak].label}:00` : ''}`} data-testid="meter-popover-bars">
      <div className="mt-4 flex h-10 items-end gap-0.5">
        {bars.hours.map((b, i) => (
          <div key={i} className="relative flex h-full flex-1 items-end">
            {i === peak && (
              <span className="absolute -top-4 left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] font-semibold tabular-nums text-foreground" data-testid="meter-bar-peak">
                ${Math.round(b.usd)}
              </span>
            )}
            {!Number.isFinite(b.usd) ? <span title="No recorded spend">?</span> : <div title={`${b.label}:00 $${Math.round(b.usd)}`} data-testid="meter-bar" className="w-full rounded-sm bg-primary" style={{ height: `${bars.max > 0 ? Math.max(4, (b.usd / bars.max) * 100) : 4}%` }} />}
          </div>
        ))}
        <div className="h-full flex-1 rounded-sm border border-dashed" style={{ borderColor: 'var(--rb-accent)' }} title="this hour, still open" data-testid="meter-bar-now" />
      </div>
      <div className="mt-0.5 flex justify-between text-[11px] tabular-nums text-muted-foreground" aria-hidden="true">
        <span>{first !== undefined ? `${first}:00` : ''}</span><span style={{ color: 'var(--rb-accent)' }}>now</span>
      </div>
    </div>
  );
}

export default function MeterPopover({ card, rect, onClose, onLink }) {
  const ref = useRef(null);
  const [showHours, setShowHours] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    const h = ref.current ? ref.current.offsetHeight : 0;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(GAP, Math.min((rect?.left ?? 0) + (rect?.width ?? 0) / 2 - W / 2, vw - W - GAP));
    const below = (rect?.bottom ?? 0) + GAP;
    // The meter sits at the bottom of the page, so the card opens upward when there is no room below.
    const top = below + h > vh - GAP ? Math.max(GAP, (rect?.top ?? 0) - h - GAP) : below;
    setPos({ left, top });
  }, [rect, card, showHours]);

  useEffect(() => { ref.current?.querySelector('button')?.focus(); }, [card.kind, card.id]);

  useEffect(() => {
    const inside = (t) => ref.current && ref.current.contains(t);
    const onKey = (e) => { if (e.key === 'Escape' && !ref.current?.hasAttribute('data-expanded-visual')) { e.stopPropagation(); onClose('esc'); } };
    const onDown = (e) => { if (!inside(e.target)) onClose('outside'); };
    const onScroll = (e) => { if (!inside(e.target)) onClose('scroll'); };
    const onResize = () => { if (!ref.current?.hasAttribute('data-expanded-visual') && document.fullscreenElement !== ref.current) onClose('resize'); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [onClose]);

  return (
    <div ref={ref} data-visual="meter" role="dialog" aria-label={card.title} tabIndex={-1} data-testid="meter-popover" data-kind={card.kind}
      className="fixed z-50 max-h-[calc(100dvh-16px)] overflow-auto rounded-lg border border-border bg-card p-3 text-[12px] shadow-lg outline-none"
      style={{ left: pos.left, top: pos.top, width: W }}>
      {card.bars && <ExpandVisual name="Hourly spend" />}
      <div className="font-bold text-foreground" data-testid="meter-popover-title">{card.title}</div>
      <dl className="m-0 mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5" data-testid="meter-popover-rows">
        {card.rows.map((r) => (
          <React.Fragment key={r.label}>
            <dt className="text-muted-foreground">{r.label}</dt>
            <dd className={`m-0 ${r.missing ? 'text-muted-foreground' : 'text-foreground'}`} data-testid={`meter-row-${r.label}`} data-missing={r.missing ? 'true' : undefined}>{r.value}</dd>
          </React.Fragment>
        ))}
      </dl>
      {card.bars && <>
        <HourBars bars={card.bars} />
        <details onToggle={e => setShowHours(e.currentTarget.open)} className="mt-1">
          <summary className="cursor-pointer">Closed hours · {Intl.DateTimeFormat().resolvedOptions().timeZone}</summary>
          <table className="w-full tabular-nums" aria-label="Closed hourly spend">
            <thead><tr><th className="text-left">Hour starting</th><th className="text-right">USD</th></tr></thead>
            <tbody>{card.bars.hours.map(b => <tr key={b.start}>
              <th scope="row" className="text-left font-normal"><time dateTime={b.start}>
                {new Date(b.start).toLocaleString('en-US',{month:'short',day:'numeric',hour:'2-digit',hourCycle:'h23',minute:'2-digit',timeZoneName:'shortOffset'})}
              </time></th>
              <td className="text-right">{Number.isFinite(b.usd) ? b.usd.toFixed(2) : 'Unknown'}</td>
            </tr>)}</tbody>
          </table>
          <p>The current hour is still open.</p>
        </details>
      </>}
      <div className="mt-2">
        <button type="button" data-testid="meter-popover-link" className="text-[12px] text-muted-foreground hover:text-foreground hover:underline focus-visible:underline outline-none" onClick={onLink}>
          {card.link.label}
        </button>
      </div>
    </div>
  );
}
