import { wsFetch } from '../lib/wsFetch.js';

// Some choices have the same key and label. Display the answer once.
export function displayAnswer(answer) {
  const text = String(answer ?? '').replace(/^OWNER \(via cockpit\): /, '');
  const same = /^\(([^)]+)\) (.+)$/.exec(text);
  return same && same[1] === same[2] ? same[2] : text;
}

export async function readReceipt(row, signal) {
  if (row.src !== 'owner-queue' || !row.version) throw new Error('No versioned queue receipt is available.');
  const params = new URLSearchParams({ id: row.id, version: row.version, unit: row.unit || '' });
  const res = await wsFetch('/api/decisions/queue-entry?' + params, { signal, cache: 'no-store' });
  const receipt = await res.json();
  if (!res.ok) throw new Error(receipt?.message || 'Could not verify this answer.');
  if (receipt.src !== row.src || receipt.id !== row.id || receipt.version !== row.version ||
      (receipt.unit || '') !== (row.unit || '') || !['closed', 'open'].includes(receipt.status)) {
    throw new Error('The receipt does not match the selected request.');
  }
  return receipt;
}
