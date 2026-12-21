import { useEffect, useMemo, useRef, useState } from 'react';
import WikiSourceLine from './WikiSourceLine.jsx';
import { NoteBody } from '@wiki/components';
import { diffLines } from 'diff';
import { parseDocument } from 'yaml';

function headerOf(text) {
  const block = text?.match(/^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/)?.[0];
  if (!block || !/^[^#\s:][^:\n]*:(?:\s|$)/m.test(block)) {
    return { invalid: /^(?:\uFEFF)?---[ \t]*\r?\n[\w-]+:/.test(text) };
  }
  try {
    const yaml = block.split(/\r?\n/).slice(1).join('\n').replace(/(?:---|\.\.\.)\s*$/, '');
    return { block, invalid: !!parseDocument(yaml, { prettyErrors: false }).errors.length };
  } catch { return { invalid: true }; }
}

function compare(before, after) {
  const changes = diffLines(before, after, { maxEditLength: 500, timeout: 100 });
  return changes?.map(part => part.value.split(/\n(?!$)/).map(line =>
    (part.added ? '+ ' : part.removed ? '- ' : '  ') + line).join('\n')).join('') ?? 'Changes too large to compare here.';
}

function Revisions({ client, workspace, note }) {
  const [result, setResult] = useState(null);
  const [index, setIndex] = useState(1);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    client.noteHistory({ workspace, id: note.doc_id }).then(data => {
      if (!live) return;
      const versions = data?.versions;
      if (data?.workspace !== workspace || data.doc_id !== note.doc_id || typeof data.partial !== 'boolean' ||
          !Array.isArray(versions) || versions.length > 12 ||
          versions.some(v => typeof v?.text !== 'string' || typeof v.sha !== 'string' ||
            !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v.sha) || typeof v.date !== 'string' || !Number.isFinite(Date.parse(v.date))) ||
          (versions.length && versions[0].text !== note.text)) throw new Error('Invalid history');
      setResult(data);
    }).catch(() => { if (live) setResult({ failed: true }); });
    return () => { live = false; };
  }, [attempt, client, workspace, note]);
  const selected = result?.versions?.[index];
  const comparison = useMemo(() => selected && compare(selected.text, note.text), [selected, note.text]);
  if (!result) return <p role="status">Loading history…</p>;
  if (result.failed) return <button className="underline" onClick={() => { setResult(null); setAttempt(n => n + 1); }}>Retry revision history</button>;
  return <>
    {result.partial && <p role="status">Only part of the history is available.</p>}
    {!selected ? <p>No earlier revisions available.</p> : <>
      <select className="my-2 bg-background" aria-label="Earlier revision" value={index} onChange={e => setIndex(Number(e.target.value))}>
        {result.versions.slice(1).map((v, i) => <option key={i} value={i + 1}>{new Date(v.date).toLocaleString()} · {v.sha.slice(0, 10)}</option>)}
      </select>
      <details><summary>Compare with index</summary><pre className="whitespace-pre-wrap">{comparison}</pre></details>
      <details><summary>Earlier text</summary><pre className="whitespace-pre-wrap">{selected.text}</pre></details>
    </>}
  </>;
}

