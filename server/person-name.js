/**
 * person-name.js: the name a record keeps for the person who did something.
 *
 * The server knows only the account it runs under. Another name is kept, marked as what it is: a claim of the request.
 * That account is the person at this computer. A request from a phone (`req`) gets the name the phone was paired under.
 */
import { fromPhone } from './auth-middleware.js';

export function personName(named, req) {
  const phone = !!req && fromPhone(req);
  const account = phone ? '' : process.env.USER || '';
  const claim = typeof named === 'string' ? named.trim().slice(0, 120) : '';
  if (claim && claim !== account && claim !== 'unknown') return `${claim} (name not verified)`;
  return account || (phone && req.device?.name ? `${req.device.name} (phone)` : 'unknown');
}
