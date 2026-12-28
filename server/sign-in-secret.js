/**
 * sign-in-secret.js: the secret that signs what a paired phone shows for the next quarter of an hour.
 *
 * It lives in the memory of this server and nowhere else: a build on this computer can read the files of a project, and
 * who has this secret could sign in as any paired phone, also from elsewhere. A new server makes a new one. A phone then
 * is refused once and comes back with its own pairing.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

/** folder of the pairing file -> secret. Two stores of one folder in this server are one sign-in. */
const secrets = new Map();

const nameOf = (dir) => { try { return realpathSync(dir); } catch { return resolve(dir); } };

/** The signing secret of one pairing folder: `sign` some text, or `renew` it so that nothing signed before counts. */
export function signInSecret(dir) {
  const renew = () => { secrets.set(nameOf(dir), randomBytes(32)); };
  const current = () => {
    if (!secrets.has(nameOf(dir))) renew();
    return secrets.get(nameOf(dir));
  };
  return { renew, sign: (text) => createHmac('sha256', current()).update(text).digest() };
}
