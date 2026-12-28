/**
 * editorFields.jsx: the text fields the Flow editor's side panels share (StepInspector, ContractEditor).
 */
import React, { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils.js';
import { isStructured, sameValue, textToValue, valueToText } from '../../lib/value-text.js';

export const INPUT_CLS =
  'w-full text-xs bg-muted text-foreground px-2 py-1 rounded border border-border outline-none focus:border-ring';

/**
 * Inline-commit text input: keeps a local buffer so a half-typed rename doesn't fire on every keystroke, and commits on blur /
 * Enter. `onCommit` returning false means refused: the old name is shown again.
 */
export function CommitInput({ value, disabled, placeholder, className, onCommit }) {
  const [draft, setDraft] = useState(value ?? '');
  useEffect(() => { setDraft(value ?? ''); }, [value]);
  const commit = () => {
    const next = draft.trim();
    if (!next || next === value || onCommit(next) === false) setDraft(value ?? '');
  };
  return (
    <input
      type="text"
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      onChange={e => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
      className={cn(className, disabled && 'opacity-60 cursor-not-allowed')}
    />
  );
}

/**
 * A value edited as text that keeps its kind (value-text.js). A value with parts is shown as its YAML; while its text cannot be
 * read, the last readable value stays in the workflow and the field says so.
 */
export function ValueField({ value, onChange, disabled, placeholder, className }) {
  const base = useRef(value); // the value the text started from: it says which kind to keep
  const sent = useRef(value);
  const [text, setText] = useState(() => valueToText(value));
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    if (sameValue(value, sent.current)) return; // our own edit coming back
    base.current = value;
    sent.current = value;
    setText(valueToText(value));
    setUnread(false);
  }, [value]);

  const change = (next) => {
    setText(next);
    const read = textToValue(next, base.current);
    setUnread(!read.ok);
    if (!read.ok || sameValue(read.value, sent.current)) return;
    sent.current = read.value;
    onChange(read.value);
  };

  const cls = cn(INPUT_CLS, className, disabled && 'opacity-60 cursor-not-allowed');
  if (!isStructured(base.current)) {
    return <input type="text" value={text} disabled={disabled} placeholder={placeholder} onChange={e => change(e.target.value)} className={cls} />;
  }
  return (
    <div className="flex-1 min-w-0">
      <textarea value={text} disabled={disabled} rows={Math.min(8, text.split('\n').length)} aria-invalid={unread} spellCheck={false}
        onChange={e => change(e.target.value)} className={cn(cls, 'resize-y font-mono')} />
      {unread && (
        <p role="alert" className="text-[10px] text-destructive">
          This text cannot be read yet, write it as name: value. Until then the workflow keeps the last readable version.
        </p>
      )}
    </div>
  );
}
