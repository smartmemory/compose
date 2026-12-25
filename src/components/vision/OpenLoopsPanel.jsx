/**
 * OpenLoopsPanel.jsx — COMP-OBS-LOOPS right panel (region ④, CONTRACT layout.md).
 *
 * 320px wide, collapsible to 40px icon strip.
 * Per-feature scope — only shows loops for the active featureCode.
 * Collapse state persisted in localStorage as `compose:<featureCode>:openLoopsCollapsed`.
 *
 * Props:
 *   featureCode  {string|null}  — the active feature (panel hides when null)
 *   items        {object[]}     — vision items array (to look up the active item)
 *   onAddLoop    {function}     — (featureCode, {kind, summary, ttl_days, discussion}) => Promise
 *   onResolveLoop{function}     — (featureCode, loopId, {note, discussion?}) => Promise
 *
 * Each question shows the version it was about when opened and when closed, and the link to its discussion when it has one.
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { sortByAge, formatAge, isStaleLoop, loopFailureWords } from './openLoopsPanelLogic.js';
import { notify } from '../cockpit/NotificationBar.jsx';
import { usePrompt } from '@/components/ui/DialogProvider.jsx';
import EntityLink from '../shared/EntityLink.jsx';
import { versionWords } from '../../../lib/work-version-words.js';
import { DISCUSSION_REFUSED, discussionLink } from '../../../lib/discussion-link.js';

const PANEL_WIDTH = 320;
const COLLAPSED_WIDTH = 40;

const KIND_LABELS = {
  deferred: 'Deferred',
  blocked: 'Blocked',
  open_question: 'Question',
};

function getCollapseKey(featureCode) {
  return featureCode ? `compose:${featureCode}:openLoopsCollapsed` : null;
}

function loadCollapsed(featureCode) {
  const key = getCollapseKey(featureCode);
  if (!key) return false;
  // On a phone the open panel leaves no room for the page, so it starts folded there until somebody opens it.
  const byDefault = window.innerWidth < 640;
  try { return (localStorage.getItem(key) ?? String(byDefault)) === 'true'; } catch { return byDefault; }
}

function saveCollapsed(featureCode, value) {
  const key = getCollapseKey(featureCode);
  if (!key) return;
  try { localStorage.setItem(key, value ? 'true' : 'false'); } catch { /* ignore */ }
}

const DISCUSSION_LABEL = 'Link to the discussion (optional)';
const ownLink = (text) => discussionLink(text, window.location.origin);
const linkRefusal = (text) => (text?.trim() && !ownLink(text) ? DISCUSSION_REFUSED : null);

/** "Opened about version abc1234 · Discussion on example.org". A stored text that is no web address is never made a link. */
function About({ word, record }) {
  const link = discussionLink(record.discussion);
  const outside = link && !link.startsWith('/');
  return (
    <p className="text-[11px] text-slate-400 break-words" style={{ margin: '0 0 6px' }}>
      {word} about {versionWords(record.version)}
      {link && <> · <a href={link} className="underline underline-offset-2" {...(outside && { target: '_blank', rel: 'noopener noreferrer' })}>
        {outside ? `Discussion on ${new URL(link).host}` : 'Discussion in Compose'}
      </a></>}
    </p>
  );
}

// ── Add Modal ─────────────────────────────────────────────────────────────────

