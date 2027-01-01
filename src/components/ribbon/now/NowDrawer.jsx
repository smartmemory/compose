/**
 * NowDrawer.jsx — COMP-COCKPIT-RIBBON-NOW-1: the right-hand drawer a WHAT-line count opens on the Day page. One of three
 * lists (`working`, `waiting`, `landed`) with the prototype's headings. Esc, the ✕ and the scrim close it; the caller
 * returns focus to the count. A list whose source is down says "source unavailable", never an empty list; a source
 * still loading says "Loading…" (RULE-FRESH: loading never looks like missing or zero).
 */
import React, { useEffect, useMemo, useRef } from 'react';
import { workingNow, waitingNow, waitingApprovalRows, landedSince, agoWords, sinceWords } from './nowLists.js';
import { smPanel } from '../../cockpit/fleetLogic.js';
import { ownerAsks, waitingApprovals, unreadWords } from '../../cockpit/notify/notifyLogic.js';
import { useNotifySources } from '../../cockpit/notify/useNotifySources.js';
import { openAlertsTray } from '../../cockpit/notify/NotifyChip.jsx';
import EntityLink from '../../shared/EntityLink.jsx';
import { DayMissingSources, DaySourceNotes } from '../DaySourceNotes.jsx';

const UNAVAILABLE = 'source unavailable';
const sec = 'text-[11px] font-semibold uppercase tracking-wide text-muted-foreground m-0 mb-1';
const rowCls = 'flex flex-col gap-0.5 py-1.5 border-b border-border last:border-b-0 text-[13px]';
const sub = 'text-[12px] text-muted-foreground';

const unitText = (r) => [r.unit, r.title].filter(Boolean).join(' · ') || 'no unit named';
// COMP-UI-LINKS-2: the unit id opens the unit (COMP-USABILITY-S4: its record panel where you are, or the Cadence room when the
// setting says board); a row with no unit stays text.
function UnitText({ r }) {
  if (!r.unit) return <>{unitText(r)}</>;
  return (
    <>
      <EntityLink kind="unit" id={r.unit} className="text-[13px] font-sans" />
      {r.title ? ` · ${r.title}` : ''}
    </>
  );
}

function Unavailable({ why = UNAVAILABLE, loading = false }) {
  if (loading) return <p className={`m-0 ${sub}`} role="status" data-testid="now-loading">Loading…</p>;
  return <p className={`m-0 ${sub}`} role="status" data-testid="now-unavailable">{why}</p>;
}

