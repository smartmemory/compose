/**
 * SavedLayoutNote.jsx — one line over the graph when its cards stand where they were put on another map (B-GL1).
 * The positions are used all the same, for every card that still exists.
 */
import React from 'react';

/** What to say about saved positions: null when they were made for the map on screen. */
export function layoutNote({ project, madeFor }, version) {
  if (!madeFor) return 'These card positions were saved earlier. Which version of the map they were made for is unknown.';
  if (madeFor.project !== project) return 'The cards stand where they were saved for another project.';
  if (madeFor.version !== version) return 'The map has changed since these card positions were saved. Any new card was placed automatically.';
  return null;
}

export default function SavedLayoutNote({ layout, version, used }) {
  const text = used && layout ? layoutNote(layout, version) : null;
  if (!text) return null;
  return <p role="status" data-testid="graph-layout-note" className="px-3 pb-1.5" style={{ fontSize: 11, color: '#b1bfd4' }}>{text}</p>;
}
