import React, { useEffect, useRef } from 'react';
import { CAUSE_WORD, UNREAD, expectedLanding, laneReading, lastLanded, minutesWord, nextLines, seatLines, timeLost } from './laneLogic.js';
import { when } from '../ribbonLayout.js';
import { lostWords } from '../../../lib/sourceWords.js';

const H = 'm-0 mb-1 text-[11px] font-semibold tracking-wide text-muted-foreground';
const P = 'm-0 text-[13px] text-foreground';

function Section({ id, title, children }) {
  return <section className="py-2 border-b border-border" data-testid={`drawer-${id}`}><h3 className={H}>{title}</h3>{children}</section>;
}

/** One named value of WHO AND WHERE, with a quieter line below it for where the value comes from. */
function Fact({ id, name, note, children }) {
  return (
    <div className="flex items-baseline gap-2 py-0.5" data-testid={`drawer-${id}`}>
      <dt className="w-[112px] shrink-0 text-[12px] text-muted-foreground">{name}</dt>
      <dd className="m-0 min-w-0 break-words text-[13px] text-foreground">{children}{note && <span className="block text-[12px] text-muted-foreground">{note}</span>}</dd>
    </div>
  );
}

/**
 * LaneDrawer — the right-hand side drawer for one lane (COMP-COCKPIT-RIBBON-LANE-1): NOW, NEXT, EXPECTED LANDING, LAST LANDED,
 * TIME LOST, WHO AND WHERE (seat, what is left of its allowance, session), then the link to the lane page. All wording comes from laneLogic.js; this file only lays it out.
 * Esc is handled by the layer, so it works the same on the page.
 */
export default function LaneDrawer({ lane, live, now, sessions = { status: 'ok', sessions: [] }, worker = null, meter = null, onClose, onOpenPage, onTrend }) {
  const closeRef = useRef(null);
  useEffect(() => { closeRef.current?.focus(); }, []);
  const landing = expectedLanding(lane, now);
  const reading = laneReading(lane, live, now);
  const landed = lastLanded(lane, 3);
  const lost = timeLost(lane);
  const who = seatLines({ lane, worker, meter, live, loading: sessions.status === 'loading', now });
  const noSession = sessions.status !== 'loading' && sessions.sessions.length === 0;
  const sessionNote = !noSession ? null : worker?.session ? 'the session that started this work' : sessions.status === 'ok' ? 'no session found for this lane' : null;
  const causes = Object.entries(lost.byCause).filter(([, m]) => m > 0);
  return (
    <div className="fixed inset-0 z-40" data-testid="lane-drawer-root">
      <div className="absolute inset-0 bg-black/40" data-testid="lane-drawer-scrim" onClick={onClose} />
      <aside role="dialog" aria-modal="true" aria-label={`${lane.lane} lane`} data-testid="lane-drawer"
        className="absolute right-0 top-0 h-full w-[400px] max-w-full bg-card border-l border-border shadow-xl flex flex-col">
        <header className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h2 className="m-0 text-[15px] font-semibold text-foreground">{lane.lane} lane</h2>
          <button ref={closeRef} type="button" aria-label="Close lane drawer" data-testid="lane-drawer-close" onClick={onClose}
            className="text-[14px] text-muted-foreground hover:text-foreground px-2 py-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring">✕</button>
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto px-4">
          <Section id="now" title={reading.title}><p className={P}>{reading.line}</p></Section>
          <Section id="next" title="NEXT">{nextLines(lane, live).map((t, i) => <p key={i} className={P}>{t}</p>)}</Section>
          <Section id="landing" title="EXPECTED LANDING">
            <p className={P}>{landing.text}</p>
            {landing.sub && <p className="m-0 text-[12px] text-muted-foreground">{landing.sub}</p>}
          </Section>
          <Section id="landed" title="LAST LANDED">
            {landed.length === 0 && <p className={P}>{lane.unread ? UNREAD : 'nothing landed in this window'}</p>}
            {landed.map((l) => (
              <p key={`${l.unit}${l.at}`} className={P} data-testid="drawer-landed-row">{l.title} <span className="text-muted-foreground text-[12px]">· {when(l.at, now)} · {l.live}</span></p>
            ))}
          </Section>
          <Section id="lost" title="TIME LOST">
            {causes.length === 0 && lost.notRecorded === 0 && <p className={P}>none in this window</p>}
            {causes.map(([c, m]) => <p key={c} className={P} data-testid="drawer-lost-row">waiting on {CAUSE_WORD[c] || c}: {minutesWord(m)}</p>)}
            {lost.notRecorded > 0 && <p className="m-0 text-[13px] text-muted-foreground" data-testid="drawer-lost-notrecorded">not recorded: {minutesWord(lost.notRecorded)}</p>}
          </Section>
          <Section id="who" title="WHO AND WHERE">
            <dl className="m-0">
              <Fact id="seat" name="Seat" note={who.note}>{who.seat}</Fact>
              <Fact id="five" name="5-hour allowance">{who.five}</Fact>
              <Fact id="seven" name="7-day allowance">{who.seven}</Fact>
              <Fact id="session" name="Session" note={sessionNote}>
                {sessions.status === 'loading' && <span data-testid="drawer-sessions-loading">reading…</span>}
                {sessions.sessions.map((s) => <span key={s.name} className="block">{s.name} <span className="text-muted-foreground text-[12px]">· {s.busy ? 'busy' : 'idle'}</span></span>)}
                {noSession && (worker?.session ?? 'unknown')}
              </Fact>
            </dl>
            {sessions.status === 'unavailable' && <p className="m-0 text-[12px] text-muted-foreground" data-testid="drawer-sessions-unavailable">{lostWords('The list of sessions', sessions.reason)}</p>}
          </Section>
        </div>
        <footer className="flex flex-wrap gap-4 px-4 py-3 border-t border-border">
          {onTrend && <button type="button" className="text-[13px] text-primary underline" onClick={onTrend}>View lane trends</button>}
          <button type="button" data-testid="lane-open-page" onClick={onOpenPage}
            className="text-[13px] text-foreground hover:underline focus-visible:underline outline-none">Open lane page ▸</button>
        </footer>
      </aside>
    </div>
  );
}
