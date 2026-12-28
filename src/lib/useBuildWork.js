/**
 * useBuildWork: the build folders of the open project, one reading for all places of a page.
 *
 * Read again when a build changes, when the page is looked at again and every few seconds while it is visible, so a second tab or a
 * restarted server is seen. A failed reading keeps the last rows and says so. It is never an empty list.
 * The size is counted by walking the folders, so it is asked for only where it is shown and only when a folder has changed.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { EMPTY_WORK, fetchBuildWork, fetchWorkSizes } from './buildWork.js';
import { getPageProject } from './pageProject.js';

const READ_EVERY_MS = 10_000;
const BLANK = { project: null, work: EMPTY_WORK, known: false, error: null, sizes: null };
let state = BLANK;
let asked = 0;
let measured = '';
let timer = null;
const listeners = new Set();
const measuring = new Set();

function set(next) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

/** Reads the list again. A later reading always wins over an earlier one that answers late. */
export async function refreshBuildWork() {
  const mine = ++asked;
  try {
    const work = await fetchBuildWork();
    if (mine !== asked) return;
    const project = getPageProject();
    const moved = project !== state.project;
    if (moved) measured = '';
    set({ project, work, known: true, error: null, ...(moved && { sizes: null }) });
    measure();
  } catch (error) {
    if (mine !== asked) return;
    console.warn('[build] the build folders could not be read:', error.message);
    const project = getPageProject();
    set(project === state.project ? { error: 'The build folders could not be read just now.' } : { ...BLANK, project, error: 'The build folders could not be read just now.' });
  }
}

async function measure() {
  if (!measuring.size) return;
  const { project } = state;
  const now = state.work.map((row) => row.id + row.updatedAt + row.folder).join();
  if (now === measured) return;
  measured = now;
  try {
    const sizes = await fetchWorkSizes();
    if (measured === now && project === getPageProject()) set({ sizes });
  } catch (error) {
    console.warn('[build] the size of the build folders could not be read:', error.message);
    if (measured === now) { measured = ''; set({ sizes: null }); }
  }
}

const look = () => { if (document.visibilityState !== 'hidden') refreshBuildWork(); };

function subscribe(listener) {
  listeners.add(listener);
  if (listeners.size === 1) {
    timer = setInterval(look, READ_EVERY_MS);
    document.addEventListener('visibilitychange', look);
    window.addEventListener('focus', look);
    refreshBuildWork();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', look);
    window.removeEventListener('focus', look);
  };
}

/**
 * @param {{ sizes?: boolean, after?: unknown }} [options] `sizes`: this place shows how much disk the folders take. `after`: read
 *   again when this changes, for example the state of the running build.
 */
export function useBuildWork({ sizes = false, after = null } = {}) {
  const now = useSyncExternalStore(subscribe, () => state, () => BLANK);
  useEffect(() => {
    if (!sizes) return undefined;
    const token = {};
    measuring.add(token);
    if (state.known) measure();
    return () => { measuring.delete(token); };
  }, [sizes]);
  useEffect(() => { if (after !== null && state.known) refreshBuildWork(); }, [after]);
  const project = getPageProject();
  useEffect(() => { if (state.known && state.project !== project) refreshBuildWork(); }, [project]);
  return now.project === project ? now : BLANK;
}
