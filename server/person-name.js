/**
 * person-name.js: the name a record keeps for the person who did something.
 *
 * The server knows only the account it runs under. Another name is kept, marked as what it is: a claim of the request.
 */
export function personName(named) {
  const account = process.env.USER || '';
  const claim = typeof named === 'string' ? named.trim().slice(0, 120) : '';
  return claim && claim !== account && claim !== 'unknown' ? `${claim} (name not verified)` : account || 'unknown';
}
