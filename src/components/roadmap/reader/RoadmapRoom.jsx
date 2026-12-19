// Existing node and expansion links retain their original tools and history behavior.
import React, { useState, useEffect } from 'react';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import RoadmapMapView from '../RoadmapMapView.jsx';
import { recordsList, showRecords } from '../../../../lib/url-state.js';
import RoadmapReader from './RoadmapReader.jsx';

// On a tab click the shell updates the URL after its children render. Only
// restore a tool overlay belonging to this entry (including on Back/Forward).
function toolsAt(entry) {
  const p = new URLSearchParams(location.search);
  const tool = p.has('view') && p.get('view') !== entry ? null : p.get('rmTools');
  return { records: entry === 'tree' && recordsList(p), classic: p.has('node') || p.has('open') || tool === 'map', legacy: tool === 'graph' };
}

export default function RoadmapRoom({ entry = 'roadmap-map', graphTools, listTools, onRoadmapSwitch }) {
  const { workspace, error } = useWorkspace();
  const [records, setRecords] = useState(() => toolsAt(entry).records);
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
    history.pushState(history.state, '', url);
    setRecords(!records);
  }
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
    history.pushState(history.state, '', url);
    setLegacy(!legacy);
  }
  if (legacy && graphTools)
    return (
      <>
        <div className="flex items-center flex-wrap gap-3 px-4 py-2 text-sm">
          <button onClick={toggleGraph}>‹ Roadmap</button>Workspace graph tools · Includes ideas and agent activity.
          Its export reflects workspace state.
        </div>
        {graphTools}
      </>
    );
  function toggle() {
    const url = new URL(location.href);
    if (classic) for (const key of ['node', 'open', 'rmTools']) url.searchParams.delete(key);
    else url.searchParams.set('rmTools', 'map');
    history.pushState(history.state, '', url);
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
        <RoadmapMapView key={workspace?.id} />
      </>
    );
  return (
    <RoadmapReader
      key={workspace?.id}
      workspace={workspace?.id}
      entry={entry}
      onRoadmapSwitch={onRoadmapSwitch}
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
