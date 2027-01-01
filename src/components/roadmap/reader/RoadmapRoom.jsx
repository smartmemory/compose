// Existing node and expansion links retain their original tools and history behavior.
import React, { useState, useEffect, useRef } from 'react';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import RoadmapMapView from '../RoadmapMapView.jsx';
import { recordsList, showRecords } from '../../../../lib/url-state.js';
import RoadmapReader from './RoadmapReader.jsx';
import { GraphLinks } from './GraphLinks.jsx';
import { useVisionStore } from '../../vision/useVisionStore.js';
import { pushReaderVisit, readState, useRead } from './useReader.js';
import { useSuiteSearch } from '../../../overview/destinations.js';
import { isRemoteMode } from '../../../lib/wsUrl.js';

// On a tab click the shell updates the URL after its children render. Only
// restore a tool overlay belonging to this entry (including on Back/Forward).
function toolsAt(entry) {
  const p = new URLSearchParams(location.search);
  const tool = p.has('view') && p.get('view') !== entry ? null : p.get('rmTools');
  return { records: entry === 'tree' && recordsList(p), classic: p.has('node') || p.has('open') || tool === 'map', legacy: tool === 'graph' };
}

export default function RoadmapRoom({ entry = 'roadmap-map', graphTools, listTools, listEmpty = false, onRoadmapSwitch, selection, onPick }) {
  const { workspace, error } = useWorkspace();
  const params = new URLSearchParams(useSuiteSearch());
  const requested = params.get('rm');
  // A saved proposal can come directly from Research, without an item or target.
  // Ignore the list and new-proposal views unless they name a saved draft.
  const discussion = params.get('rm_tab') === 'drafts' &&
    [params.get('rm_proposal'), params.get('rm_draft')].find(id => id?.startsWith('discussion:'));
  const record = discussion || ['item', 'watch', 'feature', 'target', 'record', 'event'].map(k => params.get('rm_' + k)).find(Boolean);
  const elsewhere = requested && workspace?.id && workspace.id !== requested && record && !error;
  const [records, setRecords] = useState(() => toolsAt(entry).records);
  const loadedOf = useVisionStore((s) => s.snapshotWorkspace); // whose tracker items are loaded: before that "empty" means nothing
  const [, again] = useState(0);
  const [legacy, setLegacy] = useState(() => toolsAt(entry).legacy);
  const [classic, setClassic] = useState(() => toolsAt(entry).classic);
  useEffect(() => {
    const restore = () => {
      const next = toolsAt(entry);
      setRecords(next.records);
      setClassic(next.classic);
      setLegacy(next.legacy);
    };
    restore();
    addEventListener('popstate', restore);
    return () => removeEventListener('popstate', restore);
  }, [entry]);
  function toggleList() {
    const url = new URL(location.href);
    if (records) url.searchParams.delete('rmTools');
    else {
      showRecords(url.searchParams, workspace.id);
    }
    pushReaderVisit(url.search + url.hash, workspace?.id);
    setRecords(!records);
  }
  // A06-N4: with nothing in the tracker the list is that of the roadmap, unless there is no roadmap either.
  // Asked once: whoever chooses "Tracker list" afterwards gets it.
  const asked = useRef(null);
  const ask = !elsewhere && !!listTools && listEmpty && loadedOf === workspace?.id && !records && !!workspace?.id && asked.current !== workspace.id && !error;
  const roadmap = useRead(ask || (legacy && graphTools && !elsewhere && !error) ? workspace?.id : null, '');
  const answered = !!(roadmap.none || roadmap.data || roadmap.error);
  useEffect(() => {
    if (!ask || !answered) return;
    asked.current = workspace.id;
    if (roadmap.none || (roadmap.data && !roadmap.data.features?.length)) { again((n) => n + 1); return; }
    const url = new URL(location.href);
    showRecords(url.searchParams, workspace.id);
    history.replaceState(history.state, '', url);
    setRecords(true);
  }, [ask, answered]);
  if (elsewhere) {
    function stay() {
      const url = new URL(location.href);
      for (const key of [...url.searchParams.keys()]) {
        if (/^rm(_|Tools$|$)/.test(key) || key === 'node' || key === 'open') url.searchParams.delete(key);
      }
      pushReaderVisit(url.search + url.hash, workspace.id);
      window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    }
    return (
      <section className="rr">
        <div className="rr-panel rr-pad" role="alert">
          <p>This link belongs to another project. <strong>{record}</strong> was requested in {requested}.</p>
          {onRoadmapSwitch && !isRemoteMode() && (
            <button type="button" onClick={() => onRoadmapSwitch(requested, readState(requested))}>Open original project</button>
          )}
          <button type="button" onClick={stay}>Stay in this project</button>
        </div>
      </section>
    );
  }
  if (ask) return <p role="status" className="p-4 text-sm">Reading the roadmap…</p>;
  if (listTools && !records)
    return (
      <>
        {workspace?.id && !error && (
          <button className="self-start text-sm px-4 py-2" onClick={toggleList}>Roadmap records</button>
        )}
        {listTools}
      </>
    );
  function toggleGraph() {
    const url = new URL(location.href);
    if (legacy) url.searchParams.delete('rmTools');
    else url.searchParams.set('rmTools', 'graph');
    pushReaderVisit(url.search + url.hash, workspace?.id);
    setLegacy(!legacy);
  }
  if (legacy && graphTools)
    return (
      <>
        <div className="flex items-center flex-wrap gap-3 px-4 py-2 text-sm">
          <button onClick={toggleGraph}>‹ Roadmap</button>Workspace tracker · Counts and exports use tracker items and links. Ideas and agents are optional layers.
        </div>
        {workspace?.id && !error && <GraphLinks workspace={workspace.id} roadmap={roadmap} />}
        {graphTools}
      </>
    );
  function toggle() {
    const url = new URL(location.href);
    if (classic) for (const key of ['node', 'open', 'rmTools']) url.searchParams.delete(key);
    else url.searchParams.set('rmTools', 'map');
    pushReaderVisit(url.search + url.hash, workspace?.id);
    setClassic(!classic);
  }
  if (error && !classic)
    return (
      <p role="alert" className="p-4">
        The workspace could not be verified. Reload Compose to retry.
      </p>
    );
  if (classic && entry === 'roadmap-map')
    return (
      <>
        <button className="self-start text-sm px-4 py-2" onClick={toggle}>
          ‹ Roadmap reader
        </button>
        <RoadmapMapView selection={selection} onPick={onPick} key={workspace?.id} />
      </>
    );
  return (
    <RoadmapReader
      key={workspace?.id}
      workspace={workspace?.id}
      entry={entry}
      onRoadmapSwitch={onRoadmapSwitch}
      selection={selection}
      onPick={onPick}
      classic={
        <>
          {entry === 'roadmap-map' && <button onClick={toggle}>Map tools</button>}
          {listTools && <button onClick={toggleList}>Tracker list</button>}
          {graphTools && <button onClick={toggleGraph}>Graph tools</button>}
        </>
      }
    />
  );
}
