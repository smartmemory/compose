// Existing node and expansion links retain their original tools and history behavior.
import React, { useState, useEffect } from 'react';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import RoadmapMapView from '../RoadmapMapView.jsx';
import RoadmapReader from './RoadmapReader.jsx';

function classicAddress() {
  const p = new URLSearchParams(location.search);
  return p.has('node') || p.has('open') || p.get('rmTools') === 'map';
}

export default function RoadmapRoom() {
  const { workspace, error } = useWorkspace();
  const [classic, setClassic] = useState(classicAddress);
  useEffect(() => {
    const restore = () => setClassic(classicAddress());
    addEventListener('popstate', restore);
    return () => removeEventListener('popstate', restore);
  }, []);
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
  if (classic)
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
      classic={<button onClick={toggle}>Map tools</button>}
    />
  );
}