const slug = s => s.trim().toLowerCase().replace(/\s+/g, '-');
function Markdown({ doc, note, onNavigate, hrefFor }) {
  const root = useRef(null);
  const [missing, setMissing] = useState(false);
  const { invalid, block } = useMemo(() => headerOf(note.text), [note.text]);
  function jump(anchor) {
    if (!anchor) return;
    const isBlock = anchor.startsWith('^');
    const hit = Array.from(root.current.querySelectorAll(isBlock ? 'p,li,blockquote' : 'h1,h2,h3,h4,h5,h6'))
      .find(el => isBlock ? el.textContent.trim().split(/\s+/).at(-1) === anchor : slug(el.textContent) === slug(anchor));
    setMissing(!hit);
    if (hit) {
      hit.tabIndex = -1;
      hit.focus({ preventScroll: true });
      hit.scrollIntoView?.({ block: 'start' });
    }
  }
  useEffect(() => { if (root.current) jump(doc.anchor); }, [doc.anchor]);
  if (invalid) return <><p role="status">Invalid frontmatter. Showing original text.</p><pre className="whitespace-pre-wrap">{note.text}</pre></>;
  return <>
    {block && <details><summary>Frontmatter</summary><pre className="whitespace-pre-wrap">{block}</pre></details>}
    {missing && <p role="status">Heading or block unavailable in this document.</p>}
    <div ref={root} className="wiki-markdown" onClick={event => {
      const link = event.target.closest('a[href^="#"]');
      if (!link || event.defaultPrevented) return;
      event.preventDefault();
      try { jump(decodeURIComponent(link.hash.slice(1))); } catch { setMissing(true); }
    }}>
      <NoteBody text={note.text.slice(block?.length || 0)} path={note.path} source={note.source_id}
        workspace={doc.workspace} onNavigate={onNavigate} hrefFor={hrefFor} />
    </div>
  </>;
}

export default function WikiDocument({ client, doc, onNavigate, hrefFor }) {
  const { workspace, docId } = doc;
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [history, setHistory] = useState(false);
  useEffect(() => {
    let live = true;
    client.note({ workspace, id: docId }).then(data => {
      if (!live) return;
      if (data?.workspace !== workspace || data.note?.doc_id !== docId ||
        (data.note.text != null && typeof data.note.text !== 'string')) throw new Error('Invalid note');
      setResult(data);
    }).catch(error => { if (live) setResult({ missing: error.code === 'not_found' }); });
    return () => { live = false; };
  }, [attempt, client, workspace, docId]);
  if (!result) return <p role="status">Loading document…</p>;
  const { note } = result;
  if (!note) return <div role="alert" className="p-4">{result.missing ? 'Document not found.' : 'Could not load this document.'}
    <button className="ml-2 underline" onClick={() => { setResult(null); setAttempt(n => n + 1); }}>Retry document</button></div>;
  const { provenance: info, classification } = note;
  return <>
    {doc.line && !doc.ledgerPath && <WikiSourceLine key={doc.line} indexedNote={note} line={doc.line} />}
    <article className="min-h-0 flex-1 overflow-auto break-words p-5">
      <div className="mx-auto max-w-4xl space-y-3">
        <h1 className="text-2xl font-bold">{note.title || note.path}</h1>
        <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
          {note.kind}
          <a className="underline" href={hrefFor({ kind: 'source', workspace, source: note.source_id })} target="_blank" rel="noopener" referrerPolicy="origin">{note.path}</a>
          {note.mtime}
          {note.feature_ids?.map(featureId => <button className="underline" key={featureId} onClick={() => onNavigate({ kind: 'feature', featureId })}>{featureId}</button>)}
        </div>
        {info && <details className="text-sm" onToggle={e => setHistory(e.currentTarget.open)}>
          <summary>Source history</summary>
          <p>{[note.source_id, info.text_source, info.author, info.git_sha].filter(Boolean).join(' · ')}</p>
          {info.content_revision != null && <p>Content revision {info.content_revision}</p>}
          {classification?.reason && <p>Classification · {classification.reason.replaceAll('_', ' ')} · {classification.rule_id} · {classification.classifier_version}</p>}
          {/\bsupersed(?:e[ds]?|ing)\b/i.test(note.text) && <p>Check frontmatter for declared relationships. Mentions in text alone do not establish supersession.</p>}
          {history && info.text_source === 'body' && !note.text_truncated && /\.md$/i.test(note.path) &&
            <Revisions client={client} workspace={workspace} note={note} />}
        </details>}
        {note.text == null ? <p>Only metadata is indexed for this document.</p> :
          <Markdown doc={doc} note={note} onNavigate={onNavigate} hrefFor={hrefFor} />}
        {note.text_truncated && <p role="status">Only the indexed excerpt is shown.</p>}
      </div>
    </article>
  </>;
}
