import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';

// Expand the existing surface. Remounting a canvas loses its pan, focus and renderer.
export default function ExpandVisual({ name }) {
  const [expanded, setExpanded] = useState(false);
  const stop = useRef(null);
  useEffect(() => () => stop.current?.(false), []);

  async function toggle(event) {
    event.stopPropagation();
    if (stop.current) return stop.current(true);
    const button = event.currentTarget;
    const panel = button.closest('[data-visual]');
    if (!panel || document.querySelector('[data-expanded-visual]')) return;
    const scroll = [panel, ...panel.querySelectorAll('*')]
      .filter((el) => el.scrollLeft || el.scrollTop)
      .map((el) => [el, el.scrollLeft, el.scrollTop]);
    // A drawer or modal outside the expanded element must remain reachable.
    const dialogs = () =>
      [...document.querySelectorAll('[role="dialog"]:not([hidden]),dialog[open]')].filter(
        (el) => !panel.contains(el),
      );
    const initialDialogs = new Set(dialogs());
    const observer = new MutationObserver(() => {
      if (dialogs().some((el) => !initialDialogs.has(el))) close(true, false);
    });
    const background = getComputedStyle(panel).backgroundColor;
    const inert = [];
    let fallback = false;
    const resize = () => {
      if (!document.querySelector('[role="dialog"]:not([hidden])')) window.dispatchEvent(new Event('resize'));
    };
    const onChange = () => {
      if (document.fullscreenElement !== panel && !fallback) close(true);
    };
    const onKey = (e) => {
      if (e.key !== 'Escape' || panel.querySelector('dialog[open], [popover]:popover-open')) return;
      e.stopPropagation();
      e.preventDefault();
      close(true);
    };
    function close(restore, focus = true) {
      observer.disconnect();
      if (stop.current !== close) return;
      stop.current = null;
      document.removeEventListener('fullscreenchange', onChange);
      window.removeEventListener('keydown', onKey, true);
      if (document.fullscreenElement === panel) document.exitFullscreen().catch(() => {});
      if (fallback) {
        if (panel.hasAttribute('popover')) {
          if (panel.matches(':popover-open')) panel.hidePopover();
          panel.removeAttribute('popover');
        }
        for (const el of inert) el.inert = false;
      }
      panel.removeAttribute('data-expanded-visual');
      panel.style.removeProperty('--visual-background');
      const previousFocus = document.activeElement;
      if (restore) setExpanded(false);
      requestAnimationFrame(() => {
        resize();
        if (!restore || !button.isConnected) return;
        for (const [el, x, y] of scroll) {
          el.scrollLeft = x;
          el.scrollTop = y;
        }
        // Keyboard navigation may already have moved on while native full screen was closing.
        if (focus && (document.activeElement === previousFocus || document.activeElement === document.body))
          button.focus({ preventScroll: true });
      });
    }
    stop.current = close;
    try {
      await panel.requestFullscreen();
    } catch {
      if (stop.current !== close) return;
      // Some mobile and embedded browsers only allow expansion within the tab.
      fallback = true;
      if (panel.showPopover) {
        panel.setAttribute('popover', 'manual');
        try {
          panel.showPopover();
        } catch {
          panel.removeAttribute('popover');
        }
      }
      for (let node = panel; node && node !== document.body; node = node.parentElement) {
        for (const sibling of node.parentElement?.children ?? []) {
          if (sibling !== node && sibling instanceof HTMLElement && !sibling.inert) {
            sibling.inert = true;
            inert.push(sibling);
          }
        }
      }
    }
    if (stop.current !== close) {
      if (document.fullscreenElement === panel) await document.exitFullscreen();
      return;
    }
    if (background.startsWith('rgb(')) panel.style.setProperty('--visual-background', background);
    panel.setAttribute('data-expanded-visual', fallback ? 'window' : 'native');
    document.addEventListener('fullscreenchange', onChange);
    window.addEventListener('keydown', onKey, true);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['hidden', 'open'],
    });
    setExpanded(true);
    button.focus({ preventScroll: true });
    requestAnimationFrame(resize);
  }
  const Icon = expanded ? Minimize2 : Maximize2;
  const label = expanded ? 'Exit full screen' : 'Full screen · ' + name;
  return (
    <button
      type="button"
      className="visual-expand"
      aria-label={label}
      title={expanded ? 'Exit full screen (Esc)' : label}
      aria-pressed={expanded}
      onClick={toggle}
    >
      <Icon size={16} aria-hidden="true" />
    </button>
  );
}
