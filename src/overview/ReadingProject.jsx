import React from 'react';
import './reading-project.css';

// This is the source of the current reading. The product selector narrows that
// source and must never imply access to all the workspaces on this computer.
export function ReadingProject({ id }) {
  return id ? <small className="reading-project">Project <bdi>{id}</bdi></small> : null;
}
