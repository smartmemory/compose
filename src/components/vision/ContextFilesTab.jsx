// Files for the selected feature, with an independent reader when Wiki is unavailable.
import React, { useState, useEffect, useRef, useLayoutEffect } from 'react';
import { FileText } from 'lucide-react';
import { wsFetch } from '../../lib/wsFetch.js';
import { useNavigation } from '@/lib/navigation.jsx';

/**
 * COMP-ROADMAP-DOC-LINKS-1: the doc a roadmap item opens on double-click: `design.md` when the item lists it, else its first file,
 * else null (the caller opens the feature hub). `item.files` are repo-relative paths (server/feature-scan.js).
 */
export function primaryDocPath(item) {
  const files = Array.isArray(item?.files) ? item.files.filter((f) => typeof f === 'string' && f) : [];
  return files.find((f) => f.split('/').pop() === 'design.md') ?? files[0] ?? null;
}

function useFiles(url) {
  const [result, set] = useState(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    wsFetch(url, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) {
        const refusal = response.status === 403 ? await response.json().catch(() => null) : null;
        if (refusal?.code === 'ComputerOnly') throw Object.assign(new Error('403'), { sentence: refusal.error });
        throw new Error(String(response.status));
      }
      const data = await response.json();
      if (!controller.signal.aborted) set({ url, data });
    }).catch((error) => {
      if (!controller.signal.aborted) set({ url, error: error.message || 'unavailable', sentence: error.sentence });
    });
    return () => controller.abort();
  }, [url]);
  return result?.url === url ? result : null;
}

function FileLabel({ file }) {
  const date = file.modified && new Date(file.modified);
  return (
    <span className="[overflow-wrap:anywhere]">
      <span>{file.name}</span>
      <small className="block text-muted-foreground">
        {Number.isFinite(file.size) && (file.size < 1024 ? file.size + ' B' : (file.size / 1024).toFixed(1) + ' KB')}
        {date && Number.isFinite(date.getTime()) && <time className="block" dateTime={date.toISOString()}
          title={date.toLocaleString()}>{date.toLocaleDateString()}</time>}
      </small>
    </span>
  );
}

function Document({ feature, file, close, refresh }) {
  const dialog = useRef(null);
  const { path, revision } = file;
  const result = useFiles('/api/file?' + new URLSearchParams({ feature, path, revision }));
  const data = result?.data;
  useLayoutEffect(() => {
    const el = dialog.current;
    const source = document.activeElement;
    el.showModal();
    return () => { el.close(); source?.focus(); };
  }, []);
  return (
    <dialog ref={dialog} onCancel={close} aria-label={path}
      className="m-auto w-[min(52rem,94vw)] max-h-[88dvh] rounded-lg bg-background text-foreground border border-border backdrop:bg-black/50">
      <div className="sticky top-0 bg-background p-3 flex items-center justify-between gap-3 border-b border-border">
        <strong className="text-sm break-all">{path}</strong>
        <button type="button" className="p-2 text-sky-500" onClick={close}>Close</button>
      </div>
      <div className="p-4">
        {!result ? <p role="status">Reading document…</p>
          : data?.feature === feature && data.path === path && data.revision === revision && typeof data.content === 'string'
            ? <pre className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm">{data.content}</pre>
            : <div role="alert">
                {result.error === '413' ? 'This document exceeds the 1 MB preview limit.'
                  : result.error === '409' ? 'Document changed. Refresh files before opening it again.'
                    : result.sentence ?? 'This version is unavailable.'}
                <button type="button" className="p-2 underline" onClick={refresh}>Refresh files</button>
              </div>}
      </div>
    </dialog>
  );
}

// An older server can still return its unscoped docs list. Only accept exact folder matches.
function selection(data, feature) {
  if (!data || (data.feature !== undefined && data.feature !== feature)) return null;
  const files = Array.isArray(data) ? data : data.files;
  if (!Array.isArray(files)) return null;
  const prefix = data.feature ? data.prefix : 'docs/features/' + feature + '/';
  if (typeof prefix !== 'string' || !prefix || !prefix.endsWith('/')) return null;
  return files.flatMap((item) => {
    const path = typeof item === 'string' ? item : item?.path ?? item?.name;
    if (typeof path !== 'string' || !path.startsWith(prefix)) return [];
    return [{ path, name: path.slice(prefix.length), revision: item.revision, size: item.size, modified: item.modified ?? item.mtime }];
  });
}

export default function ContextFilesTab({ featureCode, onOpenFile }) {
  const [load, reload] = useState(0);
  const [selected, open] = useState(null);
  const [query, search] = useState('');
  const [limit, show] = useState(40);
  const nav = useNavigation();
  const result = useFiles(featureCode && '/api/files?' + new URLSearchParams({ feature: featureCode, load }));
  const refresh = () => { open(null); reload((n) => n + 1); };
  if (!featureCode) return <p className="p-3">No feature is linked to this item.</p>;
  if (!result) return <p role="status" className="p-3">Loading files…</p>;
  const files = selection(result.data, featureCode);
  if (!files) return (
    <div role="alert" className="p-3">
      {result.error === '404' ? 'Feature folder unavailable.' : result.sentence ?? 'Could not load feature documents.'}
      <button type="button" className="p-2 underline" onClick={refresh}>Retry</button>
    </div>
  );
  // A14-F6: with the Wiki off a click on the name reads the document here, as "Read here" does.
  const readsHere = (file) => result.data.external || !onOpenFile || (!!file.revision && nav?.canNavigate?.('file', file.path) === false);
  const hits = files.filter((f) => f.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="p-2 space-y-1 text-xs">
      <div className="flex items-center justify-between gap-2">
        <strong>Files ({files.length})</strong>
        <button className="p-2 underline" type="button" onClick={refresh}>Refresh</button>
      </div>
      {files.length > 10 && <input type="search" aria-label="Filter feature files" placeholder="Find a file"
        className="w-full p-2 bg-background border border-border rounded" value={query}
        onChange={(e) => { search(e.target.value); show(40); }} />}
      {!hits.length && <p role="status">{files.length ? 'No matching files.' : 'No Markdown files in this folder.'}</p>}
      {hits.slice(0, limit).map((file) => (
        <div key={file.path} className="flex items-center gap-1 border-t border-border">
          <button type="button" className="flex flex-1 min-w-0 gap-2 items-center text-left p-2 hover:bg-accent/10"
            title={file.path} aria-label={file.name} onClick={() => readsHere(file) ? open(file) : onOpenFile(file.path)}>
            <FileText className="w-4 h-4 shrink-0" />
            <FileLabel file={file} />
          </button>
          {file.revision && !result.data.external && onOpenFile &&
            <button type="button" className="shrink-0 p-2 underline" aria-label={'Read here ' + file.name}
              onClick={() => open(file)}>Read here</button>}
        </div>
      ))}
      {hits.length > limit && <button type="button" className="p-2 underline" onClick={() => show(limit + 40)}>
        More files ({hits.length - limit} left)
      </button>}
      {selected && <Document feature={featureCode} file={selected} close={() => open(null)} refresh={refresh} />}
    </div>
  );
}
