import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FlowBuilder } from '@smartmemory/stratum-ui/builder';
import YAML from 'yaml';
import { builderMemory, docText, freshDoc, isEdited, showsMemory } from './builderMemory.js';
import SavedWorkflows, { WorkflowVersion } from './SavedWorkflows.jsx';
import { lostWords } from '../../lib/sourceWords.js';

/** Import takes what the workflow files are written in: YAML, and JSON, which is YAML too. */
const readWorkflowText = (text) => YAML.parse(text);
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
// Save reads the builder's document through FlowBuilder's ref handle (`getDocument()`, COMP-STRAT-BUILDER-HANDLE-1) at click time.
// A builder without the handle (an older @smartmemory/stratum-ui build) only has `onChange`, which lands 400 ms after an edit.

// COMP-UI-LINKS-1: FlowBuilder throws while rendering a document it cannot import, and the cockpit's main view has no panel boundary
// (only App's safe mode), so a run spec the builder cannot read would take the whole page down. This shows the error instead and
// clears when another document is opened.
class BuilderBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidUpdate(prev) { if (prev.doc !== this.props.doc && this.state.error) this.setState({ error: null }); }
  render() {
    if (!this.state.error) return this.props.children;
    return <div role="alert" data-testid="builder-load-error" className="p-3 text-xs text-red-400">The builder cannot open this spec: {this.state.error.message}</div>;
  }
}

/**
 * The saved workflow a run was started with: `{saved: {name, doc, source}}`, or `{why}` when none can be named. Matched by the
 * engine's version of the text, never by a similar name. An empty answer: the run or this host does not tell a version.
 */
async function savedOfRun(client, runId) {
  if (!client.versionedSpecs || typeof client.getRun !== 'function' || typeof client.listSpecs !== 'function') return {};
  const workflowVersion = (await client.getRun(runId))?.workflowVersion;
  if (!workflowVersion) return {};
  if (client.documentsHere && !client.documentsHere(runId)) return { why: 'the run is not recorded for the project you have open' };
  const same = (await client.listSpecs()).filter((row) => row.workflowVersion === workflowVersion);
  if (same.length > 1) return { why: `the same text is saved as ${same.map((row) => row.name).join(' and ')}` };
  const read = same[0] && await client.readSpec(same[0].name, true);
  if (!read || read.workflowVersion !== workflowVersion) return { why: 'no saved workflow has this version now, it was changed since or never saved' };
  const { name } = same[0];
  return { saved: { name, doc: read.spec, source: { name, version: read.version, workflowVersion } } };
}

/**
 * Stratum tab "New pipeline" pane (COMP-SUBAPP-STRAT-AUTHOR-1): `FlowBuilder` from
 * `@smartmemory/stratum-ui/builder` plus Save / Open, which this pane owns. Save asks the builder for its document
 * at click time (`getDocument()` flushes a field being typed in, then returns the current export), so there is no
 * wait and no timer. A builder without that handle falls back to the last `onChange` export and warns once that an
 * edit made in the last 400 ms may be missing from what was saved. Save needs the client's optional `saveSpec`, Open its `listSpecs`
 * and `readSpec`; a client without them shows neither. A server refusal (bad name, not a builder
 * file, invalid spec) is shown as the server wrote it. Rendered inside StratumView's DataClientProvider,
 * so FlowBuilder's Validate and Plan reach the same client.
 */
