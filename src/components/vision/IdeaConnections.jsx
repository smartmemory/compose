import React, { useId, useState } from 'react';
import { Button } from '@/components/ui/button.jsx';
import { openProjectGraph, useProjectModel } from '../../lib/fleetProjects.js';
import EntityLink from '../shared/EntityLink.jsx';
import { ideaHref, mapTargets } from './ideaLinks.js';
import { useIdeaboxStore } from './useIdeaboxStore.js';

const LABEL = 'text-[10px] uppercase tracking-wider text-muted-foreground mb-1';
const LINK = 'text-[11px] underline text-left';

// A plain click stays in this page. A new tab gets the same place from the address.
const inPage = (event, go) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  go();
};

function Target({ target }) {
  if (!target.modules.length) return <EntityLink kind="feature" id={target.text} />;
  return target.modules.map(module => (
    <a key={module.name} href={module.href} className={LINK}
      onClick={event => inPage(event, () => openProjectGraph(module.name, module.lane))}>
      {target.text} · {module.project}</a>
  ));
}

function IdeaLink({ id, workspace, onSelect }) {
  const { ideas, killed } = useIdeaboxStore();
  const idea = [...ideas, ...killed].find(row => row.id === id);
  if (!idea) return <p className="text-[11px]">{id} · not found in this project</p>;
  return <a href={ideaHref(workspace, id)} className={LINK + ' block'}
    onClick={event => inPage(event, () => onSelect(id))}>{id} · {idea.title}</a>;
}

/** One line to fill in, with what is known offered as a choice. */
function ChoiceForm({ label, options, start = '', valid, save, busy, onSubmit, onCancel }) {
  const list = useId();
  const [value, setValue] = useState(start);
  const submit = event => {
    event.preventDefault();
    if (valid(value) && !busy) onSubmit(value.trim());
  };
  return <form className="space-y-1.5" onSubmit={submit}>
    <input autoFocus type="text" disabled={busy} list={list} aria-label={label} placeholder={label} value={value}
      onChange={event => setValue(event.target.value)}
      className="w-full text-[11px] bg-muted text-foreground px-2 py-1.5 rounded border border-border outline-none focus:border-ring" />
    <datalist id={list}>{options.map(option => <option key={option} value={option} />)}</datalist>
    <div className="flex gap-1.5">
      <Button type="button" size="sm" variant="outline" className="flex-1 h-7 text-[10px]" disabled={busy}
        onClick={onCancel}>Cancel</Button>
      <Button type="submit" size="sm" className="flex-1 h-7 text-[10px]" disabled={busy || !valid(value)}>{save}</Button>
    </div>
  </form>;
}

/** The idea on screen when a form opened is the one that is saved, or refused if it changed meanwhile. */
function useChange() {
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [typed, setTyped] = useState(); // refused: the form that opens next, on the newer idea, begins with it
  const run = async (change, value) => {
    setBusy(true);
    setError('');
    try { await change(); setTyped(undefined); }
    catch (err) { setError(err.message); setTyped(value); }
    finally { setForm(null); setBusy(false); }
  };
  const cancel = () => { setForm(null); setTyped(undefined); };
  return { form, setForm, cancel, typed, busy, error, run };
}

function BelongsTo({ idea }) {
  const { model } = useProjectModel();
  const updateIdea = useIdeaboxStore(state => state.updateIdea);
  const { form, setForm, cancel, typed, busy, error, run } = useChange();
  const targets = mapTargets(idea.mapsTo, model);
  const names = [...new Set((model?.projects ?? []).flatMap(project => (project.modules ?? []).map(m => m.name)))];
  return <div data-testid="idea-belongs">
    <p className={LABEL}>Belongs to</p>
    {error && <p role="alert" className="text-xs">{error}</p>}
    {form ? <ChoiceForm label="Module or feature" options={names} start={typed ?? form.mapsTo ?? ''} save="Save" busy={busy}
      valid={value => value.trim() !== (form.mapsTo ?? '')} onCancel={cancel}
      onSubmit={value => run(() => updateIdea(form, { mapsTo: value || null }), value)} />
      : <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {targets.map(target => <Target key={target.text} target={target} />)}
        <button type="button" className="text-[11px] text-muted-foreground hover:underline" onClick={() => setForm(idea)}>
          {targets.length ? 'Change' : 'Choose a module'}</button>
      </div>}
  </div>;
}

function Duplicates({ idea, workspace, onSelect }) {
  const { ideas, markDuplicate, unmarkDuplicate } = useIdeaboxStore();
  const { form, setForm, cancel, typed, busy, error, run } = useChange();
  const originals = ideas.filter(row => row.id !== idea.id && !row.duplicateOf);
  const pick = value => originals.find(row => row.id === /^IDEA-\d+/.exec(value.trim().toUpperCase())?.[0]);
  return <div data-testid="idea-duplicates">
    {error && <p role="alert" className="text-xs">{error}</p>}
    {idea.duplicateOf && <>
      <p className={LABEL}>Duplicate of</p>
      <IdeaLink id={idea.duplicateOf} workspace={workspace} onSelect={onSelect} />
      <button type="button" disabled={busy} className="mt-1 text-[11px] text-muted-foreground hover:underline"
        onClick={() => run(() => unmarkDuplicate(idea))}>Not a duplicate</button>
    </>}
    {idea.duplicates && <>
      <p className={LABEL}>Same idea, recorded again</p>
      {idea.duplicates.map(id => <IdeaLink key={id} id={id} workspace={workspace} onSelect={onSelect} />)}
    </>}
    {form ? <ChoiceForm label="Which idea says the same" options={originals.map(row => `${row.id} · ${row.title}`)}
      start={typed} save="Save as duplicate" busy={busy} valid={value => !!pick(value)} onCancel={cancel}
      onSubmit={value => run(() => markDuplicate(form, pick(value).id), value)} />
      : !idea.duplicateOf && !idea.duplicates && originals.length > 0 && (
        <button type="button" className="text-[11px] text-muted-foreground hover:underline"
          onClick={() => setForm(idea)}>This is a duplicate</button>
      )}
  </div>;
}

/** What an idea belongs to and which ideas say the same, as links that can be followed and changed. */
export default function IdeaConnections({ idea, workspace, onSelect }) {
  return <>
    <BelongsTo idea={idea} />
    <Duplicates idea={idea} workspace={workspace} onSelect={onSelect} />
  </>;
}
