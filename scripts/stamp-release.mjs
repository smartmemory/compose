// npm runs this around `npm pack` and `npm publish` (package.json, prepack and postpack): the package carries its commit.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeStamp, writeStamp } from '../lib/release-identity.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv.includes('--remove')) removeStamp(root);
else {
  const stamp = writeStamp(root);
  if (!stamp) console.warn('WARNING: Git does not name a commit here, so this package will not know its own.');
  else if (stamp.uncommitted) console.warn(`WARNING: packed with changes that commit ${stamp.commit.slice(0, 7)} does not have.`);
}
