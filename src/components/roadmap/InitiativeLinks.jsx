/**
 * InitiativeLinks.jsx (COMP-INITIATIVE-PATHS): a roadmap feature's way into the Dependencies page, in the feature panel.
 *
 * One link per initiative that holds the feature. Nothing is shown when no initiative is set up or none holds it. A failed or
 * invalid reading is a short line, never a silent absence. Back returns to the link.
 */
import React, { useEffect } from 'react';
import { searchWithInitiative, OVERVIEW_PAGE_PARAM } from '../../../lib/view-keys.js';
import { buildUrl } from '../../../lib/url-state.js';
import { FOCUS } from '@/components/cockpit/ops/looks/lookUi.jsx';
import { useWorkspace } from '../../contexts/WorkspaceContext.jsx';
import { choicesFor } from '../../overview/initiativePick.js';
import { pushUrl, restorePlace, takePlace } from '../../overview/place.js';
import { useInitiativePaths } from '../../overview/useInitiativePaths.js';

const LINK = `text-left text-sky-400 hover:underline rounded ${FOCUS}`;
const focusId = (id, pick) => 'initiative-link:' + id + ':' + pick.initiative;

/** Open the Dependencies page at `pick`: one history step, then a popstate so the shell reads it, as Back would. */
export function openInitiative(pick) {
  const { location, history } = window;
  const params = new URLSearchParams(buildUrl({ view: 'first', pane: null, ribbonHash: '', unit: null }, location.search));
  params.set(OVERVIEW_PAGE_PARAM, 'plan');
  pushUrl(location.pathname + searchWithInitiative('?' + params, pick));
  window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
}

export function InitiativeLinks({ id }) {
  const { workspace } = useWorkspace();
  const { data, error } = useInitiativePaths(workspace?.id ?? 'none');
  const choices = data?.state === 'ready' ? choicesFor(data, id) : [];
  useEffect(() => {
    if (!choices.some((c) => focusId(id, c.pick) === window.history.state?.ovPlace?.focus)) return;
    restorePlace(takePlace());
  }, [id, choices.length]);
  if (!data && error) return <div className="text-[11px] text-amber-400" data-testid="feature-initiatives-failed">initiatives could not be read</div>;
  if (['invalid', 'unavailable'].includes(data?.state)) {
    return <div className="text-[11px] text-amber-400" data-testid="feature-initiatives-failed">initiative setup needs attention: {data.config.error}</div>;
  }
  if (!choices.length) return null;
  return (
    <div className="flex flex-col items-start gap-1" data-testid="feature-initiatives">
      {choices.map(({ name, pick }) => (
        <button key={pick.initiative} type="button" className={LINK} data-focus={focusId(id, pick)} onClick={() => openInitiative(pick)}>
          {choices.length === 1 ? 'Show in Dependencies' : 'Show in Dependencies: ' + name}
        </button>
      ))}
    </div>
  );
}
