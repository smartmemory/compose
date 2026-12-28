/** A normal edit saves on blur. Distinct notes and feature text require an explicit choice. */
import React from 'react';
import { separateDescription } from '../../../lib/item-record.js';

export function DescriptionLabel({ item }) {
  const separate = separateDescription(item);
  const style = 'text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1';
  return <>
    {separate && <>
      <p className={style}>Feature description</p>
      <p className="text-xs whitespace-pre-wrap break-words mb-3">{item.recordFields.description}</p>
    </>}
    <p className={style}>{separate ? 'Card notes' : 'Description'}</p>
  </>;
}

export function ItemDescriptionEditor({ item, value, change, commit, cancel }) {
  const separate = separateDescription(item);
  return <>
    <textarea
      aria-label={separate ? 'Card notes' : 'Description'}
      className="w-full text-xs bg-muted text-foreground px-2 py-1.5 rounded border border-ring outline-none resize-none"
      rows={4}
      value={value}
      onChange={event => change(event.target.value)}
      onBlur={separate ? undefined : () => commit()}
      onKeyDown={event => { if (event.key === 'Escape') cancel(); }}
      autoFocus
    />
    {separate && <div className="text-xs space-y-2">
      <p>The feature has a different description. Replacing it saves these notes in both places.</p>
      <button type="button" className="underline mr-3" onClick={() => commit(item.recordFields.description)}>Replace feature description</button>
      <button type="button" onClick={cancel}>Cancel</button>
    </div>}
  </>;
}
