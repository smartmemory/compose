import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { openLocalWork } from '../lib/work-control-host.js';

// Read the preview and its content identity from one handle. Bound memory even
// for a long report. An edit outside the visible preview also changes revision.
export async function fileSnapshot(path, cap) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await file.stat();
    const hash = createHash('sha256');
    const head = Buffer.alloc(Math.min(before.size, cap));
    let size = 0;
    for await (const chunk of file.createReadStream({ autoClose:false, end:Math.max(before.size-1,0) })) {
      hash.update(chunk);
      if (size < head.length) chunk.copy(head, size);
      size += chunk.length;
    }
    const after = await file.stat();
    if (before.size !== size || size !== after.size || before.ctimeMs !== after.ctimeMs) {
      throw Object.assign(new Error('File changed while reading. Refresh the unit record.'), { status:409 });
    }
    return { head, size, mtimeMs:before.mtimeMs, revision:hash.digest('hex') };
  } finally {
    await file.close();
  }
}

export function attemptReaders(root, id, dir) {
  const work = openLocalWork(root);
  if (!work) return [];
  const folder = relative(work.projectRoot, dir);
  if (!folder || isAbsolute(folder) || folder.split(sep).includes('..')) return [];
  return work.reviewAttempts().filter(v => v.subject.workspace === work.workspace &&
    v.subject.project === work.project && v.subject.work === id).map(v => ({
      folder, id:v.attempt.attempt, revision:v.attempt.revision,
      input:v.input, result:v.result, verification:v.verification,
    }));
}

// An artifact can legitimately be reused by more than one review. Retain
// every matching role. Do not match job labels, modification time or basename.
export function fileAttempts(file, attempts) {
  if (!file.revision) return [];
  return attempts.flatMap(row => ['input','result','verification']
    .filter(role => row[role]?.locator === row.folder + sep + file.name && row[role].sha256 === file.revision)
    .map(role => ({ id:row.id, revision:row.revision, role })));
}
