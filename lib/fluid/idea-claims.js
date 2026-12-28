// Source comparison runs only on demand, outside the normal roadmap read.
// Preserve a separate revision for the text archives. Their contents can
// change independently of an enrolled roadmap and never change its status.
import { createHash } from 'node:crypto';
import { statSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { guardedFile } from '../roadmap-entry-read.js';
import { liveRecordsConfig } from '../roadmap-live-records.js';
import { withOwnership, ownership } from '../roadmap-reader/membership.js';
import { scopedSource } from '../roadmap-reader/scope.js';
import { capture } from '../roadmap-reader/snapshot.js';
import { historicalClaims } from '../roadmap-reader/sources.js';
import { reconcileIdeas } from './idea-reconciliation.js';

function archiveFor(root, data, candidates) {
  const config = liveRecordsConfig(root);
  if (!config || (data.portfolio && !data.enrollment)) return null;
  scopedSource(root, config.workspace);
  scopedSource(root, config.source);
  const rules = ownership(root);
  const requested = new Set();
  for (const candidate of candidates) {
    const code = candidate.target.code;
    const local = data.enrollment && code.startsWith(data.project + ':')
      ? code.slice(data.project.length + 1) : code;
    if (local.includes(':') || rules.reason(code) || rules.reason(local)) continue;
    candidate.local = local;
    requested.add(local);
  }
  if (!requested.size) return null;
  const hash = createHash('sha256');
  function read(base, path, limit) {
    const file = guardedFile(path, base);
    if (statSync(file).size > limit) throw Error('Archive too large');
    const bytes = readFileSync(file);
    hash.update(basename(file)).update('\0').update(String(bytes.length)).update('\0').update(bytes);
    return bytes.toString('utf8');
  }
  const archive = historicalClaims(config.workspace, config.source, read, requested);
  if (archive.unavailable || !archive.count) return { unavailable: true };
  return { ...archive, revision: hash.digest('hex') };
}

function mentionLine(entry, id) {
  let fenced = false;
  for (const [i, text] of entry.text.split('\n').entries()) {
    if (/^\s*```/.test(text)) fenced = !fenced;
    if (!fenced && text.match(/\bIDEA-\d+\b/g)?.includes(id)) return entry.line + i;
  }
}

export function compareIdeaClaims(root, review) {
  const data = withOwnership(root, capture(root).data);
  const result = reconcileIdeas(review, data);
  const candidates = [];
  for (const item of result.items) {
    for (const target of item.targets) {
      if (target.state === 'missing' || target.state === 'reference') candidates.push({ item, target });
    }
  }
  if (!candidates.length) return result;
  let archive;
  try {
    archive = archiveFor(root, data, candidates);
  } catch {
    archive = { unavailable: true };
  }
  if (!archive || archive.unavailable) return { ...result, archive: archive ? 'unavailable' : 'unconfigured' };
  const sources = new Map(archive.references.map(row => [row.id, row]));
  for (const { item, target, local } of candidates) {
    const row = sources.get(local);
    if (!row) continue;
    const entry = archive.entries.get(local);
    const mention = mentionLine(entry, item.id);
    target.history = {
      file: basename(row.source.file), line: entry.line, status: row.status,
      ...(mention && { mention }), ...(entry.truncated && { truncated: true }),
    };
    const label = mention ? 'Archive mentions idea' : 'Archive code match';
    if (!item.reasons.includes(label)) item.reasons.push(label);
  }
  return { ...result, archive: archive.revision };
}
