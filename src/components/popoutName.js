import { gatePageName, readGatePage } from '../lib/gateChange.js';

/** Plain names for what a second window shows, and for the project it belongs to (A11 F4). */

export function popoutName(path) {
  const gate = readGatePage(path);
  if (gate) return gatePageName(gate);
  if (path.startsWith('gate://')) return 'Approval';
  if (path === 'vision://surface') return 'Project view';
  if (path === 'graph://product') return 'Project graph';
  if (path.startsWith('graph://')) {
    const name = path.replace('graph://', '');
    return name.charAt(0).toUpperCase() + name.slice(1) + ' Graph';
  }
  const parts = path.split('/');
  return parts.length > 1 ? parts.slice(-2).join('/') : parts[parts.length - 1];
}

/** The project's folder name, as in the main window; its id when the server names no folder; '' when neither is known. */
export function projectOf(workspace) {
  return String(workspace?.root ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? workspace?.id ?? '';
}
