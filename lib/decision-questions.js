// Project records and the operational queue have different writers. Join only
// recorded mirrors and retain both sources if the same ID means different work.
import { groupOf } from './owner-queue-class.js';

const inspect = reason => ({ kind: 'inspect', confirm: false, reason });

function queueAction(row, group, writer) {
  if (!row.version || !row.text.trim()) return inspect('Question or version missing. Check the original request.');
  if (!writer) return inspect('The answer service is unavailable on this host.');
  if (group === 'security') return { kind: 'resolve', confirm: true };
  return row.options?.length ? { kind: 'choose', confirm: true } : { kind: 'reply', confirm: false };
}

function mirrored(record, row) {
  // Reposting an open question changes only its queue row. An explicitly
  // marked copy with the same ID retains the original words and unit.
  if (record.keys?.queue_kind === 'ask') {
    // The queue writer records the opener (80 code points) and initial text
    // (8,000). Reposts can change words and unit. A different recorded writer
    // AND different words are evidence against treating this as the same ask.
    const by = record.created_by || record.transitions?.[0]?.by;
    if (!by || !row.by || row.by === '?' || by === [...row.by].slice(0, 80).join('')) return true;
    const original = [...row.text].slice(0, 8000).join('').trim();
    return !!original && typeof record.text === 'string' && record.text.trim() === original;
  }
  // Older copies have only their timestamp and id. Do not conflate a different body.
  return !record.text && !!row.asked_at && record.transitions?.[0]?.at === row.asked_at;
}

export function decisionQuestions(queue, records, writer = true) {
  const byId = new Map(queue.map(r => [r.id, r]));
  const pending = new Map();
  for (const row of queue) {
    const group = groupOf(row.text);
    if (group === 'fyi' || group === 'decided') continue;
    pending.set(row.id, {
      id: row.id, version: row.version, title: row.text.split('\n')[0].slice(0, 200) || row.id,
      text: row.text, options: row.options ?? [], src: 'owner-queue', at: row.asked_at ?? null,
      action: queueAction(row, group, writer),
      ...(row.unit && { unit: row.unit }), ...(row.default && { recommended: row.default }),
    });
  }
  const project = [];
  for (const r of records) {
    if (r?.kind !== 'ask' || r.state !== 'open' || r.keys?.queue_kind === 'promise') continue;
    const row = byId.get(r.id);
    if (row && mirrored(r, row)) continue;
    const collision = row && pending.get(r.id);
    if (collision) collision.action = inspect('A different project record uses this ID. Check both sources before answering.');
    const at = r.transitions?.at?.(-1)?.at;
    project.push({
      id: r.id, src: 'records', title: String(r.title || r.text || r.id).slice(0, 200),
      text: String(r.text || r.title || ''), options: [], at: at ?? null,
      ...(at && { version: at }), ...(typeof r.keys?.unit === 'string' && r.keys.unit && { unit: r.keys.unit }),
      action: collision ? inspect('A different queue question uses this ID. Check both sources before answering.') :
        inspect(r.keys?.queue_kind === 'ask' ? 'No matching open queue question. Check the project record.' :
        'This request belongs to the project records. Its source has no inline answer action.'),
    });
  }
  return [...pending.values(), ...project];
}
