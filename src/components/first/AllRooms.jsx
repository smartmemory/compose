/**
 * AllRooms.jsx — COMP-TABS-ROOMS-1: the "All rooms" sheet. One step from the first screen to every old room, Settings and
 * Alerts, each with a one-line description, plus the seat room line and a bar per seat (words beside every bar, N2).
 * It reads /api/efforts once when it opens (no poll); an unreadable seat source is named, never shown as 0.
 */
import { useEffect, useRef, useState } from 'react';
import { ROOMS, PROJECT_ROOMS, GEAR_VIEW, ROOM_BLURBS, roomViews, roomEntryView } from '../../../lib/view-keys.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { sourceWords } from '../../lib/sourceWords.js';

function pct(room) {
  const n = parseFloat(String(room ?? '').replace('%', ''));
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null;
}

export function SeatBars({ seats, why = null }) {
  if (!seats) return <p className="text-[12px] text-muted-foreground" data-testid="all-rooms-seats">{why ? sourceWords(why, 'seats') : 'Seat room unknown.'}</p>;
  return (
    <div data-testid="all-rooms-seats">
      <p className="text-[12px] text-muted-foreground">{seats.line}</p>
      <ul className="mt-1 space-y-1">
        {(seats.bars ?? []).slice(0, 4).map((b) => {
          const p = pct(b.room);
          return (
            <li key={b.name} className="flex items-center gap-2 text-[12px]">
              <span className="w-20 shrink-0">{b.name}</span>
              <span className="h-1.5 flex-1 rounded bg-muted" aria-hidden="true">{p != null && <span className="block h-full rounded bg-emerald-500" style={{ width: p + '%' }} />}</span>
              <span className="w-24 shrink-0 text-muted-foreground">{b.room == null ? 'unknown' : String(b.room)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function AllRooms({ open, onClose, onViewChange, availability = {}, lastByRoom = {}, alerts = null, seatsDoc }) {
  const [seats, setSeats] = useState({ seats: seatsDoc ?? null, why: null });
  const sheet = useRef(null);
  useEffect(() => {
    if (!open || seatsDoc !== undefined) return undefined;
    let live = true;
    (async () => {
      try {
        const res = await wsFetch('/api/efforts');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const d = await res.json();
        if (live) setSeats({ seats: d.seats ?? null, why: d.sources?.seats?.ok === false ? d.sources.seats.why ?? 'no reason given' : null });
      } catch (e) {
        console.warn('[all-rooms] WARNING seat room could not be read (' + String(e?.message ?? e) + '): the sheet says it is unknown');
        if (live) setSeats({ seats: null, why: String(e?.message ?? e) });
      }
    })();
    return () => { live = false; };
  }, [open, seatsDoc]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { 
      if (e.key !== 'Escape' || sheet.current?.querySelector('[aria-haspopup][aria-expanded="true"]')) return; // its open menu closes first
      e.stopPropagation();
      onClose?.();
     };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);
  // COMP-OVERVIEW-2: a keyboard reader lands in the sheet when it opens and back on the control that opened it when it closes.
  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    sheet.current?.querySelector('[data-testid="all-rooms-close"]')?.focus();
    return () => {
      const now = document.activeElement;
      if (opener?.isConnected && (!now || now === document.body || !now.isConnected || sheet.current?.contains(now))) opener.focus?.();
    };
  }, [open]);
  if (!open) return null;
  const go = (view) => { onViewChange?.(view); onClose?.(); };
  const door = (key, label, blurb, view, off) => (
    <button key={key} type="button" disabled={off} data-testid={'all-rooms-' + key} onClick={() => go(view)}
      className="flex w-full flex-col items-start rounded px-2 py-1.5 text-left hover:bg-muted disabled:opacity-50">
      <span className="text-[13px] font-medium">{label}</span>
      <span className="text-[12px] text-muted-foreground">{off ? 'Not available in this project' : blurb}</span>
    </button>
  );
  const room = (r) => {
    const off = roomViews(r.key, availability, lastByRoom[r.key]).length === 0;
    return door(r.key, r.label, ROOM_BLURBS[r.key] ?? '', off ? null : roomEntryView(r.key, availability, lastByRoom[r.key]), off);
  };
  return (
    <div ref={sheet} role="dialog" aria-label="All rooms" data-testid="all-rooms" className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 pt-12" onClick={onClose}>
      <div className="max-h-[80vh] w-[520px] max-w-[94vw] overflow-y-auto rounded-lg border border-border bg-background p-4 shadow-lg" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold">All rooms</h2>
          <button type="button" data-testid="all-rooms-close" onClick={onClose} className="text-[12px] text-muted-foreground hover:text-foreground">Close</button>
        </div>
        <section aria-label="Rooms">
          {ROOMS.filter((r) => !PROJECT_ROOMS.includes(r.key)).map(room)}
          <p className="mt-2 px-2 text-[11px] uppercase tracking-wide text-muted-foreground">Projects</p>
          {ROOMS.filter((r) => PROJECT_ROOMS.includes(r.key)).map(room)}
          {door('settings', 'Settings', ROOM_BLURBS.settings, GEAR_VIEW, false)}
        </section>
        <section aria-label="Seats" className="mt-3 border-t border-border pt-2">
          <h3 className="mb-1 text-[12px] font-medium">Seats</h3>
          <SeatBars seats={seats.seats} why={seats.why} />
        </section>
        {alerts && <section aria-label="Alerts" className="mt-3 flex items-center gap-2 border-t border-border pt-2"><h3 className="text-[12px] font-medium">Alerts</h3>{alerts}</section>}
      </div>
    </div>
  );
}