function Working({ rows, now, loading }) {
  if (rows === null) return <Unavailable loading={loading} />;
  if (rows.length === 0) return <p className={`m-0 ${sub}`} data-testid="now-empty">Nothing is running right now.</p>;
  return (
    <ul className="m-0 p-0 list-none" data-testid="now-rows">
      {rows.map((r, i) => (
        <li key={`${r.kind}-${r.lane}-${r.unit}-${i}`} className={rowCls} data-testid="now-row">
          <span><b>{r.lane}</b>: <UnitText r={r} /></span>
          <span className={sub}>{r.kind === 'job' ? 'job' : r.kind === 'compose' ? 'agent' : 'session'} · {r.since === null ? 'start not recorded' : `running ${agoWords(r.since, now)}`}{Number.isFinite(r.quiet) && <span className="text-[hsl(var(--warning-ink))]" data-testid="now-quiet">{` · no output for ${agoWords(now - r.quiet * 1000, now)}`}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

/** One group. It says "None" only when every source of it was read; what could not be read is named beside what is known. */
function WaitingGroup({ id, label, rows, more = [], unread = '', now, onApprovals }) {
  const all = [...(rows ?? []), ...more];
  const unknown = rows === null || (unread && !all.length);
  return (
    <section data-testid={'now-group-' + id}>
      <h3 className={sec}>{label} ({unknown ? '?' : all.length})</h3>
      {rows === null && <Unavailable />}
      {unread && <p className={'m-0 ' + sub} role="status" data-testid={id === 'you' ? 'now-approvals-unread' : 'now-reviews-unread'}>{unread}</p>}
      {rows !== null && !unread && all.length === 0 && <p className={'m-0 ' + sub}>None.</p>}
      {all.length > 0 && (
        <ul className="m-0 p-0 list-none">
          {all.map((r) => (
            <li key={r.key ?? r.unit} className={rowCls} data-testid="now-row">
              <span>{r.key ? <>{r.lane && <><b>{r.lane}</b>: </>}{r.title}</> : <><b>{r.lane ?? '?'}</b>: <UnitText r={r} /></>}</span>
              <span className={sub}>{r.since === null ? 'time not recorded' : 'waiting ' + agoWords(r.since, now)}</span>
            </li>
          ))}
        </ul>
      )}
      {more.length > 0 && <button type="button" className="mt-1 text-[13px] underline"
        data-testid={id === 'you' ? 'now-approvals-open' : id === 'other' ? 'now-other-open' : 'now-reviews-open'} onClick={onApprovals}>
        {id === 'follow-ups' ? 'Open reviews in alerts' : 'Open approvals in alerts'}
      </button>}
    </section>
  );
}

function Waiting({ lists, now, onApprovals }) {
  return (
    <div className="flex flex-col gap-3">
      <WaitingGroup id="review" label="Waiting on review" rows={lists.review} now={now} />
      <WaitingGroup id="you" label="Waiting on you" rows={lists.you} more={lists.approvals} unread={lists.unread} now={now} onApprovals={onApprovals} />
      {!!lists.other.length && <WaitingGroup id="other" label="Other approvals" rows={[]}
        more={lists.other} now={now} onApprovals={onApprovals} />}
      {!!(lists.followUps.length || lists.reviewsUnread) && <WaitingGroup id="follow-ups" label="Cadence follow-ups" rows={[]}
        more={lists.followUps} unread={lists.reviewsUnread} now={now} onApprovals={onApprovals} />}
    </div>
  );
}

function Landed({ data, now, sinceMs, loading }) {
  if (data === null) return <Unavailable why={sinceMs === null ? 'no earlier visit recorded' : UNAVAILABLE} />;
  return (
    <div className="flex flex-col gap-3">
      <section data-testid="now-group-landed">
        <h3 className={sec}>Landed</h3>
        {data.rows.length === 0 ? <p className={`m-0 ${sub}`}>Nothing has landed since then.</p> : (
          <ul className="m-0 p-0 list-none">
            {data.rows.map((r) => (
              <li key={r.unit} className={rowCls} data-testid="now-row">
                <span><b>{r.lane ?? '?'}</b>: <UnitText r={r} /></span>
                <span className={sub}>{r.state} · landed {sinceWords(r.landedAt, now)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section data-testid="now-group-also">
        <h3 className={sec}>Also</h3>
        {data.also === null ? <Unavailable loading={loading} /> : data.also.length === 0 ? <p className={`m-0 ${sub}`}>No deploys or decisions.</p> : (
          <ul className="m-0 p-0 list-none">
            {data.also.map((m, i) => (
              <li key={`${m.kind}-${m.at}-${i}`} className={rowCls} data-testid="now-also-row">
                <span><b>{m.kind === 'decide' ? 'Decision' : m.kind === 'deployFail' ? 'Deploy failed' : 'Deployed'}</b> · {m.lane}: {m.text || <UnitText r={m} />}</span>
                <span className={sub}>{sinceWords(m.at, now)}</span>
              </li>
            ))}
          </ul>
        )}
        {data.alsoPartial && <p className={`m-0 mt-1 ${sub}`} data-testid="now-also-partial">The ribbon window starts after that time, so older deploys and decisions are not listed.</p>}
      </section>
    </div>
  );
}

/**
 * `feed` is DayView's Now feed (`nowData`), the same one the ribbon's NOW words and the phone list read (U2 F1). `sources` is
 * DayView's one source state (`daySources.js`), drawn here whole, as on the desktop and the phone (U3): a kept body or a
 * partial unit index is named above the list it qualifies.
 */
export default function NowDrawer({ kind, onClose, fleet, index, feed, feedLoading = false, agent, updating = false, lastVisitAt = null, now = Date.now(), sources = null, pausedLanes }) {
  const closeRef = useRef(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const { loading: notifyLoading, collected, notify } = useNotifySources();
  const notifyState = notify.state;
  const working = useMemo(() => (kind === 'working' ? workingNow(fleet, feed, agent, now) : null), [kind, fleet, feed, agent, now]);
  const waiting = useMemo(() => {
    if (kind !== 'waiting') return null;
    const owner = ownerAsks(smPanel(fleet, 'queue')?.value, notifyState, now); // COUNT-ONE-1 + NOTIFY-ACTIONS-1: the chip's count and state
    const lists = waitingNow(index ?? { units: [] }, owner ? owner.rows : null, now);
    const approvals = notifyLoading ? null : waitingApprovals(collected, pausedLanes);
    return {
      you: lists?.you ?? null,
      review: Array.isArray(index?.units) ? lists.review : null, // the unit index says nothing about who waits on you
      approvals: waitingApprovalRows(approvals, now),
      other: waitingApprovalRows({ rows: approvals?.other }, now),
      followUps: waitingApprovalRows({ rows: approvals?.followUps }, now),
      reviewsUnread: unreadWords(approvals?.followUpsUnread),
      unread: approvals ? unreadWords(approvals.unread) : 'still reading approvals',
    };
  }, [kind, index, fleet, now, notifyState, notifyLoading, collected, pausedLanes]);
  const landed = useMemo(() => (kind === 'landed' ? landedSince(index, lastVisitAt, feed) : null), [kind, index, lastVisitAt, feed]);

  let title; let line; let body;
  if (kind === 'working') {
    title = working === null ? 'Working' : `${working.length} working`;
    line = 'Agents running a unit right now';
    body = <Working rows={working} now={now} loading={feedLoading} />;
  } else if (kind === 'waiting') {
    // U2 (COUNT-ONE M2): with the owner queue unreadable the total is unknown, so the title never sums it as zero.
    const { review, you, approvals, unread, other, followUps, reviewsUnread } = waiting;
    const mine = you === null || (unread && !(you.length + approvals.length)) ? null : you.length + approvals.length;
    const unknown = [review === null && 'reviews', reviewsUnread && 'Cadence follow-ups', you === null ? 'owner questions' : mine === null && 'approvals'].filter(Boolean).join(' and ');
    title = unknown ? unknown[0].toUpperCase() + unknown.slice(1) + ' unknown' : (review.length + mine + other.length + followUps.length) + ' waiting';
    if (review !== null && mine === null) title = review.length + ' waiting on review, ' + unknown + ' unknown';
    line = 'review ' + (review?.length ?? '?') + ', you ' + (mine ?? '?');
    if (other.length) line += ', other approvals ' + other.length;
    if (followUps.length || reviewsUnread) line += ', Cadence ' + (reviewsUnread ? '?' : followUps.length);
    body = <Waiting lists={waiting} now={now} onApprovals={() => { onClose(); openAlertsTray({ includeEarlier: true }); }} />;
  } else {
    title = landed === null ? 'Landed since you left' : `${landed.rows.length} landed since you left`;
    line = lastVisitAt === null ? 'No earlier visit recorded' : `Since ${sinceWords(lastVisitAt, now)}, newest first`;
    body = updating ? <p role="status">Updating landings…</p> : <Landed data={landed} now={now} sinceMs={lastVisitAt} loading={feedLoading} />;
  }

  return (
    // COMP-USABILITY-S4: a unit link opens the unit's record panel over Day, under this overlay; the list closes so the panel
    // shows (the old jump to the Cadence board also left the list behind). Capture phase: the link stops its own click.
    <div className="fixed inset-0 z-40" data-testid="now-drawer-root"
      onClickCapture={(e) => { if (e.target?.closest?.('[data-entity-kind="unit"]')) setTimeout(() => onClose?.(), 0); }}>
      <button type="button" className="absolute inset-0 bg-black/30 cursor-default" aria-label="Close the list" tabIndex={-1} data-testid="now-scrim" onClick={onClose} />
      <aside role="dialog" aria-modal="true" aria-label={title} data-kind={kind} data-testid="now-drawer" className="absolute right-0 top-0 h-full w-[min(420px,100vw)] bg-background border-l border-border shadow-xl flex flex-col">
        <header className="flex items-start justify-between gap-2 p-3 border-b border-border">
          <div>
            <h2 className="m-0 text-[15px] font-semibold" data-testid="now-title">{title}</h2>
            <p className={`m-0 ${sub}`} data-testid="now-subline">{line}</p>
          </div>
          <button ref={closeRef} type="button" className="text-[14px] text-muted-foreground hover:text-foreground px-1" aria-label="Close" data-testid="now-close" onClick={onClose}>✕</button>
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto p-3">
          <DaySourceNotes sources={sources} className="mb-2" />
          <h3 className={sec} data-testid="now-section">{kind === 'working' ? 'Working now' : kind === 'waiting' ? 'Waiting now' : ''}</h3>
          {body}
          <DayMissingSources sources={sources} className="mt-2" testId="now-source-errors" />
        </div>
      </aside>
    </div>
  );
}
