/**
 * agent-transcript.js: where Claude keeps the record of a session.
 *
 * An agent reads that record without permission checks and a copy goes into the project, so no caller of a route may name the
 * file. Only the id of the session counts, and only a file that really lies in Claude's own folder.
 */
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

const PLAIN_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** CC_PROJECTS_ROOT for a Claude that keeps its records elsewhere (CLAUDE_CONFIG_DIR). */
export const transcriptsRoot = (env = process.env) => env.CC_PROJECTS_ROOT || join(env.HOME || env.USERPROFILE || '', '.claude', 'projects');

/** The real path of the record of one session, or null: no such file, no plain id, or a file that lies elsewhere. */
export function findTranscript(agentSessionId, root = transcriptsRoot()) {
  if (!PLAIN_ID.test(agentSessionId ?? '')) return null;
  let own;
  let projects;
  try {
    own = realpathSync(root);
    projects = readdirSync(own);
  } catch { return null; }
  const found = projects.flatMap((project) => {
    try {
      const file = realpathSync(join(own, project, agentSessionId + '.jsonl'));
      const about = statSync(file);
      return file.startsWith(own + sep) && about.isFile() ? [{ file, at: about.mtimeMs }] : [];
    } catch { return []; } // not in this folder
  });
  return found.sort((a, b) => b.at - a.at)[0]?.file ?? null; // a session that went on in another folder has two
}