// COMP-UI-LINKS-1: `openRun` ({runId, stepId, at}) opens that run's own spec (`client.getRunSpec`, a read) at that step: the
// Stratum drawer's "builder" link and a run's flow name land here.
// COMP-ROOM-BUILD (070): when a workflow saved in this project still has the version the run was started with, that saved one opens,
// under its name, so a save checks the version it was read at. Otherwise the run's own text opens and the page says why it has no name.
// COMP-V2-ACCEPTANCE-FIXES-1 N7: `memory` (the room's, one per project) keeps the opened workflow, its version and an unsaved edit while the pane is
// away (builderMemory.js). Opening another workflow over an unsaved edit sets the edit aside, and one button brings it back.
export default function StratumBuilderPane({ client, openRun = null, memory: kept }) {
  const canSave = typeof client?.saveSpec === 'function';
  const canOpen = typeof client?.listSpecs === 'function' && typeof client?.readSpec === 'function';
  const [memory] = useState(() => kept ?? builderMemory());
  const [opened, setOpened] = useState(memory.doc); // FlowBuilder's initialSpec: a new object only on Open
  const [name, setName] = useState(memory.name ?? '');
  const [source, setSource] = useState(memory.source ?? null);
  const [aside, setAside] = useState(memory.aside ?? null); // { doc, name, source, clean }: an unsaved edit another workflow replaced
  const [busy, setBusy] = useState(false);
  const operation = useRef(0);
  const [saved, setSaved] = useState([]);
  const [listOpen, setListOpen] = useState(false);
  const [status, setStatus] = useState(memory.status ?? null); // { tone: 'ok'|'error', text, errors? }
  const specRef = useRef(memory.doc ?? null); // the last document FlowBuilder exported through onChange, or the one opened: the fallback when the builder has no handle
  const builderRef = useRef(null); // FlowBuilder's handle: { getDocument, flush }
  const onBuilderChange = useCallback((doc) => { specRef.current = doc; }, []);
  const currentDoc = () => builderRef.current?.getDocument?.() ?? specRef.current;

  // The pane is leaving the screen: keep what it holds. The builder is still mounted here (a parent's cleanup runs first).
  const live = useRef(null);
  live.current = { name, source, aside, status };
  useLayoutEffect(() => {
    const gone = showsMemory(memory, () => ({ doc: currentDoc(), aside: live.current.aside }));
    return () => {
      gone();
      Object.assign(memory, live.current, { doc: currentDoc() ?? undefined });
    };
  }, [memory]);

  /** Puts another workflow in the builder. An unsaved edit it replaces is set aside, never dropped. */
  const showDocument = (next, { key, stepId = null }) => {
    const before = currentDoc();
    if (isEdited(before, memory.clean)) setAside({ doc: before, name, source, clean: memory.clean });
    else if (aside?.doc === next.doc) setAside(null);
    memory.clean = next.clean ?? docText(next.doc);
    specRef.current = next.doc;
    setOpened(next.doc);
    setName(next.name);
    setSource(next.source);
    setRunOpened({ key, stepId });
  };
  const bringBack = () => {
    showDocument({ ...aside, clean: aside.clean ?? docText(freshDoc()) }, { key: `aside-${++operation.current}` });
    setBusy(false);
    setStatus({ tone: 'ok', text: `Your unsaved edit${aside.name ? ` of ${aside.name}` : ''} is back` });
  };

  const refresh = useCallback(async () => {
    if (!canOpen) return;
    try {
      setSaved(await client.listSpecs());
    } catch (error) {
      setStatus({ tone: 'error', text: lostWords('The list of saved pipelines', error.message) });
    }
  }, [client, canOpen]);

  useEffect(() => { refresh(); }, [refresh]);

  const [runOpened, setRunOpened] = useState({ key: 0, stepId: null });
  useEffect(() => {
    // A run already opened stays opened: coming back to the pane must not read it again over an edit.
    if (!openRun?.runId || memory.handledRun === openRun.at) { setBusy(false); return undefined; }
    const token = ++operation.current;
    setBusy(true);
    let live = true;
    const read = typeof client?.getRunSpec === 'function' ? client.getRunSpec(openRun.runId) : Promise.reject(new Error('this host cannot read a run spec'));
    // The saved one is looked for beside it; when that fails, the run's own text still opens.
    const looked = savedOfRun(client, openRun.runId).catch((error) => ({ why: lostWords('the list of saved workflows', error.message).replace(/\.$/, '') }));
    Promise.all([read, looked]).then(([doc, { saved: found, why }]) => {
      if (!live || token !== operation.current) return;
      setBusy(false);
      memory.handledRun = openRun.at;
      if (!doc) { setStatus({ tone: 'error', text: `Run ${openRun.runId} has no spec on disk` }); return; }
      const place = openRun.stepId ? ` at ${openRun.stepId}` : '';
      showDocument(found ?? { doc, name: '', source: null }, { key: openRun.at, stepId: openRun.stepId ?? null });
      setStatus({ tone: 'ok', text: found
        ? `Opened ${found.name}${place}, the saved workflow run ${openRun.runId.slice(0, 8)} was started with`
        : `Opened run ${openRun.runId.slice(0, 8)}'s spec${place} (save to keep a copy)${why ? `. Without a name: ${why}` : ''}` });
    }, (error) => {
      if (live && token === operation.current) { setBusy(false); setStatus({ tone:'error', text:error.message }); }
    });
    return () => { live = false; };
  }, [client, openRun]);

  const save = async () => {
    const token = ++operation.current;
    setBusy(true);
    try {
      const handle = builderRef.current;
      let doc;
      if (typeof handle?.getDocument === 'function') {
        doc = handle.getDocument();
      } else {
        console.warn('StratumBuilderPane: this @smartmemory/stratum-ui build has no FlowBuilder getDocument(); Save sends the last onChange export, so an edit made in the last 400 ms before Save may be missing');
        // A pane the user never edited exports what a fresh FlowBuilder starts from.
        doc = specRef.current ?? freshDoc();
      }
      const result = client.versionedSpecs
        ? await client.saveSpec(name, doc, source?.name === name ? source.version : null)
        : await client.saveSpec(name, doc);
      if (token !== operation.current) return;
      if (result.ok) memory.clean = docText(doc);
      // In the memory too: a save may end after the pane has left the screen.
      if (result.ok && result.version) { memory.source = { name, version: result.version, workflowVersion: result.workflowVersion }; setSource(memory.source); }
      await finishSave(result);
    } catch (error) {
      if (token === operation.current) setStatus({ tone: 'error', text: `save failed: ${error.message}` });
    } finally {
      if (token === operation.current) setBusy(false);
    }
  };

  const finishSave = async (result) => {
    if (result.ok) {
      setStatus({ tone: 'ok', text: `${result.created ? 'Saved' : 'Updated'} ${result.name} (pipelines/${result.name}.stratum.yaml)` });
      refresh();
    } else {
      setStatus({ tone: 'error', text: result.message, errors: result.errors });
    }
  };

  const open = async (which) => {
    const token = ++operation.current;
    setBusy(true);
    try {
      const response = client.versionedSpecs ? await client.readSpec(which, true) : await client.readSpec(which);
      if (token !== operation.current) return;
      const doc = client.versionedSpecs ? response?.spec : response;
      if (!doc) return setStatus({ tone: 'error', text: `${which} is no longer saved` });
      showDocument({ doc, name: which, source: client.versionedSpecs ? { name: which, version: response.version, workflowVersion: response.workflowVersion } : null }, { key: 'file-' + token });
      setStatus({ tone: 'ok', text: `Opened ${which}` });
    } catch (error) {
      if (token === operation.current) setStatus({ tone: 'error', text: error.message });
    } finally {
      if (token === operation.current) setBusy(false);
    }
  };

  const nameOk = NAME.test(name);
  return (
    <div className="dark h-full flex flex-col min-h-0 bg-background text-foreground" data-testid="stratum-builder-pane">
      {(canSave || canOpen) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs">
          {canSave && (
            <>
              <input
                aria-label="Pipeline name"
                data-testid="builder-save-name" disabled={busy}
                className="h-7 w-56 rounded border border-border bg-background px-2 font-mono text-xs"
                placeholder="pipeline-name"
                value={name}
                onChange={(e) => setName(e.target.value.trim())}
              />
              <button
                type="button"
                data-testid="builder-save"
                className="h-7 rounded border border-border px-3 hover:bg-accent disabled:opacity-50"
                disabled={!nameOk || busy}
                title={nameOk ? `Save to pipelines/${name}.stratum.yaml` : 'Lowercase letters, digits and dashes'}
                onClick={save}
              >
                Save
              </button>
            </>
          )}
          {canOpen && (
            <label className="flex items-center gap-1 text-muted-foreground">
              Open
              <select
                aria-label="Open saved pipeline"
                data-testid="builder-open" disabled={busy}
                className="h-7 rounded border border-border bg-background px-1 font-mono text-xs text-foreground"
                value=""
                onChange={(e) => e.target.value && open(e.target.value)}
              >
                <option value="">{saved.length ? 'saved pipelines…' : 'none saved yet'}</option>
                {saved.map((row) => <option key={row.name} value={row.name}>{row.name}</option>)}
              </select>
            </label>
          )}
          {canOpen && (
            <button type="button" aria-expanded={listOpen} data-testid="saved-workflows-toggle" className="h-7 rounded border border-border px-3 hover:bg-accent" onClick={() => { if (!listOpen) refresh(); setListOpen(!listOpen); }}>
              Saved workflows ({saved.length})
            </button>
          )}
          {source && <span className="text-muted-foreground" data-testid="builder-source">{source.name} · <WorkflowVersion version={source.workflowVersion} /></span>}
          {aside && (
            <button type="button" data-testid="builder-aside" disabled={busy} className="h-7 rounded border border-border px-3 hover:bg-accent disabled:opacity-50" onClick={bringBack}>
              Bring back my unsaved edit{aside.name ? ` of ${aside.name}` : ''}
            </button>
          )}
          {status && (
            <div role={status.tone === 'error' ? 'alert' : 'status'} data-testid="builder-status" className={status.tone === 'error' ? 'text-red-400' : 'text-emerald-400'}>
              {status.text}
              {status.errors?.length > 0 && (
                <ul className="mt-1 list-disc pl-4 font-mono">
                  {status.errors.map((e, i) => <li key={i}>{e.path}: {e.message}</li>)}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
      {canOpen && listOpen && <SavedWorkflows rows={saved} busy={busy} onOpen={(which) => { setListOpen(false); open(which); }} />}
      <div className="flex-1 min-h-0 flex">
        <BuilderBoundary doc={opened}>
          <FlowBuilder ref={builderRef} key={runOpened.key} initialSpec={opened} initialStepId={runOpened.stepId ?? undefined} onChange={onBuilderChange} parseText={readWorkflowText} />
        </BuilderBoundary>
      </div>
    </div>
  );
}
