import React, { useCallback, useEffect, useRef, useState } from 'react';
import { TEXT_SIZE } from '../../../lib/settings-fields.js';
import useDismissable from './useDismissable.js';

/**
 * Inside the ⋯ menu, Escape belongs to the open Display list: it closes, its button gets the focus, and the menu around
 * it stays. Capture, so this runs before the window listeners of the menu and of this list (useDismissable). A focus that
 * fell to the page (the focused control became disabled) counts as inside.
 */
function useEscapeClosesOnlyThis(active, rootRef, onClose) {
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      const focused = document.activeElement;
      if (focused && focused !== document.body && !rootRef.current?.contains(focused)) return;
      e.stopPropagation();
      onClose();
      rootRef.current?.querySelector('[aria-haspopup]')?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active, rootRef, onClose]);
}

/**
 * Display ▾ (COMP-AUDIT-17): theme, font size and device pairing in one
 * labelled popover, so the header carries words instead of a row of glyphs.
 * Theme and font size are saved for the open project. More choices and a
 * preview are on the Settings page.
 */
export default function DisplayMenu({
  display, onChange, isDark, unreadable = false,
  onPairDevice, inline = false,
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const fontSize = display?.textSize ?? TEXT_SIZE.default;
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, rootRef, close, { returnFocus: true });
  useEscapeClosesOnlyThis(inline && open, rootRef, close);

  return (
    <div ref={rootRef} className={inline ? 'relative w-full' : 'relative shrink-0'} data-testid="display-menu">
      <button
        type="button"
        className={inline ? 'compose-btn-icon w-full justify-start' : 'compose-btn-icon'}
        onClick={() => setOpen(v => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Theme, font size and phone pairing"
        data-pair-return={inline ? undefined : "true"}
        data-testid="display-menu-trigger"
      >
        Display ▾
      </button>
      {open && (
        <div
          role="menu"
          className={`${inline ? 'static w-full' : 'absolute top-full right-0 w-56 z-50'} mt-1 rounded-md border border-border bg-popover shadow-lg p-2 space-y-2`}
          data-testid="display-menu-popover"
        >
          <p className="px-1 text-xs font-medium text-muted-foreground">Appearance of this project</p>
          <button
            type="button"
            role="menuitem"
            onClick={() => onChange({ theme: isDark ? 'light' : 'dark' })}
            disabled={unreadable}
            className="w-full text-left px-1 py-1 rounded text-[11px] text-foreground hover:bg-muted/50 disabled:opacity-40"
            data-testid="display-theme"
          >
            {isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          </button>
          <div className="flex items-center gap-1 px-1">
            <span className="text-[11px] text-foreground mr-auto">Font size</span>
            <button
              type="button"
              className="compose-btn-icon"
              onClick={() => onChange({ textSize: fontSize - 1 })}
              disabled={unreadable || fontSize <= TEXT_SIZE.min}
              title="Decrease font size"
            >
              A&#x2212;
            </button>
            <span className="text-[10px] tabular-nums min-w-[20px] text-center text-muted-foreground">{fontSize}</span>
            <button
              type="button"
              className="compose-btn-icon"
              onClick={() => onChange({ textSize: fontSize + 1 })}
              disabled={unreadable || fontSize >= TEXT_SIZE.max}
              title="Increase font size"
            >
              A+
            </button>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => onChange({ textSize: TEXT_SIZE.default })}
            disabled={unreadable || fontSize === TEXT_SIZE.default}
            className="w-full text-left px-1 py-1 rounded text-[11px] text-foreground hover:bg-muted/50 disabled:opacity-40"
            title="Reset to default size"
          >
            Reset font size
          </button>
          <p className="border-t border-border pt-2 px-1 text-xs font-medium text-muted-foreground">Device access</p>
          <button
            type="button"
            role="menuitem"
            aria-haspopup="dialog"
            onClick={() => { setOpen(false); onPairDevice?.(); }}
            className="w-full text-left px-1 py-1 rounded text-[11px] text-foreground hover:bg-muted/50"
            data-testid="display-pair"
          >
            Pair phone
          </button>
        </div>
      )}
    </div>
  );
}
