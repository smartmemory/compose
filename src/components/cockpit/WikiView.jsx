import { useRoomFocus } from './roomFocus.js';
import { paneAddress, wikiAddress, readerBookmark, readBookmark } from './wikiHandoff.js';
import ExpandVisual from '../ExpandVisual.jsx';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WikiDataProvider, FeatureHub, Features, Search, Decisions, Sources, AreaDocs, Ledger, wikiPath } from '@wiki/components';
import './wiki-tab.css';
import WikiAccess from './WikiAccess.jsx';
import PaneSwitcher, { usePaneMemory } from './PaneSwitcher.jsx';
import { useHostScope } from './HostScopeChip.jsx';
import { useNavigation } from '../../lib/navigation.jsx';
import { readDecisionsLedgerLine } from './decisionsPaneLogic.js';
import { whyWords } from '../../lib/sourceWords.js';

// COMP-COCKPIT-TAB-DEPTH-1: the eight panes sit in a pane switcher, not a tab row. WIKI-UI-LINKS-1: the `full` pane is "Document": the last clicked doc, framed alone.
const PANES = [
  { key: 'search', label: 'Search' }, { key: 'graph', label: 'Graph' }, { key: 'area', label: 'Area' }, { key: 'feature', label: 'Feature' },
  { key: 'decisions', label: 'Decisions' }, { key: 'sources', label: 'Sources' }, { key: 'ledger', label: 'Ledger' }, { key: 'full', label: 'Document' },
];
export const PANE_KEYS = PANES.map((p) => p.key);

// COMPOSE-WIKI-GRAPH-1b: the Graph (2D, 3D and WebGL inside it) is its own package entry, loaded only when someone opens it:
// WikiView is statically imported by App.jsx, so the cockpit chunk must not grow.
// A rejected dynamic import stays cached by React.lazy. Resetting the
// panel would throw the same rejection. Keep the rest of Wiki usable and
// let the user explicitly reload the pane already recorded in the URL.
export function GraphLoadFailure() {
  return <div role="alert" className="room-message">
    <h2>Wiki graph could not load</h2>
    <p>Check your connection, then reload Compose to reopen Graph. You can still use the other Wiki panes.</p>
    <button type="button" className="rounded border border-border px-3 py-2" onClick={() => window.location.reload()}>
      Reload Compose
    </button>
  </div>;
}

const WikiGraph = lazy(() => import('@wiki/components/graph').then(
  ({ GraphHost, GraphPage }) => ({
    default: function LoadedGraph({ host }) {
      return <GraphHost value={host}><GraphPage /></GraphHost>;
    },
  }),
  () => ({ default: GraphLoadFailure }),
));

// COMP-ROADMAP-DOC-LINKS-1: a repo doc path (`docs/features/<CODE>/design.md`) opens as the wiki note for that file.
// The wiki addresses notes by doc id, so the path is matched against the feature hub's doc list (every DocItem carries both).
// COMP-UI-LINKS-4: the one sentence for a doc that cannot open because the Wiki is unavailable. WikiView's pane and the App's
// notice (a refused double-click, a request abandoned when the Wiki settles to `no`) both say it.
// A14-F6: an item's document is read without the Wiki too; the sentence names the button that does it.
export const wikiUnavailableMessage = (docPath) => {
  if (!docPath) return 'The Wiki is not available here.';
  if (!featureOfDocPath(docPath)) return `The Wiki is not available here, so ${docPath} cannot be opened.`;
  return `The Wiki is not available here, so ${docPath} cannot be opened in it. Select its item, open Files and press "Read here".`;
};

