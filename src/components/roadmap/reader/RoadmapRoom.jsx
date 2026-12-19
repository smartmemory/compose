// Existing node and expansion links retain their original tools and history behavior.
import React, { useState, useEffect } from 'react';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import RoadmapMapView from '../RoadmapMapView.jsx';
import RoadmapReader from './RoadmapReader.jsx';

function classicAddress() {
  const p = new URLSearchParams(location.search);
  return p.has('node') || p.has('open') || p.get('rmTools') === 'map';
}

export default function RoadmapRoom({ entry = 'roadmap-map', graphTools }) {
  const { workspace, error } = useWorkspace();
  const [legacy, setLegacy] = useState(() => new URLSearchParams(location.search).get('rmTools') === 'graph');
  const [classic, setClassic] = useState(classicAddress);
  useEffect(() => {
    const restore = () => {
      setClassic(classicAddress());
      setLegacy(new URLSearchParams(location.search).get('rmTools') === 'graph');
    };
    restore();
    addEventListener('popstate', restore);
    return () => removeEventListener('popstate', restore);
  }, [entry]);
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
        <RoadmapMapView />
      </>
    );
  return (
    <RoadmapReader
      key={workspace?.id}
      workspace={workspace?.id}
      entry={entry}
      classic={
        <>
          {entry === 'roadmap-map' && <button onClick={toggle}>Map tools</button>}
          {graphTools && <button onClick={toggleGraph}>Graph tools</button>}
        </>
      }
    />
  );
}
