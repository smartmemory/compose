/**
 * liveOrder.js: the order of the messages of one live connection.
 *
 * The server numbers every message to all pages (`stream: {run, seq}`) and says in every full state how new it is
 * (`revision: {run, number}`). `run` is another one after a restart of the server: numbers of two runs are never compared.
 */

const FULL_STATE = new Set(['hydrate', 'visionState']);

/** One per connection. `judge(msg)` says `old` (do not take it) and `gap` (messages before it are missing). */
export function createLiveOrder() {
  let stream = null;
  let revision = null;

  /** A full state older than the one shown. The same number is not older: gate documents change without a new one. */
  function olderState(msg) {
    if (!FULL_STATE.has(msg.type) || !msg.revision) return false;
    if (revision?.run === msg.revision.run && msg.revision.number < revision.number) return true;
    revision = msg.revision;
    return false;
  }

  function place({ type, stream: at }) {
    if (!at) return {}; // said to this page only
    const last = stream?.run === at.run ? stream.seq : null;
    stream = { run: at.run, seq: Math.max(last ?? at.seq, at.seq) };
    if (last === null || type === 'hydrate') return {};
    return { old: at.seq <= last, gap: at.seq > last + 1 };
  }

  function judge(msg) {
    const { old = false, gap = false } = place(msg);
    return { old: old || olderState(msg), gap };
  }

  return { judge };
}
