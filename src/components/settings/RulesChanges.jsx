import React, { useState } from 'react';
import { Button } from '@/components/ui/button.jsx';
import { settingAffects } from '../../../lib/settings-fields.js';
import { MovedUnder, settingName, settingWord } from './settingsParts.jsx';

/**
 * RulesChanges.jsx: what would change and what it affects, and the ways on: put into effect, keep as a draft, throw away.
 * It stays at the bottom of the page in view while there is something to decide.
 */

const when = (iso) => {
  const date = new Date(iso ?? NaN);
  return Number.isNaN(date.getTime()) ? 'an unknown time' : date.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

function ChangeList({ changes }) {
  const groups = new Map();
  for (const change of changes) {
    const affects = settingAffects(change.path) ?? 'What this affects is unknown.';
    groups.set(affects, [...(groups.get(affects) ?? []), change]);
  }
  return [...groups].map(([affects, group]) => (
    <div key={affects} className="mt-1.5">
      <ul className="m-0 list-none p-0 text-xs text-foreground">
        {group.map(({ path, now, next }) => <li key={path}>{settingName(path)}: {settingWord(now)} → <strong>{settingWord(next)}</strong></li>)}
      </ul>
      <p className="text-[11px] text-muted-foreground">Affects: {affects}</p>
    </div>
  ));
}

function DraftNote({ draft }) {
  if (!draft) return null;
  return (
    <p className="text-xs text-foreground">
      Draft from {when(draft.savedAt)}. It is not in effect.
      {draft.moved?.length > 0 && ` Changed since then: ${draft.moved.map((path) => `${settingName(path)} (was ${settingWord(draft.before?.[path])})`).join(', ')}.`}
    </p>
  );
}

export default function RulesChanges({ settings, form, onSettingsChange, onSaveDraft, onApplyDraft, onDiscardDraft }) {
  const [state, setState] = useState(null); // null | 'saving' | {done} | {error}
  const { changes, edited } = form;
  const { draft } = settings;
  const blocked = Object.keys(form.problems).length > 0;
  const saving = state === 'saving';

  const run = async (steps, done) => {
    setState('saving');
    const clearSent = form.sending();
    for (const step of steps) {
      const answer = await step();
      if (answer?.error) { setState({ error: answer.error }); return; }
    }
    clearSent();
    setState({ done });
  };
  const putIntoEffect = () => {
    if (!draft) return run([() => onSettingsChange(form.patch)], 'In effect now.');
    return run([...(edited ? [() => onSaveDraft(form.patch)] : []), onApplyDraft], 'In effect now. The draft is gone.');
  };

  if (!draft && !changes.length && !blocked) return <p role="status" className="mb-6 text-xs text-muted-foreground">{state?.done ?? ''}</p>;
  return (
    <section aria-label="Changes of the rules" data-testid="rules-changes" className="sticky bottom-0 z-10 mb-6 max-h-[50vh] overflow-auto rounded-md border border-border bg-card p-3 shadow-lg">
      <h3 className="text-sm font-semibold text-foreground">{edited || !draft ? 'Changes that are not saved' : 'Draft'}</h3>
      <DraftNote draft={draft} />
      <ChangeList changes={changes} />
      {!saving && !state?.error && <MovedUnder moved={changes.filter(({ path }) => form.moved.includes(path)).map(({ path, now }) => [settingName(path), settingWord(now)])} />}
      {!changes.length && !blocked && <p className="text-xs text-muted-foreground">Nothing in it differs from what is in effect.</p>}
      {blocked && (
        <p role="alert" className="mt-1.5 text-xs text-destructive">
          Not possible yet: {Object.keys(form.problems).map(settingName).join(', ')}. {draft ? 'The draft and the values' : 'The values'} in effect stay as they are.
        </p>
      )}
      {state?.error && <p role="alert" className="mt-1.5 text-xs text-destructive">{state.error} Your changes are still here.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={saving || blocked || !changes.length} onClick={putIntoEffect}>Put into effect</Button>
        {onSaveDraft && <Button size="sm" variant="outline" disabled={saving || blocked || !edited || !changes.length} onClick={() => run([() => onSaveDraft(form.patch)], 'Kept as a draft.')}>Keep as draft</Button>}
        {edited && <Button size="sm" variant="ghost" disabled={saving} onClick={() => { form.clear(); setState(null); }}>{draft ? 'Undo what is not saved' : 'Discard changes'}</Button>}
        {draft && !edited && <Button size="sm" variant="ghost" disabled={saving} onClick={() => run([onDiscardDraft], 'The draft is gone. Nothing in effect has changed.')}>Discard draft</Button>}
        <span role="status" className="text-xs text-muted-foreground">{saving ? 'Saving...' : state?.done ?? ''}</span>
      </div>
    </section>
  );
}
