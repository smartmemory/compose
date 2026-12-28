// A create may carry a key of the caller's own. Sent again with the same key (a lost answer, a second click) it answers with
// the first record and makes no second one. The record keeps the key, so this holds after a restart too.
import { hash } from '../lib/roadmap-journal.js';

const NAMES = ['requestKey', 'creationKey', 'idempotencyKey', 'idempotency_key', 'clientRequestId', 'requestId'];
const MAX_LENGTH = 200;

const refused = (message) => Object.assign(new Error(message), { status: 400 });

/** `{ key, digest }` of the request, the digest over what it asks for, or null when it carries no key. Throws with `status` 400. */
export function requestKey(req) {
  const body = req.body ?? {};
  const given = [...NAMES.map((name) => body[name]), req.get('Idempotency-Key')].filter((value) => value !== undefined && value !== null);
  if (!given.length) return null;
  if (given.some((key) => typeof key !== 'string' || !key.trim() || key.length > MAX_LENGTH)) {
    throw refused(`The key of a request must be a text of at most ${MAX_LENGTH} characters. Nothing was created.`);
  }
  if (new Set(given).size > 1) throw refused('The request carries different keys. Send one. Nothing was created.');
  return { key: given[0], digest: hash(Object.fromEntries(Object.entries(body).filter(([name]) => !NAMES.includes(name)))) };
}

/** The record in `records` that this request made before, or null. Throws with `status` 409 when its key made another one. */
export function madeBefore(records, request) {
  if (!request) return null;
  for (const record of records) if (record.request?.key === request.key) return sameRequest(record.request, request) && record;
  return null;
}

/** True when both ask for the same. Throws with `status` 409 when they share only the key. */
export function sameRequest(first, request) {
  if (first.digest === request.digest) return true;
  throw Object.assign(new Error('This key already created something else. Send a new key to create this one. Nothing was created.'), { status: 409, keyUsed: true });
}
