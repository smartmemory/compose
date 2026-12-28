import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useConfirm } from '@/components/ui/DialogProvider.jsx';
import { Button } from '@/components/ui/button.jsx';
import { withComposeToken } from '../../lib/compose-api.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { Section } from './settingsParts.jsx';

const URL = '/api/settings/devin';

async function ask(options) {
  const res = await wsFetch(URL, options);
  const said = await res.json().catch(() => null);
  if (res.ok && typeof said?.on === 'boolean') return said;
  throw Object.assign(new Error(said?.error || 'Compose gave no answer.'), { state: said?.state });
}

/** Devin in builds: off until the person allows it, after Stratum's own warning. It is for this computer, not for this project. */
export default function DevinSection() {
  const confirm = useConfirm();
  const [state, setState] = useState(null);
  const [failed, setFailed] = useState(null);
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  const read = useCallback(() => ask().then(
    (said) => { if (here.current) { setState(said); setFailed(null); } },
    (error) => { if (here.current) setFailed('Whether Devin is allowed could not be read. ' + error.message); },
  ), []);
  useEffect(() => { here.current = true; read(); return () => { here.current = false; }; }, [read]);

  async function change(on) {
    setFailed(null);
    if (on && !await confirm({ title: 'Allow Devin in builds?', destructive: true, confirmLabel: 'Allow Devin',
      body: state.warning + ' This is for every project on this computer. Each build that uses Devin says that it ran without this protection.' })) return;
    setBusy(true);
    try {
      setState(await ask({ method: 'POST', headers: withComposeToken({ 'Content-Type': 'application/json' }), body: JSON.stringify({ on, ...(on && { warning: state.warning }) }) }));
    } catch (error) {
      if (error.state) setState(error.state);
      setFailed(error.message);
    } finally { if (here.current) setBusy(false); }
  }

  return (
    <Section title="Devin in builds">
      <div className="space-y-2 text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="devin-switch">
        {!state && !failed && <p>Reading…</p>}
        {state && !state.available && <p>The installed Stratum has no switch for Devin.{state.refusal ? ' ' + state.refusal : ''}</p>}
        {state?.available && <>
          <p><strong className="font-medium text-foreground">{state.on ? 'Allowed on this computer.' : 'Not allowed.'}</strong>{' '}
            {state.on ? 'A build with Devin works without the protection of your original project.' : 'A build that can use Devin does not start.'}</p>
          <p>{state.warning}</p>
          {state.on && state.refusal && <p className="text-foreground">Devin still does not start here. {state.refusal}</p>}
          {state.problem && <p className="text-foreground">{state.path} could not be followed, so Devin is not allowed: {state.problem}</p>}
          {state.mayChange
            ? <Button size="sm" variant="outline" disabled={busy} onClick={() => change(!state.on)}>{state.on ? 'Stop allowing Devin' : 'Allow Devin in builds'}</Button>
            : <p>You change this on the computer Compose runs on.</p>}
          <p>Kept for this computer in {state.path}. No project can change it.</p>
        </>}
        {failed && <p role="alert" className="text-destructive">{failed} {!state && <button type="button" className="underline" onClick={read}>Try again</button>}</p>}
      </div>
    </Section>
  );
}
