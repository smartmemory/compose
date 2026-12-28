/**
 * write-proof.js: how a program of this computer without a key shows its own Compose server that a write is the person's.
 *
 * The server cannot see who sends a request from this computer, and a build may send one too. What a protected build may not
 * do is write outside its copy. So the program puts a small file into one folder of the person and names it in a header.
 * The file says which one request it stands for (the port of the server, the folder of the project, method, address and body),
 * counts for a minute and is used once. So a build that reads it can at most repeat what the person has just asked for, there
 * and not at another Compose or in another project.
 */
import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const PROOF_HEADER = 'x-compose-write-proof';
const GOOD_FOR_MS = 60_000;
const NAME = /^[0-9a-f]{32}$/;

export const bodyDigest = (body = '') => createHash('sha256').update(body).digest('hex');
/** One folder has one name here, whatever link or spelling led to it. */
const folderOf = (project) => realpathSync.native(project);
const statement = ({ port, project, method, path, digest }) => JSON.stringify([Number(port), folderOf(project), method.toUpperCase(), path, digest]);

/** The folder of these files. No command of a build may write it (build-work/limits.js) and no agent reaches it. */
export function proofFolder() {
  const folder = join(homedir(), '.compose', 'server-writes');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return realpathSync(folder);
}

const ageOf = (file) => Date.now() - lstatSync(file).mtimeMs;

/** What a server that never answered has left behind. */
function clearOld(folder) {
  for (const name of readdirSync(folder).filter((entry) => NAME.test(entry))) {
    try { if (ageOf(join(folder, name)) > GOOD_FOR_MS) unlinkSync(join(folder, name)); } catch { /* the server took it meanwhile */ }
  }
}

/** The header for one write to `path` (with its query) of the own server at `port`, about the project in the folder `project`. */
export function proveWrite({ port, project, method, path, body = '' }) {
  const text = statement({ port, project, method, path, digest: bodyDigest(body) });
  const folder = proofFolder();
  clearOld(folder);
  const name = randomBytes(16).toString('hex');
  writeFileSync(join(folder, name), text, { mode: 0o600, flag: 'wx' });
  return { [PROOF_HEADER]: name };
}

/**
 * What `name` proves about this request: 'good', 'elsewhere' (made for another server or project), or 'none'. It is used up by
 * the question. Without the digest of what was really sent there is nothing to compare, and it proves nothing.
 */
export function takeProof(name, { port, project, method, path, digest }) {
  if (!NAME.test(name ?? '')) return 'none';
  const file = join(proofFolder(), name);
  try {
    const stat = lstatSync(file);
    const said = stat.isFile() && stat.uid === (process.getuid?.() ?? stat.uid) && ageOf(file) <= GOOD_FOR_MS && readFileSync(file, 'utf8');
    unlinkSync(file); // of two requests with one name only one gets past this line
    if (!said || !digest) return 'none';
    if (said === statement({ port, project, method, path, digest })) return 'good';
    const [forPort, forProject] = JSON.parse(said);
    return forPort !== Number(port) || forProject !== folderOf(project) ? 'elsewhere' : 'none';
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('[compose] WARNING a write was refused because its proof could not be read: ' + error.message);
    return 'none';
  }
}
