import { useRoomFocus } from '../cockpit/roomFocus.js';
import { useEffect, useRef, useState } from 'react';
import { forgeApps, openingPane } from '../../../lib/forge-apps.js';
import { createWikiDataClient, hasWikiGrant } from '../../lib/clients/wiki.js';

const recovery = {
  wiki_disabled: 'Disabled for this project. Check the wiki block in .compose/compose.json.',
  config_invalid: 'Check the local Wiki address and tokenEnv in the project configuration.',
  workspace_refused: 'Check the project mapping. Only wiki-eng is supported.',
  token_missing: 'Set the configured Wiki environment variable on the Compose server and restart Compose.',
  refused: 'Access denied. Check the server grant for wiki-eng.',
  offline: 'Cannot reach Wiki. Check the local service and try again.',
};

// Availability alone says the proxy is configured. Confirm the current grant
// through the same project-bound data client as the reader.
function WikiGrant({ workspace }) {
  const [message, setMessage] = useState('Checking Wiki access…');
  useEffect(() => {
    let live = true;
    createWikiDataClient().identity().then(identity => {
      if (live) setMessage(hasWikiGrant(identity, workspace)
        ? 'Access confirmed' : recovery.refused);
    }).catch(error => {
      if (live) setMessage(Object.hasOwn(recovery, error.code) ? recovery[error.code] :
        [401, 403].includes(error.status) ? recovery.refused : recovery.offline);
    });
    return () => { live = false; };
  }, [workspace]);
  return message;
}

function Connection({ app, connections }) {
  const { availability, wikiTab, host } = connections;
  if (host.auth.mode === 'mobile-paired') return 'Available only in local Compose.';
  if (availability[app] === 'unknown') return 'Checking connection. If this persists, check the Compose server and retry.';
  if (availability[app] !== 'yes') {
    if (app === 'wiki' && Object.hasOwn(recovery, wikiTab.reason)) return recovery[wikiTab.reason];
    return 'Unavailable. Check that the app is included in both the local build and server.';
  }
  if (app === 'wiki') return <WikiGrant key={JSON.stringify([host.workspace?.id, wikiTab.workspace])}
    workspace={wikiTab.workspace} />;
  return 'Local handler available';
}

function AppPreference({ app, connections, preference, save, cardRef }) {
  const { label, panes, scope } = forgeApps[app];
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function change(value) {
    setSaving(true);
    setFailed(false);
    try {
      const response = await save({ ui: { appPanes: { [app]: value } } });
      if (response?.error) setFailed(true);
    } catch { setFailed(true); }
    finally { setSaving(false); }
  }
  return <section ref={cardRef} tabIndex={-1} className="rounded-md border border-border p-3 space-y-2 text-xs focus-visible:ring-2 focus-visible:ring-ring" aria-label={label}>
    <div className="flex items-center justify-between gap-2">
      <h4 className="font-medium text-sm">{label}</h4>
      {connections.host.auth.mode !== 'mobile-paired' &&
        <button className="underline" onClick={() => connections.retry(app)}>Recheck {label}</button>}
    </div>
    <p className="text-muted-foreground">{scope}{app === 'wiki' && connections.wikiTab.workspace && <> · {connections.wikiTab.workspace}</>}</p>
    <p role="status"><Connection app={app} connections={connections} /></p>
    <label className="flex flex-wrap items-center justify-between gap-2">Opening pane
      <select className="rounded-md border border-input bg-background p-1" aria-label={label + ' opening pane'}
        disabled={saving} value={openingPane(app, preference) ?? 'remember'} onChange={e => change(e.target.value)}>
        <option value="remember">Remember last pane</option>
        {panes.map(p => <option value={p.key} key={p.key}>{p.label}</option>)}
      </select>
    </label>
    {failed && <p role="alert">Could not save the opening pane. Try again.</p>}
  </section>;
}

export default function ForgeAppSettings({ connections, preferences, save }) {
  const cards = useRef(new Map());
  useRoomFocus('settings', target => {
    if (target.kind !== 'app') return;
    const card = cards.current.get(target.app);
    card?.focus({ preventScroll: true });
    card?.scrollIntoView?.({ block: 'nearest' });
  });
  return <div className="space-y-3">
    <p className="text-xs text-muted-foreground">Local apps use Compose access for {connections.projectName || 'the current project'}. Deep links and focused items take priority over opening panes.
      The last pane is remembered for this session. Handler availability does not verify data freshness.</p>
    {Object.keys(forgeApps).map(app => <AppPreference app={app} key={app} cardRef={node => { cards.current.set(app, node); }} preference={preferences?.[app]} connections={connections} save={save} />)}
  </div>;
}
