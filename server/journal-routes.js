/**
 * journal-routes.js — Journal & changelog cockpit surface (COMP-COCKPIT-9).
 *
 * Routes:
 *   GET  /api/journal?feature=<code>&limit=N   — getJournalEntries passthrough
 *   GET  /api/changelog?feature=<code>&limit=N — getChangelogEntries (note: lib
 *                                                filter key is `code`, normalized here)
 *   POST /api/journal                          — write a journal entry (sensitive token)
 *
 * `limit` must be parsed numerically (parseInt + clamp, same pattern as
 * GET /api/builds) — both lib readers only honor `limit` when it is a number;
 * a raw req.query string is silently ignored.
 *
 * POST derives date (today, local) + slug (slugified summary) and maps
 * `summary` → `summary_for_index`. Storage-level dedup in writeJournalEntry
 * returns `idempotent: true` on a (date, slug) collision; the route retries
 * with -2, -3, … suffixes (≤ 20) so two same-day entries with the same
 * summary produce two distinct files. A page sends a `mark` per note: the same
 * mark with the same words is a second try after a lost answer and gets the
 * first note back, also when the server died before it could remember the mark.
 *
 * Error mapping: 400 on missing summary/sections and on writer errors with
 * code === 'INVALID_INPUT'; anything else (incl. JOURNAL_INDEX_FORMAT) → 500.
 */

import { refusedQuery } from './known-query.js';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { checkOrInsert } from '../lib/idempotency.js';
import { writeJournalEntry, getJournalEntries, renderJournalEntry } from '../lib/journal-writer.js';
import { getChangelogEntries } from '../lib/changelog-writer.js';
import { readDocument } from '../lib/key-files.js';
import { holdsKeys } from './project-files.js';

const MAX_SLUG_RETRIES = 20;

/** Local YYYY-MM-DD (not UTC — journal dates follow the developer's clock). */
function todayLocal() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Slugify a summary to conform to SLUG_RE: /^[a-z0-9][a-z0-9-]*[a-z0-9]$/. */
function slugify(summary) {
  return String(summary)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
}

/** What a person may read. A file error names folders of this computer, so it goes to the server log only. */
function plainError(err, what) {
  if (err?.code === 'JOURNAL_PARTIAL_WRITE' && err.rolledBack && err.cause?.code === 'JOURNAL_INDEX_CHANGED') {
    return 'Someone edited the journal list during the save. Your note was not saved. Please try again.';
  }
  if (err?.code === 'INVALID_INPUT' || err?.code === 'JOURNAL_INDEX_FORMAT' || err?.code === 'JOURNAL_RECOVERY') return err.message;
  console.error(`[journal] ${what}`, err);
  return `${what} The server log has the details.`;
}

/**
 * The writer repairs an interrupted list update. A missing link alone does not justify rewriting the note.
 * Null when the file of that name holds other words, so it is somebody else's note.
 */
async function finishNote(root, entry) {
  const found = await writeJournalEntry(root, entry);
  if (!found.idempotent) return found;
  if (readDocument(found.path) !== renderJournalEntry({ ...entry, session_number: found.session_number })) return null;
  return { ...found, idempotent: false };
}

function parseLimit(raw) {
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), 200) : undefined;
}

/**
 * @param {object} app — Express app
 * @param {{ projectRoot: string|function, requireSensitiveToken: function }} deps
 */
export function attachJournalRoutes(app, { projectRoot, requireSensitiveToken }) {
  const root = () => (typeof projectRoot === 'function' ? projectRoot() : projectRoot);

  app.get('/api/journal', (req, res) => {
    if (refusedQuery(req, res, ['feature', 'limit'], 'The journal')) return;
    try {
      const opts = {};
      const limit = parseLimit(req.query.limit);
      if (limit !== undefined) opts.limit = limit;
      if (req.query.feature) opts.feature_code = String(req.query.feature);
      res.json(getJournalEntries(root(), opts));
    } catch (err) {
      res.status(500).json({ error: plainError(err, 'The journal could not be read.') });
    }
  });

  app.get('/api/changelog', (req, res) => {
    if (refusedQuery(req, res, ['feature', 'limit'], 'The changelog')) return;
    try {
      const opts = {};
      const limit = parseLimit(req.query.limit);
      if (limit !== undefined) opts.limit = limit;
      if (holdsKeys(join(root(), 'CHANGELOG.md')))
        return res.status(403).json({ error: 'The changelog leads to a file that may hold keys, so it is not shown.' });
      // Lib filter key is `code` (vs journal's `feature_code`) — normalized here.
      if (req.query.feature) opts.code = String(req.query.feature);
      res.json(getChangelogEntries(root(), opts));
    } catch (err) {
      res.status(500).json({ error: plainError(err, 'The changelog could not be read.') });
    }
  });

  app.post('/api/journal', requireSensitiveToken, async (req, res) => {
    const body = req.body || {};
    const { summary, feature_code, sections, mark } = body;

    if (typeof summary !== 'string' || summary.trim().length === 0) {
      return res.status(400).json({ error: 'summary is required' });
    }
    if (!sections || typeof sections !== 'object') {
      return res.status(400).json({ error: 'sections is required' });
    }
    for (const key of ['what_happened', 'what_we_built', 'what_we_learned', 'open_threads']) {
      if (typeof sections[key] !== 'string' || sections[key].trim().length === 0) {
        return res.status(400).json({ error: `sections.${key} is required and must be non-empty` });
      }
    }

    if (mark !== undefined && (typeof mark !== 'string' || !mark || mark.length > 200)) {
      return res.status(400).json({ error: 'mark must be a short text' });
    }

    const date = todayLocal();
    const baseSlug = slugify(summary);
    if (!baseSlug) {
      return res.status(400).json({ error: 'summary must contain at least one alphanumeric character' });
    }

    // Write-retry loop: (date, slug) collisions come back idempotent:true;
    // suffix -2, -3, … until a fresh file lands.
    const entry = { sections, summary_for_index: summary, ...(feature_code ? { feature_code } : {}) };
    const write = async (begun) => {
      if (begun?.last) {
        const finished = await finishNote(root(), { ...entry, ...begun.last });
        if (finished) return finished;
      }
      let warning;
      for (let attempt = 1; attempt <= MAX_SLUG_RETRIES; attempt++) {
        const slug = attempt === 1 ? baseSlug : `${baseSlug}-${attempt}`;
        begun?.note({ date, slug });
        const result = await writeJournalEntry(root(), { date, slug, ...entry });
        warning ??= result.warning;
        if (result.idempotent !== true) {
          return warning ? { ...result, warning } : result;
        }
      }
      throw Object.assign(new Error(`journal write: could not find a free slug for "${baseSlug}" after ${MAX_SLUG_RETRIES} attempts`), { code: 'NO_FREE_SLUG' });
    };

    try {
      if (mark === undefined) return res.json(await write());
      const words = createHash('sha256').update(JSON.stringify([summary, feature_code ?? null, sections])).digest('hex');
      const { result } = await checkOrInsert(root(), `journal-note:${mark}:${words}`, write);
      return res.json(result);
    } catch (err) {
      if (err?.code === 'NO_FREE_SLUG') return res.status(500).json({ error: err.message });
      const status = err && err.code === 'INVALID_INPUT' ? 400 : 500;
      return res.status(status).json({ error: plainError(err, 'The entry was not saved.') });
    }
  });
}
