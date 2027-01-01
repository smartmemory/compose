import React, { useRef, useState } from 'react';
import { fieldsOf, refusedForChange } from '../../lib/itemEdit.js';
import { runVisionMutation } from './shared/visionMutation.js';

/** Keep a typed group through refreshes. Escape clears it before blur can submit it. */
export default function ItemGroupEditor({ item, onUpdate }) {
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const seen = useRef(null);
  function cancel() {
    seen.current = null;
    setDraft(null);
  }
  async function commit() {
    if (!seen.current || saving) return;
    const group = draft.trim() || null;
    if (group === (item.group || null)) return cancel();
    setSaving(true);
    let answer;
    const saved = await runVisionMutation('Save item', async () =>
      (answer = await onUpdate(item.id, { group }, seen.current)));
    if (saved) cancel();
    else if (refusedForChange(answer)) seen.current = fieldsOf(answer.item, { group });
    setSaving(false);
  }
  return (
    <input
      type="text"
      aria-label="Group"
      className="w-full text-xs bg-muted text-foreground px-2 py-1 rounded-md border border-border outline-none focus:border-ring"
      data-saved={item.group ?? ''}
      value={draft ?? item.group ?? ''}
      placeholder="(none)"
      readOnly={saving}
      onChange={(event) => {
        seen.current ??= fieldsOf(item, { group: null });
        setDraft(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') cancel();
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
      data-testid="item-detail-group-input"
    />
  );
}
