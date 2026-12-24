/**
 * notify-entry.js — COMP-V2-ACCEPTANCE-FIXES-1 (A08-F3): the one rule for what a write does to an entry of Compose's notify
 * list, used by the server's store (server/notify-state-routes.js) and by the page while its write is on the way
 * (useNotifyState.js), so both show the same thing, and the hash that
 * tells whether a row's source changed. Pure: no file, no network, no clock.
 *
 * An answered row that is acknowledged, snoozed or dismissed keeps its answer in `answered`. Restoring it, or releasing it
 * when its source no longer has it, puts that answer back, so the note survives.
 */

/** FNV-1a 32-bit, hex, over the UTF-8 bytes of the full text. Change detection only: it makes no security claim. */
export function fnv1a(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  let h = 0x811c9dc5;
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** The answer an entry holds: itself, the one kept under a later acknowledge/snooze/dismiss, or null. */
export function answerOf(entry) {
  if (!entry) return null;
  return entry.action === 'answered' ? entry : entry.answered ?? null;
}

/** The entry after `action` (`ack | snooze | dismiss | restore | release`) on `prev` at `at` (ISO), or null for no entry. */
export function nextEntry(prev, { action, until, meta }, at) {
  const answer = answerOf(prev);
  if (action === 'restore') return answer;
  if (action === 'release') {
    if (prev?.action !== 'ack' && prev?.action !== 'dismiss') return prev ?? null;
    if (answer) return answer;
    const { action: was, until: _until, ...rest } = prev;
    return { ...rest, action: 'released', was, at };
  }
  return { action, at, ...(until ? { until } : {}), ...(meta ?? {}), ...(answer ? { answered: answer } : {}) };
}
