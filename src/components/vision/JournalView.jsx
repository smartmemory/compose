import React, { useState, useEffect, useCallback, useRef } from 'react';
import { BookOpen, Plus, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import EmptyState from './shared/EmptyState.jsx';
import LinkedMarkdown from './shared/LinkedMarkdown.jsx';
import EntityLink, { LinkedText } from '../shared/EntityLink.jsx';
import { namesDocument } from '../../lib/entityParts.js';
import { getWorkspaceId, wsFetch } from '../../lib/wsFetch.js';
import { draftSlot, dropDraft, readDraft, saveDraft } from '../../lib/formDraft.js';
import useKeptFilter from '../../lib/useKeptFilter.js';
import { withComposeToken } from '../../lib/compose-api.js';
import { notify } from '../cockpit/NotificationBar.jsx';
import { whyWords } from '../../lib/sourceWords.js';

/**
 * JournalView — Journal & changelog cockpit surface (COMP-COCKPIT-9).
 *
 * Self-fetching (like DocsView): GET /api/journal | /api/changelog on mount
 * and whenever source/feature-filter changes. No store props needed.
 *
 * - Source toggle: journal entries vs changelog entries
 * - Feature filter: exact-match feature code (?feature=<code>)
 * - "New entry" inline form → POST /api/journal (sensitive token)
 */

const SECTION_META = [
  ['what_happened', 'What happened'],
  ['what_we_built', 'What we built'],
  ['what_we_learned', 'What we learned'],
  ['open_threads', 'Open threads'],
];

/** What an entry cannot be written without (server/journal-routes.js). */
const REQUIRED = [['summary', 'Summary'], ...SECTION_META];

/** One mark per note: a second try after a lost answer sends the same one, so the note is stored once. */
const newMark = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const wordsOf = ({ mark: _mark, ...words }) => words;

const EMPTY_FORM = {
  summary: '',
  feature_code: '',
  what_happened: '',
  what_we_built: '',
  what_we_learned: '',
  open_threads: '',
};

export default function JournalView() {
  const [source, setSource] = useKeptFilter(['journal', 'source'], 'journal');         // 'journal' | 'changelog'
  const [featureFilter, setFeatureFilter] = useKeptFilter(['journal', 'feature']);
  const [entries, setEntries] = useState([]);
  const [unplaced, setUnplaced] = useState(0); // damaged entries nobody can tell the feature of, left out by the filter
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // An entry not yet written is kept for the project this view was opened in; the view is made anew for each project.
  const [slot] = useState(() => draftSlot(getWorkspaceId(), 'journal entry'));
  const [form, setForm] = useState(() => ({ ...EMPTY_FORM, ...readDraft(slot) }));
  const [showForm, setShowForm] = useState(() => !!readDraft(slot));
  const edit = (change) => {
    const next = { ...form, ...change, mark: form.mark ?? newMark() };
    setForm(next);
    saveDraft(slot, next, wordsOf(next));
    return next;
  };
  const hasText = Object.values(wordsOf(form)).some(text => text.trim());
  const [submitting, setSubmitting] = useState(false);
  const [tried, setTried] = useState(false); // from the first try on, the parts still empty are marked
  const empty = tried ? REQUIRED.filter(([key]) => !form[key].trim()) : [];
  const marked = (key) => empty.some(([k]) => k === key) ? { 'aria-invalid': true, style: { borderColor: 'hsl(var(--destructive))' } } : {};
  // Monotonic request id: a response only lands if it is still the latest
  // request, so a slow fetch can't overwrite state after the user switches
  // source or edits the filter (and post-write refreshes can't go stale).
  const fetchSeq = useRef(0);

  const fetchEntries = useCallback(async () => {
    const seq = ++fetchSeq.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (featureFilter.trim()) params.set('feature', featureFilter.trim());
      const qs = params.toString();
      const res = await wsFetch(`/api/${source}${qs ? `?${qs}` : ''}`);
      if (!res.ok) {
        const said = (await res.json().catch(() => null))?.error;
        throw new Error(typeof said === 'string' && said ? said : `The ${source} could not be read.`);
      }
      const data = await res.json();
      if (seq !== fetchSeq.current) return; // superseded — drop stale response
      setEntries(data.entries || []);
      setUnplaced(data.unplaced || 0);
    } catch (err) {
      if (seq !== fetchSeq.current) return;
      setError(err.message || String(err));
      setEntries([]);
      setUnplaced(0);
    } finally {
      if (seq === fetchSeq.current) setLoading(false);
    }
  }, [source, featureFilter]);

  useEffect(() => { fetchEntries(); }, [fetchEntries]);

  // Post-write refresh must use the LATEST source/filter, not the closure
  // captured when the submit started — an old closure would issue a
  // numerically-newest but semantically stale request for the old view.
  const fetchRef = useRef(fetchEntries);
  useEffect(() => { fetchRef.current = fetchEntries; }, [fetchEntries]);

  const handleSubmit = async () => {
    setTried(true);
    if (REQUIRED.some(([key]) => !form[key].trim())) return;
    setSubmitting(true);
    const mark = form.mark ?? edit({}).mark;
    const sent = readDraft(slot);
    try {
      const res = await wsFetch('/api/journal', {
        method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          mark,
          summary: form.summary,
          // Pre-filled from the active filter; without it a filtered refresh
          // would hide the just-written (unscoped) entry.
          ...(form.feature_code.trim() ? { feature_code: form.feature_code.trim() } : {}),
          sections: {
            what_happened: form.what_happened,
            what_we_built: form.what_we_built,
            what_we_learned: form.what_we_learned,
            open_threads: form.open_threads,
          },
        }),
      });
      if (!res.ok) {
        let msg = `journal write failed (${res.status})`;
        try {
          const body = await res.json();
          if (body?.error) msg = body.error;
        } catch { /* keep status message */ }
        throw new Error(msg);
      }
      const receipt = await res.json().catch(() => null);
      if (receipt?.warning) notify('Journal entry written. ' + receipt.warning, 'warn', 12000);
      else notify('Journal entry written', 'info');
      dropDraft(slot, sent);
      const typedSince = readDraft(slot);
      if (typedSince) { // typed while the note was on its way: the next note
        typedSince.mark = newMark();
        saveDraft(slot, typedSince, wordsOf(typedSince));
      }
      setForm(typedSince ?? EMPTY_FORM);
      setShowForm(!!typedSince);
      setTried(false);
      fetchRef.current();
    } catch (err) {
      notify(err.message || String(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const toCheck = entries.filter(e => e.problems?.length).length;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-border shrink-0">
        {/* Source toggle */}
        <div className="flex rounded overflow-hidden border border-border" role="group" aria-label="Source">
          {['journal', 'changelog'].map(s => (
            <button
              key={s}
              type="button"
              aria-pressed={source === s}
              onClick={() => setSource(s)}
              className={cn(
                'text-xs px-2 py-0.5 h-6 capitalize cursor-pointer',
                source === s ? 'bg-muted text-foreground' : 'bg-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              {s}
            </button>
          ))}
        </div>

        {/* Feature filter */}
        <input
          type="text"
          placeholder="Filter by feature code…"
          aria-label="Feature filter"
          value={featureFilter}
          onChange={e => setFeatureFilter(e.target.value)}
          className="text-xs px-2 py-0.5 h-6 rounded bg-muted text-foreground border border-border w-44 font-mono"
        />

        <button
          type="button"
          onClick={fetchEntries}
          title="Refresh"
          className="text-xs px-1.5 py-0.5 h-6 rounded bg-muted text-muted-foreground border border-border hover:text-foreground cursor-pointer"
        >
          <RefreshCw className="h-3 w-3" />
        </button>

        <span className="text-[10px] text-muted-foreground">{error ? '' : `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}${toCheck > 0 ? ` · ${toCheck} to check` : ''}`}</span>

        {/* New entry — journal only: changelog writes stay agent/pipeline-owned
            (design §COCKPIT-9), and a write here would refresh the changelog
            feed and "lose" the new journal entry from view. */}
        {source === 'journal' && (
        <button
          type="button"
          onClick={() => setShowForm(v => {
            // Opening: seed the entry's feature code from the active filter.
            if (!v) setForm(f => ({ ...f, feature_code: f.feature_code || featureFilter.trim() }));
            return !v;
          })}
          className="ml-auto flex items-center gap-1 text-xs px-2 py-0.5 h-6 rounded bg-muted text-foreground border border-border hover:bg-accent cursor-pointer"
        >
          <Plus className="h-3 w-3" />
          New entry
        </button>
        )}
      </div>

      <p className="shrink-0 px-3 py-2 text-xs text-muted-foreground">
        {source === 'journal'
          ? 'Journal entries record notes. Saving a note leaves releases, feature status and approvals unchanged.'
          : 'The changelog lists recorded changes. Switch to the journal to add a note.'}
      </p>

      {/* Inline write form (journal source only) */}
      {showForm && source === 'journal' && (
        <div className="px-3 py-2 border-b border-border shrink-0 space-y-1.5" data-testid="journal-write-form">
          <input
            type="text"
            placeholder="Summary (one line)"
            aria-label="Summary"
            value={form.summary}
            onChange={e => edit({ summary: e.target.value })}
            {...marked('summary')}
            className="text-xs px-2 py-1 rounded bg-muted text-foreground border border-border w-full"
          />
          <input
            type="text"
            placeholder="Feature code (optional)"
            aria-label="Feature code"
            value={form.feature_code}
            onChange={e => edit({ feature_code: e.target.value })}
            className="text-xs px-2 py-1 rounded bg-muted text-foreground border border-border w-full font-mono"
          />
          {SECTION_META.map(([key, label]) => (
            <textarea
              key={key}
              placeholder={label}
              aria-label={label}
              rows={2}
              value={form[key]}
              onChange={e => edit({ [key]: e.target.value })}
              {...marked(key)}
              className="text-xs px-2 py-1 rounded bg-muted text-foreground border border-border w-full resize-y"
            />
          ))}
          {empty.length > 0 && (
            <p role="alert" className="text-xs text-destructive">
              Not written yet. Still empty: {empty.map(([, label]) => label).join(', ')}. If there is nothing to say, write "None".
            </p>
          )}
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="text-xs px-2 py-0.5 rounded bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Writing…' : 'Write entry'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs px-2 py-0.5 rounded bg-muted text-muted-foreground border border-border cursor-pointer"
            >
              Cancel
            </button>
            {hasText && !submitting && (
              <button
                type="button"
                onClick={() => { dropDraft(slot); setForm(EMPTY_FORM); setTried(false); }}
                className="text-xs px-2 py-0.5 rounded text-muted-foreground underline hover:no-underline cursor-pointer"
              >
                Clear text
              </button>
            )}
          </div>
        </div>
      )}

      {/* Entry list */}
      <div className="flex-1 overflow-auto">
        {!loading && !error && unplaced > 0 && (
          <p className="px-3 py-2 text-xs text-amber-600 dark:text-amber-400 border-b border-border/50">
            {unplaced === 1 ? '1 more entry names' : `${unplaced} more entries name`} no readable feature and {unplaced === 1 ? 'is' : 'are'} left out by this filter.
          </p>
        )}
        {loading && (
          <div className="py-8 text-center text-[11px] text-muted-foreground">Loading…</div>
        )}
        {!loading && error && (
          <div className="py-8 text-center text-[11px] text-red-400">{whyWords(error) || 'The journal could not be read.'}</div>
        )}
        {!loading && !error && entries.length === 0 && (
          <EmptyState
            icon={BookOpen}
            title={featureFilter.trim() ? 'No entry matches this feature' : source === 'journal' ? 'No journal entries' : 'No changelog entries'}
            description={featureFilter.trim() ? 'Clear the feature filter to see the other entries.' : source === 'journal'
              ? 'Journal entries appear as sessions are written up'
              : 'Changelog entries appear as features ship'}
            className="py-8"
          />
        )}
        {!loading && !error && source === 'journal' && entries.map(e => (
          <JournalEntry key={e.path || `${e.date}-${e.slug}`} entry={e} />
        ))}
        {!loading && !error && source === 'changelog' && entries.map((e, i) => (
          <ChangelogEntry key={`${e.line_number ?? i}`} entry={e} />
        ))}
      </div>
    </div>
  );
}

/** What is wrong with an entry, in the reader's words. Nothing for a good one. */
function Problems({ entry }) {
  if (!entry.problems?.length) return null;
  return (
    <div role="note" className="mt-1 px-2 py-1 rounded text-[11px] bg-amber-500/10 text-amber-600 dark:text-amber-400">
      {entry.problems.map(text => <p key={text}>{text}</p>)}
      {entry.file && <p className="font-mono">{entry.file}</p>}
    </div>
  );
}

function JournalEntry({ entry }) {
  return (
    <div className="px-3 py-2.5 border-b border-border/50">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] text-muted-foreground font-mono">{entry.date ?? 'Date unknown'}</span>
        <span className="text-[10px] text-muted-foreground">Session {entry.session_number ?? 'unknown'}</span>
        {entry.feature_code && (
          <EntityLink kind="feature" id={entry.feature_code} />
        )}
      </div>
      <Problems entry={entry} />
      {entry.summary && (
        <div className="text-xs text-foreground mt-0.5 font-medium"><LinkedText text={entry.summary} /></div>
      )}
      <div className="mt-1.5 space-y-1.5">
        {SECTION_META.map(([key, label]) => (
          entry.sections?.[key] ? (
            <div key={key}>
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
              <LinkedMarkdown content={entry.sections[key]} className="prose prose-invert prose-sm max-w-none text-xs" />
            </div>
          ) : null
        ))}
      </div>
      {entry.closing_line && (
        <div className="mt-1.5 text-[11px] italic text-muted-foreground"><LinkedText text={entry.closing_line} /></div>
      )}
      {!namesDocument(entry.summary, entry.closing_line, ...Object.values(entry.sections ?? {})) && (
        <p className="mt-1.5 text-[11px] text-muted-foreground" data-testid="no-document">No document is linked to this entry.</p>
      )}
    </div>
  );
}

const CHANGELOG_LABELS = [['added', 'Added'], ['changed', 'Changed'], ['fixed', 'Fixed'], ['snapshot', 'Snapshot']];

function ChangelogEntry({ entry }) {
  return (
    <div className="px-3 py-2.5 border-b border-border/50">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] text-muted-foreground font-mono">
          {entry.date_unknown ? 'Date unknown' : entry.date_or_version}
        </span>
        {entry.code && <EntityLink kind="feature" id={entry.code} />}
      </div>
      <Problems entry={entry} />
      {entry.summary && (
        <div className="text-xs text-foreground mt-0.5 font-medium"><LinkedText text={entry.summary} /></div>
      )}
      {entry.body && (
        <div className="mt-1">
          <LinkedMarkdown content={entry.body} className="prose prose-invert prose-sm max-w-none text-xs" />
        </div>
      )}
      {[...CHANGELOG_LABELS.map(([key, label]) => [label, entry.sections?.[key]]), ...Object.entries(entry.unknownLabels ?? {})]
        .filter(([, lines]) => lines?.length > 0)
        .map(([label, lines]) => (
          <div key={label} className="mt-1.5">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
            <LinkedMarkdown content={lines.map(line => `- ${line}`).join('\n')} className="prose prose-invert prose-sm max-w-none text-xs" />
          </div>
        ))}
    </div>
  );
}
