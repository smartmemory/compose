/**
 * Alerts.jsx — COMP-OVERVIEW-1 (plan section 4, Attention): the Overview's open-alert count, kept apart from decisions,
 * held efforts and held steps. The number is the alert chip's own (notifyLogic.js `chipState` over the shared
 * `useNotifySources` read), so it always equals the rows of the chip's tray, and the button opens that same tray.
 * Owner asks are rows of that tray too: the line names how many of the total they are, so nobody adds them to the
 * decisions count a second time.
 */
import React from 'react';
import { BellRing, ChevronRight } from 'lucide-react';
import { openAlertsTray } from '../components/cockpit/notify/NotifyChip.jsx';

const plural = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many);

/** The words for one reading: null (still reading) | chipState's {state, count, asks, unavailable}. */
export function alertLine(alerts) {
  if (!alerts) return { text: 'Reading alerts…', tone: 'unknown' };
  const down = alerts.unavailable > 0 ? plural(alerts.unavailable, 'source') + ' unavailable' : '';
  if (alerts.state === 'unknown') return { text: 'Alerts unknown', note: down, tone: 'unknown' };
  // No open alert, but an approval whose alert was cleared still waits behind this button.
  if (alerts.state === 'waiting') return { text: alerts.waiting, tone: 'held' };
  if (alerts.state === 'all-clear') return { text: 'No open alerts', tone: 'done' };
  const asks = alerts.asks > 0 ? (alerts.asks === alerts.count ? 'all' : alerts.asks) + ' of them owner asks, already in decisions' : '';
  return { text: plural(alerts.count, 'open alert'), note: [asks, down].filter(Boolean).join(' · '), tone: 'held' };
}

export function AlertCount({ alerts }) {
  const { text, note, tone } = alertLine(alerts);
  return (
    <button onClick={() => openAlertsTray({ includeEarlier: alerts?.state === 'waiting' })} data-testid="overview-alerts" data-state={alerts?.state ?? 'loading'}>
      <BellRing size={18} className={tone} />
      {text}
      {note && <small data-testid="overview-alerts-note"> ({note})</small>}
      <ChevronRight />
    </button>
  );
}

/** Held steps are their own number: a held step can sit inside an effort that is not itself held. */
export function heldPieces(efforts) {
  const rows = [];
  for (const e of efforts) for (const p of e.pieces) if (p.state === 'held') rows.push({ e, p });
  return rows;
}

export const heldSteps = efforts => heldPieces(efforts).length;
