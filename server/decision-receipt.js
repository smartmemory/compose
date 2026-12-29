// History can be cached. A receipt must describe the current posting and must
// never combine an old answer with fields from a new question under the same id.
import { readFile } from 'node:fs/promises';
import { foldQueueText, versionOf } from '../lib/owner-gates.js';

export async function decisionReceipt(file, { id, version, unit }, res) {
  if (typeof id !== 'string' || !id || typeof version !== 'string' || !version ||
      (unit !== undefined && typeof unit !== 'string')) {
    return res.status(400).json({ message: 'Choose one question and version.' });
  }
  const unavailable = () => res.status(503).json({ message: 'Could not verify the owner queue. Check again before retrying.' });
  let fold;
  try { fold = foldQueueText(await readFile(file, 'utf8')); }
  catch { return unavailable(); }
  if (fold.bad) return unavailable();
  const entry = fold.records.get(id);
  if (!entry) return res.status(404).json({ message: 'This question is no longer available.' });
  const { rec, line } = entry;
  if (rec.kind === 'promise' || !Number.isFinite(rec.ts) || versionOf(rec, line) !== version ||
      (unit !== undefined && unit !== (rec.unit ?? ''))) {
    return res.status(409).json({ message: 'The question or its work changed. Review the latest request.' });
  }
  if (!['open', 'closed'].includes(rec.status)) return unavailable();
  return res.json({
    src: 'owner-queue', id, version, unit: rec.unit ?? null, status: rec.status, asked: String(rec.text ?? ''),
    answered: rec.status === 'closed' ? String(rec.answer ?? '') : '',
    closed_ts: rec.status === 'closed' ? rec.closed_ts ?? null : null,
    outcome: rec.status === 'closed' ? rec.outcome ?? (rec.answer ? 'answered' : null) : null,
  });
}
