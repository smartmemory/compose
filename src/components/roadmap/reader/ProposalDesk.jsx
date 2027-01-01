// The proposal record stays readable even when the current roadmap cannot be checked.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRead, useWorkspaceRead } from './useReader.js';
import { address, filingStatus, freshGraph, latestProposal, readPath, save } from './proposalApi.js';
import { ProposalEditor } from './ProposalEditor.jsx';
import { ProposalReview } from './ProposalReview.jsx';
import { ProposalForecast } from './ProposalForecast.jsx';
import { draftSlot, dropDraft, readDraft, saveDraft } from '../../../lib/formDraft.js';
import { ConcurrentChanges, mergedEdits, ProposalList, ResumeEdits, workTitles } from './ProposalChanges.jsx';
import './proposal.css';

export function ProposalDesk({ workspace, route, go, data, refresh }) {
  const path = readPath(route);
  const titles = useMemo(() => workTitles(data), [data]);
  const [fresh, keepFresh] = useState(null);
  const source = fresh?.workspace === workspace && fresh.cut === data?.cut ? fresh.graph : null;
  const [attempt, retry] = useState(0);
  const result = useWorkspaceRead(workspace, path, attempt);
  const list = route.proposal === 'list';
  const wrong = result.data && (result.data.workspaceId !== workspace ||
    (!list && route.proposal !== 'new' && result.data.id !== route.proposal));
  const failed = (!path && route.proposal !== 'new') || result.error || wrong;
  return <section className="rp-desk" aria-label="Planning proposals">
    <div className="rr-line rr-between">
      <div>
        <button onClick={() => go(address(''))}>‹ Research drafts</button>
        {!list && <button onClick={() => go(address('list'))}>All proposals</button>}
      </div>
      {list && data?.cut && <button className="rr-primary" data-rm="new-proposal" onClick={() => go(address('new'))}>New proposal</button>}
    </div>
    <small>Saving a proposal keeps a draft. Filing changes the backlog only after you review each project.</small>
    {failed ? <div role="alert" className="rr-warn">
      <p>{result.error || 'This proposal or revision is unavailable in this workspace.'}</p>
      {path && <button type="button" onClick={() => retry(n => n + 1)}>Read it again</button>}
    </div>
      : path && !result.data ? <p role="status">Reading proposals…</p>
        : list ? <ProposalList result={result.data} go={go} />
          : route.forecast === 'waves' && result.data?.selected
          ? <ProposalForecast {...{ workspace, route, go }} record={result.data} />
          : <Proposal key={JSON.stringify([workspace, path, route.target])} {...{ workspace, route, go, titles }} cut={data?.cut} record={result.data} source={source}
          writable={data?.writableProjects} data={data} reload={refresh ?? (() => retry(n => n + 1))}
          onRefresh={graph => keepFresh({ workspace, cut: data?.cut, graph })} />}
  </section>;
}

