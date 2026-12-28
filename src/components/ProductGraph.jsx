import React, { useState } from 'react';
import { updateWindowSelection } from './WindowHistory.jsx';
import { useVisionStore } from './vision/useVisionStore.js';
import GraphView from './vision/GraphView.jsx';

/**
 * ProductGraph — the second window `graph://product`: the items of the window's own project and their links, drawn by
 * the same GraphView as the main window, read-only. Nothing is built in: until the records of THIS project are read, or
 * when it has none, the window says so and draws nothing (A13 E-10).
 */
export default function ProductGraph({ workspace, project }) {
  const { items, connections, connected, snapshotWorkspace } = useVisionStore();
  const [selected, choose] = useState(() => new URLSearchParams(location.search).get('node'));
  const name = project || 'this project';
  function select(id) {
    choose(id || null);
    updateWindowSelection({ node: id });
  }
  if (!connected) return <Note>There is no connection to Compose at the moment. The items of {name} show here as soon as it is back.</Note>;
  if (!workspace || snapshotWorkspace !== workspace) return <Note>Reading the items of {name}…</Note>;
  if (!items.length) {
    return (
      <Note action={<a className="underline" href="?view=tree">Open the project's list</a>}>
        There is nothing to draw: {name} has no items yet. An item that you add in the main window shows here by itself.
      </Note>
    );
  }
  return (
    <div className="h-full flex flex-col">
      <label className="px-3 py-1 text-xs">Selected node
        <select aria-label="Selected node" className="ml-2 bg-background max-w-[65%]" value={selected || ''} onChange={e => select(e.target.value)}>
          <option value="">None</option>
          {items.map(i => <option value={i.id} key={i.id}>{i.title}</option>)}
        </select>
        {selected && !items.some(i => i.id === selected) && <span role="status">Requested node unavailable</span>}
      </label>
      {/* GraphView takes its height from a column of boxes; in a plain box only its bar shows (C5-A13-1) */}
      <div className="flex-1 min-h-0 flex flex-col">
        <GraphView items={items} connections={connections} selectedItemId={selected} onSelect={select} readOnly />
      </div>
    </div>
  );
}

function Note({ children, action }) {
  return (
    <div className="p-4 text-sm">
      <p role="status">{children}</p>
      {action}
    </div>
  );
}
