import React, { useEffect, useState } from 'react';
import { popoutName } from './popoutName.js';
import { useWorkspace } from '../contexts/WorkspaceContext.jsx';

// Keep file paths on this device, separate for every workspace. Store only
// the path and selection, never an arbitrary URL or file contents.
function read(key) {
  try {
    const rows = JSON.parse(localStorage.getItem(key));
    return Array.isArray(rows) ? rows.filter(row => typeof row?.path === 'string' && row.path &&
      ['item','view','node'].every(k => !row[k] || typeof row[k] === 'string')).slice(0,12) : [];
  } catch { return []; }
}

export function windowLink(row, workspace) {
  const params = new URLSearchParams({popout: row.path, workspace});
  for (const k of ['item','view','node']) if (row[k]) params.set(k, row[k]);
  return '?' + params;
}

export function updateWindowSelection(fields) {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('popout')) return;
  for (const [key,value] of Object.entries(fields)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  window.history.replaceState(window.history.state, '', url);
  window.dispatchEvent(new Event('compose-window-selection'));
}

/** `kept` false: the window shows a refusal, so its address is not added to the list. */
export default function WindowHistory({ path, kept = true }) {
  const { workspace } = useWorkspace();
  const [rows, setRows] = useState([]);
  const key = workspace?.id && 'compose:windows:' + workspace.id;
  useEffect(() => {
    if (!key) return;
    const url = new URL(location.href);
    if (!url.searchParams.has('workspace')) {
      url.searchParams.set('workspace', workspace.id);
      window.history.replaceState(window.history.state, '', url);
    }
    const remember = () => {
      const params = new URLSearchParams(location.search);
      const row = {path, view:params.get('view'), item:params.get('item'), node:params.get('node')};
      const next = [row, ...read(key).filter(r => r.path !== path)].slice(0,12);
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { return; }
      setRows(next);
    };
    const sync = e => { if (e.key === key || !e.key) setRows(read(key)); };
    if (kept) remember(); else setRows(read(key));
    window.addEventListener('storage', sync);
    if (kept) window.addEventListener('compose-window-selection', remember);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('compose-window-selection', remember);
    };
  }, [key, path, kept, workspace?.id]);
  if (!key) return null;
  const forget = name => {
    const next = read(key).filter(r => r.path !== name);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { return; }
    setRows(next);
  };
  return <details className="relative ml-auto text-xs">
    <summary className="cursor-pointer px-2">Recent</summary>
    <div className="absolute right-0 z-50 mt-2 max-h-[60vh] w-80 max-w-[92vw] overflow-auto rounded border border-border bg-background p-2 shadow-lg">
      {rows.map(row => <div className="flex items-center gap-2 p-1" key={row.path}>
        <a className="min-w-0 flex-1 break-all hover:underline" href={windowLink(row,workspace.id)}>{popoutName(row.path)}</a>
        <button type="button" aria-label={'Remove ' + popoutName(row.path) + ' from recent windows'}
          className="p-2 text-muted-foreground" onClick={() => forget(row.path)}>Remove</button>
      </div>)}
      {!rows.length && <p>No recent windows for this workspace.</p>}
    </div>
  </details>;
}
