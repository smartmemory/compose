/**
 * pageProject.js: the project this page belongs to, for requests, live channels and streams alike.
 *
 * A page keeps its project until the person changes it here. Another window can open a different project on the computer:
 * that does not move this page, it only makes it look up what the computer shows now (contexts/WorkspaceContext.jsx).
 */

/** This page itself went to another project: whatever is bound to the old one starts again. */
export const PAGE_PROJECT_CHANGED = 'compose:page-project-changed';
/** The page has identified its first project. Nothing was switched. */
export const PAGE_PROJECT_READY = 'compose:page-project-ready';
/** The computer may show another project than this page: a channel opened, or the server said that it switched. */
export const LOOK_AT_PROJECT = 'compose:look-at-project';

let project = null;

const say = (name) => { if (typeof window !== 'undefined' && typeof Event === 'function') window.dispatchEvent?.(new Event(name)); };

export const getPageProject = () => project;

export function setPageProject(id) {
  const first = project === null && id != null;
  const moved = project !== null && id !== null && project !== id;
  project = id;
  if (moved) say(PAGE_PROJECT_CHANGED);
  else if (first) say(PAGE_PROJECT_READY);
}

export const lookAtProject = () => say(LOOK_AT_PROJECT);
