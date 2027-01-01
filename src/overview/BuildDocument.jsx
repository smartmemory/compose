// A name in a failure message is a search term, never a link to a particular revision.
import React, { useEffect, useState } from 'react';
import { BookOpen, Search } from 'lucide-react';
import WikiAccess from '../components/cockpit/WikiAccess.jsx';
import { isRemoteMode } from '../lib/wsUrl.js';

export const BUILD_DOCUMENT = 'Wiki document';

// Keep the displayed message intact. Send only the title the person chose.
const mention = /\b(?:see|read|refer to)\s+(?:"([^"\r\n]{1,256})"|“([^”\r\n]{1,256})”)/gi;
export function BuildMessage({ text, inspect }) {
  if (!inspect || typeof text !== 'string') return <p>{text}</p>;
  const parts = [];
  let from = 0;
  for (const hit of text.matchAll(mention)) {
    const title = (hit[1] || hit[2]).trim();
    if (!title) continue;
    const end = hit.index + hit[0].length;
    const start = end - (hit[1] || hit[2]).length - 2;
    parts.push(text.slice(from, start), <button type="button" className="build-mention" key={start}
      aria-label={'Search Wiki for ' + title} onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        inspect(title);
      }}><BookOpen aria-hidden="true" />{text.slice(start, end)}</button>);
    from = end;
  }
  return <p>{parts}{text.slice(from)}</p>;
}

export function documentHits(result, query) {
  if (!Array.isArray(result?.groups)) throw new Error('Incomplete Wiki search');
  if (result.groups.some(g => !Array.isArray(g?.items))) throw new Error('Incomplete Wiki search');
  const hits = result.groups.flatMap(group => group.items);
  if (hits.some(h => [h?.doc_id, h?.path, h?.title].some(v => typeof v !== 'string' || !v.trim()))) {
    throw new Error('Incomplete Wiki result');
  }
  const more = result.groups.some(g => g.next_cursor || g.total !== g.items.length);
  const single = !more && hits.length === 1 && hits[0].title === query ? hits[0] : null;
  return { hits, more, single };
}

export function sameDocument(result, wiki, hit) {
  const note = result?.note;
  return result?.workspace === wiki && note?.doc_id === hit.doc_id && note.path === hit.path && note.title === hit.title;
}

function Note({ note }) {
  const at = Date.parse(note.mtime);
  const body = typeof note.text === 'string' ? note.text.trim() : '';
  const heading = '# ' + note.title + '\n';
  const text = body.startsWith(heading) ? body.slice(heading.length).trim() : body;
  return <article>
    <h2>{note.title}</h2>
    <small>{note.path}{Number.isFinite(at) && ' · Updated ' + new Date(at).toLocaleDateString('en-US', { dateStyle: 'medium' })}</small>
    <p className="muted">Current Wiki text. The build did not record a document version.</p>
    <p className="build-doc-text">{text ||
      'Only the document details are available. Wiki did not supply the text.'}</p>
    {note.text_truncated && <p className="caution">Only the beginning of this document is available here.</p>}
  </article>;
}

function Lookup({ client, selection: { wiki, title, code, ended } }) {
  const [term, setTerm] = useState(title);
  const [request, setRequest] = useState({ query: title });
  const [read, setRead] = useState(null);
  const current = read?.request === request ? read : null;
  useEffect(() => {
    let live = true;
    async function visit() {
      try {
        const { query, choice } = request;
        const found = choice ? { single: choice } : documentHits(
          await client.search({ workspace: wiki, q: query, workPapers: 'hidden' }), query,
        );
        if (!live) return;
        if (!found.single) return setRead({ request, found });
        const answer = await client.note({ workspace: wiki, id: found.single.doc_id });
        if (!live) return;
        if (!sameDocument(answer, wiki, found.single)) return setRead({ request, error: 'The document changed. Search again to check its title and location.' });
        setRead({ request, note: answer.note });
      } catch {
        if (live) setRead({ request, error: 'Wiki could not read this request. Search again or return to the build.' });
      }
    }
    visit();
    return () => { live = false; };
  }, [client, wiki, request]);
  return <section className="build-doc" aria-label="Wiki lookup">
    <strong>{code}</strong> · {ended}
    <form onSubmit={event => {
      event.preventDefault();
      if (term.trim()) setRequest({ query: term.trim() });
    }}>
      <input type="search" aria-label="Search Wiki documents" maxLength={256} value={term} onChange={event => setTerm(event.target.value)} />
      <button type="submit" disabled={!term.trim()}><Search aria-hidden="true" /> Search</button>
    </form>
    {!current && <p role="status">Reading Wiki…</p>}
    {current?.error && <p role="alert">{current.error}</p>}
    {current?.note && <Note note={current.note} />}
    {current?.found && <>
      <p role="status">{current.found.hits.length ? 'Choose a document' : 'No documents found'} for “{request.query}”.</p>
      {current.found.hits.map(hit => <button type="button" className="itemLine" key={hit.doc_id}
        onClick={() => setRequest({ query: request.query, choice: hit })}>
        <strong>{hit.title}</strong><small>{hit.path}</small>
      </button>)}
      {current.found.more && <p>More results are available. Narrow your search.</p>}
    </>}
  </section>;
}

export function BuildDocument({ selection, workspaceId, shell }) {
  const { wiki } = selection;
  if (!workspaceId || workspaceId !== selection.workspaceId || shell?.workspaceId !== workspaceId ||
      !wiki || wiki !== shell.wikiWorkspace || isRemoteMode()) {
    return <p role="status">The original project’s Wiki is unavailable.</p>;
  }
  return <WikiAccess key={JSON.stringify([workspaceId, wiki])} projectId={workspaceId} workspace={wiki}>
    {client => <Lookup client={client} selection={selection} />}
  </WikiAccess>;
}
