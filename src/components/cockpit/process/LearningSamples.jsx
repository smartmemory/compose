// A scoped baseline stays in the lesson history. Only Save changes project records.
import React, { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '../../ui/dialog.jsx';
import { stamp } from '../../../lib/lessonView.js';
import { withComposeToken } from '../../../lib/compose-api.js';
import { wsFetch } from '../../../lib/wsFetch.js';
import SampleResults from './SampleResults.jsx';

const button = 'rounded-md border border-border px-3 py-1.5 font-medium hover:bg-accent disabled:opacity-60';
const box = 'flex max-h-[90dvh] w-[min(37rem,94vw)] max-w-none flex-col gap-3 overflow-y-auto p-4 text-xs [overflow-wrap:anywhere]';
const select = 'block mt-1 w-full rounded border border-border bg-background p-2 text-sm';
const title = row => row.flow + ' · ' + row.stepId;
const unknown = 'No confirmation came back. Retry the same selection or refresh history to check for a saved baseline.';

export default function LearningSamples({learning,texts,onChanged}) {
  if (!learning) return null;
  if (learning.unavailable) return <p role="alert">Saved comparisons or source totals could not be verified. Refresh history before comparing.</p>;
  const {available,saved} = learning;
  const name = row => {
    const version = texts.find(t => t.revisionId === row.revisionId)?.number;
    return title(row) + (version ? ' · Text ' + version : ' · ' + row.revisionId.slice(0,10));
  };
  return <div className="flex flex-wrap items-center gap-2">
    {!!available.length && onChanged && <NewBaseline {...{available,name,onChanged}}/>}
    {!!saved.length && <SavedBaselines {...{saved,name}}/>}
    {learning.incomplete && <p>New baselines need a complete reading.</p>}
  </div>;
}

function NewBaseline({available,name,onChanged}) {
  const [open,setOpen] = useState(false);
  const [source,setSource] = useState(available[0].source);
  const [edits,setEdits] = useState({});
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [pending,setPending] = useState(null);
  const sample = available.find(s => s.source === source);
  const exclusions = edits[source] ?? [];
  function change(runId,reason) {
    const other = exclusions.filter(row => row.runId !== runId);
    setEdits({...edits,[source]:reason === null ? other : [...other,{runId,reason}]});
    setMessage('');
  }
  async function save() {
    if (busy || !sample) return;
    const command = pending ?? {action:'freeze',mark:crypto.randomUUID(),source,
      revisionId:sample.revisionId,stepId:sample.stepId,exclusions};
    setBusy(true);
    setPending(command);
    try {
      const response = await wsFetch('/api/process/lessons',{ method:'POST',
        headers:withComposeToken({'Content-Type':'application/json'}),body:JSON.stringify(command) });
      const result = await response.json();
      if (response.ok && result?.saved === true && result.mark === command.mark && result.source === command.source) {
        setOpen(false);
        setMessage('');
        setPending(null);
        setEdits(current => ({...current,[source]:[]}));
        onChanged();
      } else if (response.status >= 400 && response.status < 500) {
        setPending(null);
        setMessage([401,403].includes(response.status) ? 'Open Compose on this computer to save.' : result?.error || 'Refresh the lesson history.');
      } else setMessage(unknown);
    } catch { setMessage(unknown); }
    finally { setBusy(false); }
  }
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger type="button" className={button}>Save a baseline</DialogTrigger>
    <DialogContent className={box}>
      <DialogTitle className="pr-6">Save a baseline</DialogTitle>
      <DialogDescription>Compare with later work. Excluded runs keep their original reports.</DialogDescription>
      <label>Workflow, step and guidance
        <select className={select} value={source} disabled={!!pending} onChange={e => {setSource(e.target.value);setMessage('');}}>
          {!sample && <option value={source}>Selection changed</option>}
          {available.map(s => <option key={s.source} value={s.source}>{name(s)}</option>)}
        </select>
      </label>
      {sample ? <div className="flex min-h-[13rem] flex-col gap-1" key={source}>
        <SampleResults sample={sample} exclusions={exclusions} onChange={pending ? undefined : change}/>
      </div> : <p role="alert">This reading changed. Select the results again.</p>}
      {message && <p role="alert">{message}</p>}
      <button type="button" className={button} disabled={!sample || busy || exclusions.some(r => !r.reason.trim())}
        onClick={save}>{busy ? 'Saving…' : pending ? 'Retry save' : 'Save comparison'}</button>
    </DialogContent>
  </Dialog>;
}

function SavedBaselines({saved,name}) {
  const [mark,setMark] = useState('');
  const sample = saved.find(r => r.mark === mark) ?? saved[0];
  return <Dialog>
    <DialogTrigger type="button" className={button}>Saved baselines ({saved.length})</DialogTrigger>
    <DialogContent className={box}>
      <DialogTitle className="pr-6">Saved baselines</DialogTitle>
      <DialogDescription>Each baseline preserves what was known when you saved it. Later results stay separate.</DialogDescription>
      <select aria-label="Saved baseline" value={sample.mark} className={select} onChange={e => setMark(e.target.value)}>
        {saved.map(r => <option key={r.mark} value={r.mark}>{name(r)} · {stamp(r.at)}</option>)}
      </select>
      {!sample.current && <p role="note">The current reading differs or is incomplete. These are the original results.</p>}
      <div key={sample.mark} className="flex min-h-[13rem] flex-col gap-1">
        <SampleResults sample={sample} exclusions={sample.exclusions}/>
      </div>
    </DialogContent>
  </Dialog>;
}