function AddLoopModal({ onConfirm, onCancel }) {
  const [kind, setKind] = useState('deferred');
  const [summary, setSummary] = useState('');
  const [ttlDays, setTtlDays] = useState('');
  const [discussion, setDiscussion] = useState('');
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy || !summary.trim()) return;
    const refused = linkRefusal(discussion);
    setRefusal(refused);
    if (refused) return;
    setBusy(true);
    await onConfirm({ kind, summary: summary.trim(), ttl_days: ttlDays ? parseInt(ttlDays, 10) : undefined, discussion: ownLink(discussion) ?? undefined });
    setBusy(false);
  };

  return (
    <div
      data-testid="add-loop-modal"
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
      }}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}
    >
      <form
        onSubmit={handleSubmit}
        style={{ background: '#1e1e2e', borderRadius: 8, padding: 24, width: 360, display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        <fieldset disabled={busy} style={{ display: 'contents' }}>
        <h3 style={{ margin: 0, color: '#cdd6f4', fontSize: 14 }}>Add Open Loop</h3>
        <label style={{ color: '#a6adc8', fontSize: 12 }}>
          Kind
          <select
            value={kind}
            onChange={e => setKind(e.target.value)}
            style={{ display: 'block', width: '100%', marginTop: 4, background: '#313244', color: '#cdd6f4', border: '1px solid #45475a', borderRadius: 4, padding: '4px 8px' }}
          >
            <option value="deferred">Deferred</option>
            <option value="blocked">Blocked</option>
            <option value="open_question">Open Question</option>
          </select>
        </label>
        <label style={{ color: '#a6adc8', fontSize: 12 }}>
          Summary (max 280 chars)
          <textarea
            data-testid="add-loop-summary"
            value={summary}
            onChange={e => setSummary(e.target.value)}
            maxLength={280}
            rows={3}
            required
            style={{ display: 'block', width: '100%', marginTop: 4, background: '#313244', color: '#cdd6f4', border: '1px solid #45475a', borderRadius: 4, padding: '4px 8px', resize: 'vertical', boxSizing: 'border-box' }}
          />
        </label>
        <label style={{ color: '#a6adc8', fontSize: 12 }}>
          TTL days (optional, default 90)
          <input
            type="number"
            value={ttlDays}
            onChange={e => setTtlDays(e.target.value)}
            min={1}
            style={{ display: 'block', width: '100%', marginTop: 4, background: '#313244', color: '#cdd6f4', border: '1px solid #45475a', borderRadius: 4, padding: '4px 8px', boxSizing: 'border-box' }}
          />
        </label>
        <label style={{ color: '#a6adc8', fontSize: 12 }}>
          {DISCUSSION_LABEL}
          <input
            type="text"
            inputMode="url"
            value={discussion}
            onChange={e => setDiscussion(e.target.value)}
            style={{ display: 'block', width: '100%', marginTop: 4, background: '#313244', color: '#cdd6f4', border: '1px solid #45475a', borderRadius: 4, padding: '4px 8px', boxSizing: 'border-box' }}
          />
        </label>
        {refusal && <p role="alert" style={{ margin: 0, color: '#f38ba8', fontSize: 12 }}>{refusal}</p>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
          <button type="button" onClick={onCancel} style={{ padding: '6px 16px', background: '#313244', color: '#cdd6f4', border: '1px solid #45475a', borderRadius: 4, cursor: 'pointer' }}>
            Cancel
          </button>
          <button type="submit" data-testid="add-loop-submit" style={{ padding: '6px 16px', background: '#89b4fa', color: '#1e1e2e', border: 'none', borderRadius: 4, cursor: 'pointer', fontWeight: 600 }}>
            Add
          </button>
        </div>
        </fieldset>
      </form>
    </div>
  );
}

// ── Loop row ─────────────────────────────────────────────────────────────────

function LoopRow({ loop, onResolve, nowMs }) {
  const stale = isStaleLoop(loop, nowMs);
  const resolved = !!loop.resolution;

  return (
    <div
      data-testid={`loop-row-${loop.id}`}
      style={{
        padding: '8px 12px',
        borderBottom: '1px solid #313244',
        opacity: resolved ? 0.5 : 1,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 10, color: '#6c7086', background: '#313244', borderRadius: 3, padding: '1px 5px' }}>
          {KIND_LABELS[loop.kind] || loop.kind}
        </span>
        {stale && !resolved && (
          <span data-testid={`stale-badge-${loop.id}`} style={{ fontSize: 10, color: '#f38ba8', background: '#3e1111', borderRadius: 3, padding: '1px 5px' }}>
            &gt;TTL
          </span>
        )}
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {/* COMP-COCKPIT-8: parent feature jump link */}
          {loop.parent_feature && (
            <EntityLink kind="feature" id={loop.parent_feature} label={loop.parent_feature} className="text-[10px]" />
          )}
          <span style={{ fontSize: 10, color: '#6c7086' }}>
            {formatAge(loop.created_at, nowMs)}
          </span>
        </span>
      </div>
      <p style={{ margin: '4px 0 6px', fontSize: 12, color: stale && !resolved ? '#f38ba8' : '#cdd6f4', lineHeight: 1.4 }}>
        {loop.summary}
      </p>
      <About word="Opened" record={loop} />
      {!resolved && (
        <button
          data-testid={`resolve-btn-${loop.id}`}
          onClick={() => onResolve(loop.id)}
          style={{ fontSize: 11, padding: '3px 10px', background: '#313244', color: '#a6e3a1', border: '1px solid #a6e3a1', borderRadius: 3, cursor: 'pointer' }}
        >
          Resolve
        </button>
      )}
      {resolved && (
        <span style={{ fontSize: 11, color: '#a6e3a1' }}>Resolved</span>
      )}
    </div>
  );
}

// ── Main panel ─────────────────────────────────────────────────────────────────

export default function OpenLoopsPanel({ featureCode, items = [], onAddLoop, onResolveLoop }) {
  const prompt = usePrompt(); // COMP-COCKPIT-1
  const [collapsed, setCollapsed] = useState(() => loadCollapsed(featureCode));
  const [historyFor, setHistoryFor] = useState(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Refresh "now" every minute so age labels stay current
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);

  // Restore collapse state when featureCode changes
  useEffect(() => {
    setCollapsed(loadCollapsed(featureCode));
    setHistoryFor(null);
    setShowAddModal(false);
  }, [featureCode]);

  const toggleCollapse = useCallback(() => {
    setCollapsed(prev => {
      const next = !prev;
      saveCollapsed(featureCode, next);
      return next;
    });
  }, [featureCode]);

  // Find the active item and its open loops
  const activeItem = useMemo(() => {
    if (!featureCode || !items) return null;
    return items.find(i => i.lifecycle?.featureCode === featureCode) ?? null;
  }, [featureCode, items]);

  const allLoops = activeItem?.lifecycle?.lifecycle_ext?.open_loops ?? [];
  const openLoops = useMemo(() => sortByAge(allLoops.filter(l => l.resolution == null)), [allLoops]);

  const history = useMemo(() => allLoops.filter(loop => loop.resolution)
    .sort((a, b) => String(b.resolution.resolved_at).localeCompare(String(a.resolution.resolved_at))), [allLoops]);

  const openFeature = useRef(featureCode);
  openFeature.current = featureCode;
  const handleAdd = useCallback(async (fields) => {
    if (onAddLoop) {
      try { await onAddLoop(featureCode, fields); }
      catch (err) {
        console.error('[OpenLoopsPanel] addLoop failed:', err.message);
        notify(`The open loop was not added. ${loopFailureWords(err)}`, 'error');
        return; // what was typed stays
      }
    }
    if (openFeature.current === featureCode) setShowAddModal(false);
  }, [featureCode, onAddLoop]);

  const handleResolve = useCallback(async (loopId) => {
    if (onResolveLoop) {
      const loop = openLoops.find(row => row.id === loopId);
      if (!loop) return;
      const answer = await prompt({
        title: 'Resolve open loop',
        body: `${loop.summary} · This records the resolution for ${featureCode}. Gate approvals stay separate.`,
        label: 'Reason or evidence',
        required: true,
        extra: { label: DISCUSSION_LABEL },
        check: (_note, link) => linkRefusal(link),
      });
      if (answer === null) return; // cancelled
      // Without the app's own window (native fallback) the answer is the reason alone.
      const { value: note, extra } = typeof answer === 'string' ? { value: answer } : answer;
      const discussion = ownLink(extra);
      try { await onResolveLoop(featureCode, loopId, { note, ...(discussion && { discussion }) }); }
      catch (err) {
        console.error('[OpenLoopsPanel] resolveLoop failed:', err.message);
        notify(`The open loop is not closed. ${loopFailureWords(err)}`, 'error');
      }
    }
  }, [featureCode, onResolveLoop, openLoops, prompt]);

  if (!featureCode) return null;

  if (collapsed) {
    return (
      <div
        data-testid="open-loops-panel-collapsed"
        style={{ width: COLLAPSED_WIDTH, background: '#181825', display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: 12, borderLeft: '1px solid #313244', flexShrink: 0 }}
      >
        <button
          data-testid="open-loops-expand-btn"
          onClick={toggleCollapse}
          title={`Open loops (${openLoops.length})`}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#a6adc8', fontSize: 18 }}
        >
          ↺
        </button>
        {openLoops.length > 0 && (
          <span style={{ fontSize: 10, color: '#f5c2e7', marginTop: 4 }}>{openLoops.length}</span>
        )}
      </div>
    );
  }

  return (
    <>
      <div
        data-testid="open-loops-panel"
        style={{ width: PANEL_WIDTH, background: '#181825', display: 'flex', flexDirection: 'column', borderLeft: '1px solid #313244', flexShrink: 0, overflow: 'hidden' }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #313244', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: '#cdd6f4', flex: 1 }}>
            Open Loops {openLoops.length > 0 && <span style={{ color: '#a6adc8' }}>({openLoops.length})</span>}
          </span>
          <button
            data-testid="add-loop-btn"
            onClick={() => setShowAddModal(true)}
            title="Add open loop"
            style={{ background: 'none', border: '1px solid #45475a', color: '#a6e3a1', borderRadius: 4, padding: '2px 8px', cursor: 'pointer', fontSize: 12 }}
          >
            +
          </button>
          <button
            data-testid="open-loops-collapse-btn"
            onClick={toggleCollapse}
            title="Collapse"
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#6c7086', fontSize: 16 }}
          >
            ›
          </button>
        </div>

        {/* Loop list */}
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {openLoops.length === 0 ? (
            <div
              data-testid="open-loops-empty"
              style={{ padding: '16px 12px', color: '#6c7086', fontSize: 12, textAlign: 'center' }}
            >
              No open loops for this feature
              <br />
              <button
                onClick={() => setShowAddModal(true)}
                style={{ marginTop: 8, background: 'none', border: '1px solid #45475a', color: '#a6adc8', borderRadius: 4, padding: '3px 10px', cursor: 'pointer', fontSize: 11 }}
              >
                + Add loop
              </button>
            </div>
          ) : (
            openLoops.map(loop => (
              <LoopRow
                key={loop.id}
                loop={loop}
                onResolve={handleResolve}
                nowMs={nowMs}
              />
            ))
          )}
          {history.length > 0 && (
            <section className="p-3 border-t border-slate-700 text-xs text-slate-200">
              <button type="button" className="underline underline-offset-2"
                aria-expanded={historyFor === featureCode}
                onClick={() => setHistoryFor(historyFor === featureCode ? null : featureCode)}>
                Resolved loops ({history.length})
              </button>
              {historyFor === featureCode && history.map(({ id, summary, resolution, ...loop }) => (
                <article key={id} className="mt-3 space-y-1 break-words">
                  <strong>{summary}</strong>
                  <p className="whitespace-pre-wrap">{resolution.note?.trim() || 'No reason recorded'}</p>
                  <p className="text-slate-400">
                    {resolution.resolved_at && <time dateTime={resolution.resolved_at}>{new Date(resolution.resolved_at).toLocaleString('en-US')}</time>}
                    {resolution.resolved_by && ` · ${resolution.resolved_by}`}
                  </p>
                  <About word="Opened" record={loop} />
                  <About word="Closed" record={resolution} />
                </article>
              ))}
            </section>
          )}
        </div>
      </div>

      {showAddModal && (
        <AddLoopModal
          onConfirm={handleAdd}
          onCancel={() => setShowAddModal(false)}
        />
      )}
    </>
  );
}