export const featureOfDocPath = (docPath) => /^docs\/features\/([^/]+)\//.exec(docPath ?? '')?.[1] ?? null;
const samePath = (wikiPathValue, docPath) => wikiPathValue === docPath || wikiPathValue?.endsWith(`/${docPath}`) || docPath.endsWith(`/${wikiPathValue}`);
/** @returns {Promise<{kind:'note', workspace:string, docId:string}|null>} null when the feature's hub lists no such file. */
export async function findDocTarget(client, { workspace, docPath, featureId }) {
  if (!workspace || !docPath || !featureId) return null;
  const hub = await client.featureHub({ workspace, featureId });
  const hit = (hub?.items ?? []).find((d) => d?.doc_id && samePath(d.path, docPath));
  return hit ? { kind: 'note', workspace, docId: hit.doc_id } : null;
}

// COMP-WIKI-DOC-PATH-LINKS-1: any other repo path (`coordination/ledger.md#L12`) resolves through the wiki's path lookup
// (`docByPath`, Compose's `/api/wiki/query/doc_by_path`). Look up the file by itself. A requested source
// line is shown separately from the embedded note, whose renderer has no line anchors.
const sourceLineOf = (docPath) => Number(/#L([1-9]\d*)$/.exec(docPath ?? '')?.[1]) || null;

export const docFileOf = (docPath) => (typeof docPath === 'string' ? docPath.replace(/#.*$/, '') : '');
/** @returns {Promise<{kind:'note', workspace:string, docId:string}|null>} null (with one WARNING naming the path) when nothing holds it. */
export async function resolveDocTarget(client, { workspace, docPath, featureId, warn = console.warn }) {
  const file = docFileOf(docPath);
  if (!workspace || !file) return null;
  const hub = featureId ? await findDocTarget(client, { workspace, docPath: file, featureId }).catch(() => null) : null;
  if (hub) return hub;
  try {
    const hit = await client.docByPath({ workspace, path: file });
    if (typeof hit?.id === 'string' && hit.id) return { kind: 'note', workspace, docId: hit.id };
    warn(`[wiki] no wiki doc for ${file}: the lookup answered no id; the feature hub stays open`);
  } catch (e) {
    warn(`[wiki] no wiki doc for ${file} (${e?.code ?? 'error'}); the feature hub stays open`);
  }
  return null;
}

/** Compose's resolved colour mode as the Graph's `useColorMode` wants it: `{resolved}`. Read from `<html class="dark">`, which App.jsx owns; never written here. */
function useHtmlColorMode() {
  const read = () => (typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light');
  const [resolved, setResolved] = useState(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setResolved(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return { resolved };
}

// WIKI-UI-LINKS-1: the wiki's embed route (`/ui/embed/w/:workspace/note`, document body only) posts `{source, type: 'navigate', target}` to
// its parent for every link; the target is a NavTarget (@wiki/components data-client.d.ts). Only a well-formed one is routed.
export const WIKI_MESSAGE_SOURCE = 'smartmemory-wiki';
const str = (v) => typeof v === 'string' && v.length > 0 && v.length <= 512;
export function validTarget(t) {
  if (!t || typeof t !== 'object') return false;
  switch (t.kind) {
    case 'note': return str(t.workspace) && str(t.docId) && (t.anchor === undefined || str(t.anchor));
    case 'feature': return str(t.featureId);
    case 'features': return true;
    case 'area': return str(t.area);
    case 'source': return str(t.workspace) && str(t.source);
    case 'search': return t.query === undefined || typeof t.query === 'string';
    default: return false;
  }
}

/** The NavTarget a wiki app path names (the Graph's links are paths): a note, a feature, an area, a search; null for any other (graph, folder, ...). */
export function targetOfPath(to) {
  let u;
  try { u = new URL(to, 'http://wiki.invalid'); } catch { return null; }
  const note = /^\/w\/([^/]+)\/note$/.exec(u.pathname);
  if (note && u.searchParams.get('id')) return { kind: 'note', workspace: decodeURIComponent(note[1]), docId: u.searchParams.get('id') };
  const feature = /^\/feature\/([^/]+)$/.exec(u.pathname);
  if (feature) return { kind: 'feature', featureId: decodeURIComponent(feature[1]) };
  const area = /^\/area\/([^/]+)$/.exec(u.pathname);
  if (area) return { kind: 'area', area: decodeURIComponent(area[1]) };
  if (u.pathname === '/search') return { kind: 'search', query: u.searchParams.get('q') ?? '' };
  return null;
}

/** The framed document: the wiki's embed route for one doc, in the parent's colour mode (`theme` is what Compose's `<html class>` says). */
export const documentSrc = (frameBase, { workspace, docId, anchor }, theme) => `${frameBase}/ui/embed/w/${encodeURIComponent(workspace)}/note?${new URLSearchParams({ id: docId, theme })}${anchor ? "#" + encodeURIComponent(anchor) : ""}`;

/** Feature codes and areas for the two boxes' suggestions: one page of the wiki's feature list (`featuresPage`, 50 rows), a client without it offers none. */
function useSuggestions(client, workspace, refresh) {
  const [s, setS] = useState({ codes: [], areas: [] });
  useEffect(() => {
    if (typeof client?.featuresPage !== 'function' || !workspace) return undefined;
    let live = true;
    Promise.resolve(client.featuresPage({ workspace, size: 50 }))
      .then((r) => {
        if (!live) return;
        const items = r?.items ?? [];
        setS({ codes: items.map((f) => ({ id: f.feature_id, title: f.title })), areas: [...new Set(items.flatMap((f) => f.areas ?? []))].sort() });
      })
      .catch((e) => console.warn(`[wiki] no feature or area suggestions: ${e?.code ?? e?.message ?? 'error'}`));
    return () => { live = false; };
  }, [client, workspace, refresh]);
  return s;
}

// The Graph keeps its whole view state in URL params; Compose has no router, so they live in this view's state (the window URL is never written).
const GRAPH_ASPECT_HINT = 'grouping by feature aspect is not built yet';

function WikiSourceLine({ client, workspace, docId, line, ledgerPath }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    let live = true;
    async function loadLine() {
      try {
        if (ledgerPath) {
          const text = await readDecisionsLedgerLine({ path: ledgerPath, line });
          if (live) setResult({ text });
          return;
        }
        const { note } = await client.note({ workspace, id: docId });
        const lines = typeof note?.text === 'string' ? note.text.split(/\r?\n/) : [];
        if (line > lines.length || (note?.text_truncated && line === lines.length)) {
          throw new Error('The indexed document does not contain the complete source line.');
        }
        if (live) setResult({ text: lines[line - 1] });
      } catch (error) {
        if (live) setResult({ error: error.message || 'The source line could not be read.' });
      }
    }
    loadLine();
    return () => { live = false; };
  }, [client, workspace, docId, line, ledgerPath]);

  return (
    <div className="shrink-0 border-b border-border px-3 py-2 text-xs">
      <div className="font-medium">Source line {line}</div>
      {!result && <p role="status">Loading source line…</p>}
      {result?.error && <p role="alert" className="text-destructive">{whyWords(result.error) || 'The source line could not be read.'}</p>}
      {result && !result.error && <pre className="whitespace-pre-wrap break-words">{result.text}</pre>}
    </div>
  );
}

/**
 * Wiki tab (COMPOSE-WIKI-TAB-1): the wiki's FeatureHub, Search, Decisions, Sources, AreaDocs, Ledger and Graph screens from `@wiki/components`,
 * fed by Compose's DataClient (all data through `/api/wiki`, `wiki-eng` only), plus the Document pane (WIKI-UI-LINKS-1):
 * the last clicked doc in a frame of the wiki's embed route (body only, in Compose's colour mode; it rides the browser's wiki sign-in,
 * WIKI-FRAME-LOOSEN-1 lets http://127.0.0.1:4001 and :5195 frame it) whose links come back by postMessage. A `feature` target opens the
 * Compose feature when the roadmap holds it. Navigation is this component's state; the screens never route.
 * `client` is injectable for tests. `docOpen` ({path}, a new object per request) opens that repo doc as a wiki note (the hub's
 * list, else the wiki's path lookup); a doc neither finds leaves the feature hub open, with a console WARNING naming the path.
 * COMP-SUBAPP-HOST-1: `host` (contracts/subapp-host.schema.json) goes into the provider; its selected feature wins over
 * `featureCode` (the session's, a display fallback) and opens that feature's hub. The chip's × goes back to Search, unscoped.
 */
function WikiRoom({ featureCode: fallbackCode, host, workspace, frameBase, client, docOpen, availability, recheckFailed, urlPane, onPaneChange }) {
  const dataClient = client;
  const [refresh, setRefresh] = useState(0);
  const [frameRevision, setFrameRevision] = useState(0);
  const scoped = useHostScope(host, 'wiki');
  const featureCode = scoped.scope ? (scoped.cleared ? '' : scoped.scope.value) : (fallbackCode ?? '');
  const [code, setCode] = useState(featureCode);
  const [draft, setDraft] = useState(featureCode);
  // COMP-COCKPIT-WIKI-TAB-ORDER-1: open on Search, the widest view; a caller deep-linking a feature (featureCode) still lands on its hub.
  // COMP-UI-LINKS-3: `urlPane` (the shell's `?pane=`) opens that pane, and again on Back; `onPaneChange` tells the shell which pane is showing.
  const wantPane = PANE_KEYS.includes(urlPane) ? urlPane : null;
  const [pane, setPane] = usePaneMemory('wiki', wantPane ?? (featureCode ? 'feature' : 'search'), PANE_KEYS, !!featureCode || !!wantPane);
  useEffect(() => { if (wantPane && wantPane !== pane) setPane(wantPane); }, [wantPane]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onPaneChange?.(pane); }, [pane]); // eslint-disable-line react-hooks/exhaustive-deps
  const [search, setSearch] = useState({ query: featureCode, workspace: undefined });
  const hostId = host?.workspace?.id;
  const [initial] = useState(() => docOpen ? null : readBookmark(window.history.state?.wikiReader, hostId, workspace, wantPane));
  const [doc, setDoc] = useState(() => initial?.docId ? { workspace, docId: initial.docId } : null);
  const nav = useNavigation();
  const suggestions = useSuggestions(dataClient, workspace, refresh);
  const frameRef = useRef(null);
  const origin = useRef(null);
  const backButton = useRef(null);
  const originPane = pane === 'full' ? doc?.from : null;
  const visiblePane = originPane || pane;
  // Keep the initiating pane mounted behind the reader. A paged list or
  // graph must return to the same object, with its filters and scroll intact.
  useEffect(() => {
    if (originPane) backButton.current?.focus();
    else if (origin.current) {
      if (origin.current.pane === pane) origin.current.link?.focus({ preventScroll: true });
      origin.current = null;
    }
  }, [pane, originPane]);
  const [area, setArea] = useState('');
  const [period, setPeriod] = useState({});
  const [areaDraft, setAreaDraft] = useState('');
  const graphParamsRef = useRef(new URLSearchParams(initial?.graph));
  const [graphParams, setGraphParamsState] = useState(graphParamsRef.current);
  const colorMode = useHtmlColorMode();
  useEffect(() => {
    // App owns pushState. Wait for its pane to match before annotating this entry.
    if (wantPane !== pane || !hostId || !workspace) return;
    const wikiReader = readerBookmark(hostId, workspace, pane, doc, graphParams);
    // Child effects run before App's URL writer. Annotating synchronously
    // would attach the document to the *previous* history entry.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || new URLSearchParams(window.location.search).get('pane') !== pane) return;
      if (wikiReader || window.history.state?.wikiReader) {
        window.history.replaceState({ ...window.history.state, wikiReader }, '');
      }
    });
    return () => { cancelled = true; };
  }, [hostId, workspace, wantPane, pane, doc, graphParams]);

  // A new selected feature replaces the code and prefills Search with it; after mount it also opens that feature's hub
  // when the HOST scope moved (COMP-SUBAPP-HOST-1; a session's feature change only prefills Search), and the chip's clear empties both and goes back to Search.
  const mounted = useRef(false);
  useEffect(() => {
    const first = !mounted.current;
    mounted.current = true;
    if (!featureCode && !scoped.cleared) return;
    setCode(featureCode);
    setDraft(featureCode);
    setSearch({ query: featureCode, workspace: undefined });
    if (!first && (scoped.scope || scoped.cleared)) setPane(featureCode ? 'feature' : 'search');
  }, [featureCode]); // eslint-disable-line react-hooks/exhaustive-deps

  // COMP-UI-LINKS-3: a request made while the workspace is still null (the availability fetch is in flight) waits for it and then opens,
  // once: `handledDoc` is the request object already resolved, so a later workspace change does not reopen it. A Wiki that resolves
  // to unavailable never gets a workspace; `docWaiting` then says so in the pane.
  const handledDoc = useRef(null);
  const [lineLookup, setLineLookup] = useState(null);
  useEffect(() => {
    const docPath = docOpen?.path;
    if (!docPath || !workspace || handledDoc.current === docOpen) return undefined;
    let live = true;
    const done = (fn) => { if (!live) return; handledDoc.current = docOpen; fn(); };
    const line = sourceLineOf(docPath);
    const ledgerPath = line && docOpen.ledgerCitation ? docFileOf(docPath) : null;
    if (line) setLineLookup({ request: docOpen, loading: true });
    function finish(target) {
      done(() => {
        if (line) setLineLookup({ request: docOpen, error: target || ledgerPath ? null : `Could not open source line ${line} in ${docFileOf(docPath)}.` });
        if (target || ledgerPath) onNavigate({ kind: 'note', workspace, ...target, line, ledgerPath });
        else setPane('feature');
      });
    }
    resolveDocTarget(dataClient, { workspace, docPath, featureId: featureOfDocPath(docFileOf(docPath)) ?? featureCode })
      .then(finish, () => finish(null));
    return () => { live = false; };
  }, [docOpen, workspace]); // eslint-disable-line react-hooks/exhaustive-deps
  const docWaiting = docOpen?.path && !workspace && (availability === 'no' || availability === 'yes') ? docOpen.path : null;

  const appUrl = `${frameBase}/ui/`;
  const hrefFor = (target) => wikiAddress(frameBase, workspace, wikiPath(target));
  const standalone = paneAddress({ frameBase, workspace, pane, doc, code, area, search, graphParams, period });
  const showHub = (featureId) => { setCode(featureId); setDraft(featureId); setSearch({ query: featureId, workspace: undefined }); setPane('feature'); };
  useRoomFocus('wiki', (focus) => {
    if (focus.kind === 'feature' && workspace && focus.workspace === workspace && str(focus.featureId)) {
      showHub(focus.featureId);
    }
  });
  // Feature references prefer Compose when it has the feature.
  const onNavigate = (target, entry) => {
    if (!workspace || (target.workspace !== undefined && target.workspace !== workspace)) return;
    if (target.kind === 'search') {
      setSearch({ query: target.query ?? '', workspace: target.workspace });
      setPane('search');
    }
    else if (target.kind === 'area') { setArea(target.area); setAreaDraft(target.area); setPane('area'); }
    else if (target.kind === 'feature') {
      if (nav?.canNavigate?.('feature', target.featureId)) nav.openFeature(target.featureId); else showHub(target.featureId);
    } else if (target.kind === 'features') { setCode(''); setDraft(''); setPane('feature'); }
    else if (target.kind === 'note') {
      const from = pane === 'full' ? doc?.from : pane;
      setDoc({ workspace, docId: target.docId, anchor: target.anchor, line: target.line, ledgerPath: target.ledgerPath, from,
        entry: entry?.parent_doc_id === target.docId ? entry : null });
      setPane('full');
    }
    else window.open(hrefFor(target), '_blank', 'noopener'); // a source's folder view: the wiki app, in its own tab
  };
  // A row of the Features list sets the code and opens its hub, here (not the Compose item): the list is the wiki's.
  const pickFeature = (target) => (target.kind === 'feature' ? showHub(target.featureId) : onNavigate(target));
  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;
  useEffect(() => {
    let origin = null;
    try { origin = new URL(frameBase).origin; } catch { /* no frame base: no frame */ }
    const onMessage = (e) => {
      if (!origin || e.origin !== origin || !frameRef.current || e.source !== frameRef.current.contentWindow) return;
      const d = e.data;
      if (d?.source !== WIKI_MESSAGE_SOURCE) return;
      // A fresh frame restores the selected note, anchor and Compose referrer after Wiki sign-in.
      if (d.type === 'signed-in') {
        setFrameRevision(value => value + 1);
        return;
      }
      if (d.type !== 'navigate' || !validTarget(d.target)) return;
      onNavigateRef.current(d.target);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frameBase]);
  const open = (next) => {
    setPane(next);
  };
  const submit = (e) => {
    e.preventDefault();
    const next = draft.trim();
    setCode(next);
    setSearch({ query: next, workspace: undefined });
  };
  const submitArea = (e) => {
    e.preventDefault();
    setArea(areaDraft.trim());
  };
  // react-router's setter shape: a value or an updater of the CURRENT params (the ref, so two calls in one handler both land). `replace` has no meaning here.
  const setGraphParams = useCallback((next) => {
    const resolved = new URLSearchParams(typeof next === 'function' ? next(graphParamsRef.current) : next);
    graphParamsRef.current = resolved;
    setGraphParamsState(resolved);
  }, []);
  // A graph link routes like any other screen's link (a note opens in the Document pane, a feature as a feature); a path with no target
  // (the graph itself, a folder) opens the wiki app in its own tab. Modified clicks go to the browser.
  const GraphLink = useMemo(() => function GraphLink({ to, children, ...rest }) {
    const href = wikiAddress(frameBase, workspace, to);
    const click = (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey || typeof to !== 'string' || !to.startsWith('/')) return;
      e.preventDefault();
      const target = targetOfPath(to);
      if (target) onNavigateRef.current(target); else if (href) window.open(href, '_blank', 'noopener');
    };
    return <a href={href} onClick={click} {...rest}>{children}</a>;
  }, [frameBase, workspace]);
  const graphHost = useMemo(() => ({
    workspace,
    useSearchParams: () => [graphParams, setGraphParams],
    Link: GraphLink,
    useColorMode: () => colorMode,
    aspectHint: GRAPH_ASPECT_HINT,
  }), [workspace, graphParams, setGraphParams, GraphLink, colorMode]);
  // The wiki lists 127.0.0.1 parents only (a `localhost` page is another site: no cookie, no frame).
  const frameable = typeof window === 'undefined' || window.location.hostname === '127.0.0.1';

  // COMP-SUBAPP-HOST-WORKSPACE-1: after a workspace switch the wiki's served workspace is re-read (useWikiTabState). Until it answers
  // the room says so; if the re-check failed it says the wiki is unavailable, never the previous workspace's notes or an empty hub.
  if (!workspace && recheckFailed) {
    return (
      <div className="wiki-tab h-full flex flex-col min-h-0" data-testid="wiki-view">
        <p className="px-3 py-2 text-xs text-muted-foreground" data-testid="wiki-unavailable">Wiki unavailable: checking it for this workspace failed.</p>
      </div>
    );
  }
  const checking = !workspace && availability === 'unknown';
  return (
    <WikiDataProvider key={refresh} client={dataClient} host={scoped.host}>
      <div className="wiki-tab h-full flex flex-col min-h-0" data-visual="panel" data-testid="wiki-view">
        <PaneSwitcher
          panes={PANES}
          active={pane}
          onChange={open}
          label="Wiki panes"
          trailing={(
            <>
              <ExpandVisual name="Wiki" />
              {workspace && <button type="button" className="text-xs underline whitespace-nowrap"
                onClick={() => setRefresh(value => value + 1)}>Refresh Wiki</button>}
              <form onSubmit={submit}>
                <input
                  aria-label="Feature code"
                  list="wiki-feature-codes"
                  className="h-7 w-48 rounded border border-border bg-background px-2 text-sm font-mono"
                  placeholder="Feature code"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
                <datalist id="wiki-feature-codes">{suggestions.codes.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</datalist>
              </form>
              {scoped.chip}
              {standalone && <a title="Open in Wiki" className="text-xs underline whitespace-nowrap" href={standalone} target="_blank" rel="noopener noreferrer">Open in Wiki</a>}
              <span className="ml-auto text-xs text-muted-foreground">{workspace}</span>
            </>
          )}
        />
        {!workspace && availability === 'yes' && !docWaiting && (
          <p role="alert" className="px-3 py-2 text-sm">Wiki has no workspace mapped to this project.</p>
        )}
        {checking && (
          <p className="px-3 py-2 text-xs text-muted-foreground border-b border-border" data-testid="wiki-checking">Checking the wiki for this workspace…</p>
        )}
        {lineLookup?.request === docOpen && lineLookup?.loading && (
          <p role="status" className="px-3 py-2 text-xs text-muted-foreground">Finding the cited document…</p>
        )}
        {lineLookup?.request === docOpen && lineLookup?.error && (
          <p role="alert" className="px-3 py-2 text-xs text-destructive">{lineLookup.error}</p>
        )}
        {docWaiting && (
          <p className="px-3 py-2 text-xs text-muted-foreground border-b border-border" data-testid="wiki-doc-unavailable">
            {wikiUnavailableMessage(docWaiting)}
            {availability === 'yes' ? ' The Wiki answered without a workspace.' : ' Its package is not built in, or the project has no wiki configured.'}
          </p>
        )}
        {workspace && <div hidden={pane === 'full'}
          onClickCapture={(event) => {
            const link = event.target.closest('a[href]');
            if (link && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) origin.current = { link, pane };
          }}
          className={`flex-1 min-h-0 ${visiblePane === 'graph' ? 'relative' : 'overflow-auto p-4'}`}>
          {visiblePane === 'feature' && (code
            ? <FeatureHub featureId={code} workspace={workspace} onNavigate={onNavigate} hrefFor={hrefFor} />
            : <Features workspace={workspace} onNavigate={pickFeature} hrefFor={hrefFor} />)}
          {visiblePane === 'search' && (
            <Search query={search.query} workspace={search.workspace} workspaces={[workspace]} onNavigate={onNavigate} hrefFor={hrefFor} />
          )}
          {visiblePane === 'decisions' && <Decisions workspace={workspace} onNavigate={onNavigate} hrefFor={hrefFor} />}
          {visiblePane === 'sources' && <Sources workspace={workspace} onNavigate={onNavigate} hrefFor={hrefFor} />}
          {visiblePane === 'area' && (
            <>
              <form onSubmit={submitArea} className="mb-4">
                <input
                  aria-label="Area"
                  list="wiki-areas"
                  className="h-7 w-64 rounded border border-border bg-background px-2 text-sm font-mono"
                  placeholder="Area name"
                  maxLength={200}
                  value={areaDraft}
                  onChange={(e) => setAreaDraft(e.target.value)}
                />
                <datalist id="wiki-areas">{suggestions.areas.map((a) => <option key={a} value={a} />)}</datalist>
              </form>
              {area
                ? <AreaDocs area={area} workspace={workspace} onNavigate={onNavigate} hrefFor={hrefFor} />
                : <p className="text-sm text-muted-foreground">Type an area name above, or follow an area link on a doc.</p>}
            </>
          )}
          {visiblePane === 'ledger' && <Ledger period={period} onPeriodChange={setPeriod} workspace={workspace} onNavigate={onNavigate} hrefFor={hrefFor} />}
          {visiblePane === 'graph' && (
            <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">Loading the graph…</p>}>
              <WikiGraph host={graphHost} />
            </Suspense>
          )}
        </div>}
        {workspace && pane === 'full' && (
          <div className="flex-1 min-h-0 flex flex-col">
            {originPane && (
              <button ref={backButton} type="button" className="self-start px-3 py-2 text-xs underline" onClick={() => setPane(originPane)}>
                Back to {PANES.find(item => item.key === originPane)?.label}
              </button>
            )}
            {doc?.entry && (
              <aside aria-label="Indexed entry" className="shrink-0 px-3 py-2 text-xs border-b border-border">
                <span className="text-muted-foreground">Indexed entry · {doc.entry.ts}</span>
                <p className="break-words max-h-24 overflow-auto">{doc.entry.text}</p>
              </aside>
            )}
            {!frameable && (
              <p className="px-3 py-2 text-xs text-muted-foreground border-b border-border">
                The wiki can be framed only by Compose opened at http://127.0.0.1:5195 or :4001. <a className="underline" href={standalone || appUrl} target="_blank" rel="noopener">Open it in a new tab</a>.
              </p>
            )}
            {doc?.line && (
              <WikiSourceLine key={JSON.stringify([doc.workspace, doc.docId, doc.line, doc.ledgerPath])} client={dataClient} workspace={doc.workspace} docId={doc.docId} line={doc.line} ledgerPath={doc.ledgerPath} />
            )}
            {doc?.docId
              ? (
                <iframe key={frameRevision} ref={frameRef} title="wiki" src={documentSrc(frameBase, doc, colorMode.resolved)} referrerPolicy="origin" className="flex-1 w-full border-0 bg-background" />
              )
              : (
                <div className="p-4 text-sm text-muted-foreground" data-testid="document-empty">
                  <p>{doc?.ledgerPath ? 'The full ledger is unavailable in the wiki.' : 'Click a document in Search, Decisions, Ledger or the Graph to read it here.'}</p>
                  <p className="mt-2"><a className="underline" href={appUrl} target="_blank" rel="noopener">Open the wiki app in a new tab</a></p>
                </div>
              )}
          </div>
        )}
      </div>
    </WikiDataProvider>
  );
}

// COMP-SUBAPP-HOST-WORKSPACE-1: ONE re-scope mechanism for all three rooms: the whole room is keyed on the host's workspace id, so a
// switch remounts it (its data provider, client and panes start fresh and the first read goes to the new workspace; nothing of the old
// one survives in state). No package change. Wiki: the server reads follow the workspace root; the served wiki workspace is re-checked by useWikiTabState.
export default function WikiView(props) {
  // The room remounts when the served workspace changes. Bind each request
  // above that boundary, including while its first mapping is still loading.
  const project = props.host?.workspace?.id;
  const { docOpen, workspace } = props;
  const [bound, setBound] = useState(null);
  const same = docOpen && bound?.request === docOpen;
  const stale = same && (bound.expired || bound.project !== project ||
    (bound.workspace && bound.workspace !== workspace));
  if (docOpen && !same) setBound({ request: docOpen, project, workspace });
  else if (stale && !bound.expired) setBound({ ...bound, expired: true });
  else if (same && !stale && !bound.workspace && workspace) setBound({ ...bound, workspace });
  const current = stale ? { ...props, docOpen: null, featureCode: '' } : props;
  return <WikiAccess key={JSON.stringify([project, workspace, props.frameBase])} workspace={workspace} client={props.client}>
    {client => <WikiRoom {...current} client={client} />}
  </WikiAccess>;
}
