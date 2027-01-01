// Read the consequences in the current popup. Only the existing Builds
// confirmation can request a retry, after it checks the same attempt again.
import React, { useEffect, useRef, useState } from 'react';
import { RetryPreview } from '../components/build/RetryPreview.jsx';
import { useNavigation } from '../lib/navigation.jsx';
import { retryTarget } from '../components/build/retryAttempt.js';
import { checkRetry } from '../lib/startBuild.js';

const text = s => typeof s === 'string' && s.trim().length > 0;
const list = (rows, valid) => Array.isArray(rows) && rows.every(valid);
const step = s => text(s?.label) && ['note', 'when', 'why'].every(key => s[key] === undefined || text(s[key]));

// Keep "unknown" distinct from an empty list. Only invalidated can be null
// in a ready reading (contracts/build-retry-preview.schema.json).
export function readablePreview(p) {
  if (!text(p?.why)) return false;
  if (['blocked', 'unavailable'].includes(p.state)) return true;
  return p.state === 'ready' && typeof p.goesOn === 'boolean' && typeof p.digest === 'string' && /^[0-9a-f]{64}$/.test(p.digest)
    && list(p.runAgain, step) && list(p.kept, step) && (p.invalidated === null || list(p.invalidated, step))
    && list(p.conditional, s => step(s) && text(s.when)) && list(p.notRun, s => step(s) && text(s.why))
    && list(p.joins, j => text(j?.label) && ['has', 'needs', 'without'].every(key => list(j[key], text)))
    && list(p.reopens, r => text(r?.label) && list(r.steps, text)) && list(p.notes, text);
}

const unknown = { state: 'unavailable', why: 'Could not verify the retry plan. Refresh builds and check again.' };

function Reading({ row, workspaceId }) {
  const { featureCode, mode, completedAt, flowId } = row;
  const nav = useNavigation();
  const trigger = useRef(null);
  const returning = useRef(null);
  const [answer, set] = useState(null);
  useEffect(() => {
    set(null);
    const controller = new AbortController();
    const { signal } = controller;
    checkRetry({ featureCode, mode, retryOf: { completedAt, flowId: flowId ?? null } }, { workspaceId, signal }).then(
      data => { if (!signal.aborted) set(readablePreview(data) ? data : unknown); },
      error => { if (!signal.aborted) set(error.status === 409
        ? { state: 'blocked', why: 'The attempt no longer matches the latest build. Refresh builds to check its replacement.' }
        : unknown); },
    );
    return () => controller.abort();
  }, [featureCode, mode, completedAt, flowId, workspaceId]);
  // The shell keeps Monitor mounted behind Builds. Recheck on return, then
  // restore the opener only if this exact attempt is still eligible.
  useEffect(() => {
    if (returning.current == null || !answer) return;
    const frame = requestAnimationFrame(() => {
      const button = trigger.current;
      if (button) {
        button.focus({ preventScroll: true });
        const dialog = button.closest('dialog');
        if (dialog) dialog.scrollTop = returning.current;
      }
      returning.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [answer]);
  if (!answer) return <p role="status">Checking this attempt…</p>;
  if (answer.state !== 'ready') return <p role="status">{answer.why}</p>;
  return <div className="retry-reading">
    <strong role="status">{answer.goesOn ? 'Would continue' : 'Would restart'}</strong>
    <RetryPreview preview={answer} />
    {nav?.openRoom && <button type="button" ref={trigger} className="ghost" onClick={event => {
      returning.current = event.currentTarget.closest('dialog')?.scrollTop ?? 0;
      // Never restore focus on the previous answer during reactivation.
      set(null);
      nav.openRoom('build-history', retryTarget(workspaceId, row));
    }}>Review in Builds</button>}
    <small>Preview only. A retry needs your confirmation.</small>
  </div>;
}

export function RetryReading({ row, workspaceId }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>What would run again?</summary>
    {open && <Reading row={row} workspaceId={workspaceId} />}
  </details>;
}