function Proposal({ workspace, route, go, cut, record, source, onRefresh, titles, writable, reload, data }) {
  const { selected, current, id, seed } = record ?? {};
  const initial = useRead(workspace, !source && cut ? '/plan?cut=' + encodeURIComponent(cut) : null);
  const [refreshed, setRefreshed] = useState(false);
  const graph = source ?? initial.data;
  const slot = draftSlot(workspace, 'planning proposal', id ?? route.draft ?? 'new',
    route.proposalRevision || '', id ? '' : route.target ?? '');
  const [saved, setSaved] = useState(() => readDraft(slot));
  const [restored, setRestored] = useState(!!saved);
  const draft = saved?.content;
  const [editing, edit] = useState(!selected || (!!draft && !record.aside));
  const [latest, setLatest] = useState(null);
  const [reviewed, setReviewed] = useState(false);
  const base = saved?.base ?? selected?.revision;
  const behind = editing && id && (base !== current || !!saved?.reviewAgainst);
  const canSave = latest ? reviewed && !latest.aside : !behind;
  function update(content, revision = base, reviewAgainst = saved?.reviewAgainst) {
    const next = { base: revision, content, reviewAgainst };
    setSaved(next);
    saveDraft(slot, next, 'proposal');
  }
  function cancel() {
    dropDraft(slot);
    setSaved(null);
    setRestored(false);
    setLatest(null);
    setReviewed(false);
    setError(null);
    if (selected) edit(false);
    else go(address('list'));
  }
  const [pending, setPending] = useState(false);
  const [unknown, setUnknown] = useState(null);
  const [error, setError] = useState(null);
  const message = useRef(null);
  useEffect(() => { if (error) message.current?.focus(); }, [error]);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const locked = pending || !!unknown;
  async function send(command, recover = false) {
    const sending = readDraft(slot);
    setPending(true);
    setError(null);
    try {
      const next = await save(workspace, command, recover);
      if (editing && sending) dropDraft(slot, sending);
      if (mounted.current) go(next, !selected);
    } catch (reason) {
      if (reason.conflict) setReviewed(false);
      setUnknown(reason.notSubmitted ? null : command);
      setError(reason);
    } finally { setPending(false); }
  }
  function submit(content, restoring = false, review) {
    if (!graph || locked || (editing && !canSave)) return;
    const fromDraft = seed && { id: seed.id, mark: seed.mark };
    return send({ request: crypto.randomUUID(), content, source: graph.revision, ...(fromDraft && { fromDraft }),
      ...(id && { id, of: editing ? base : current }), ...(review && { review }), ...(restoring && { restoredFrom: selected.revision }) });
  }
  async function continueRemaining() {
    if (locked || editing || !record.remaining || !record.filing) return;
    setPending(true);
    setError(null);
    try {
      const [fresh, { filing, remaining }] = await Promise.all([freshGraph(workspace), filingStatus(workspace, id, selected.revision)]);
      if (!mounted.current) return;
      if (!remaining || JSON.stringify(filing.receipts) !== JSON.stringify(record.filing.receipts))
        throw Error('The filing receipts changed. Check them again before continuing.');
      onRefresh(fresh);
      update(remaining);
      edit(true);
    } catch (reason) { if (mounted.current) setError(reason); }
    finally { if (mounted.current) setPending(false); }
  }
  async function refresh() {
    setPending(true);
    try {
      const [graph, head] = await Promise.all([freshGraph(workspace),
        editing && id ? latestProposal(workspace, id, base, saved?.reviewAgainst) : null]);
      if (!mounted.current) return;
      if (head?.aside) throw Error('This proposal was set aside. Your edits are still here. Reopen it from All proposals.');
      if (head && (head.current !== base || saved?.reviewAgainst)) {
        if (head.current !== base) {
          const merged = mergedEdits(head.comparison.content, draft ?? selected.content, head.selected.content);
          update(merged, head.current, base);
        }
        setLatest(head);
        setReviewed(false);
      }
      onRefresh(graph);
      setRefreshed(true);
      setError(null);
    } catch (reason) { setError(Object.assign(reason, { conflict: true })); }
    finally { setPending(false); }
  }
  const noSource = !graph && (!cut || !!initial.error);
  return <>
    <div className="rr-line rr-between">
      {graph ? <small title={graph.revision}>Roadmap source {graph.revision.slice(0, 10)} · {graph.records.length} records</small>
        : <small>{noSource ? 'Source unavailable. Saved revisions remain readable.' : 'Checking the source…'}</small>}
      {selected && graph && selected.source !== graph.revision && !record.filing?.receipts?.length &&
        <p className="rr-warn">The source changed since this revision. Save a new revision to check the current evidence.</p>}
      {refreshed && <p role="status">Review the refreshed source before saving. Your edits are still here.</p>}
    </div>
    {!!record?.damagedRevisions?.length && <p role="alert" className="rr-warn">
      Could not verify saved revisions {record.damagedRevisions.join(', ')}. Only verified revisions are shown.
    </p>}
    {!editing && !locked && <ResumeEdits {...{ workspace, record, go }} />}
    {error && <p role="alert" ref={message} tabIndex={-1} className="rr-warn">{error.message}</p>}
    {(error?.conflict || noSource || (behind && !latest)) && !unknown && <div className="rr-line">
      {behind && !latest && <p role="status">An edit from this tab is waiting. Compare the latest revision before saving.</p>}
      <button disabled={pending} onClick={refresh}>Refresh source</button>
      {id && (error?.conflict || behind) && <button disabled={pending}
        onClick={editing ? refresh : () => go(address(id, '', selected.revision))}>Compare with latest</button>}
    </div>}
    {editing && latest && <ConcurrentChanges latest={latest} reviewed={reviewed} onReview={setReviewed} />}
    {editing && restored && !latest && !behind && <p role="status">Unsaved edits restored in this tab.</p>}
    {editing && record?.remaining && <p role="status">
      Draft of remaining work. Already filed features stay on the roadmap. Check their links and required outputs before saving.
    </p>}
    {unknown && <div className="rr-line">
      <button disabled={pending} onClick={() => send(unknown, true)}>Check saved revision</button>
      <button disabled={pending} onClick={() => send(unknown)}>Retry same save</button>
    </div>}
    {pending && <p role="status">Checking proposal…</p>}
    {editing && graph && <ProposalEditor {...{ graph, route, workspace, seed, selected, submit, locked,
      draft, update, canSave, titles, cancel }} />}
    {!editing && <ProposalReview {...{ record, go, locked, workspace, writable, graph, reload, continueRemaining, data, route }} disabled={locked || !graph || record.aside} edit={() => edit(true)}
      changeState={() => send({ request: crypto.randomUUID(), id, of: current, action: record.aside ? 'reopen' : 'set-aside' })}
      decide={graph?.revision === selected.source ? review => submit(selected.content, false, review) : null}
      restore={() => submit(selected.content, true)} />}
  </>;
}
