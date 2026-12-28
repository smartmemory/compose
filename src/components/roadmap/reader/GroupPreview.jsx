import { graphStatus } from './model.js';
import React, { useLayoutEffect, useRef } from 'react';

export function clippedTitle(node) {
  const title = node.querySelector('strong');
  return title.scrollHeight > title.clientHeight + 1 || title.scrollWidth > title.clientWidth + 1;
}

// The map clips its contents. Open the preview in the top layer, including in full screen.
export function GroupPreview({ preview, setPreview, choose }) {
  const { node, row, touch, feature } = preview;
  const ref = useRef(null);
  // A host without the Popover API cannot reveal a closed manual popover.
  const popover = typeof node.showPopover === 'function' ? 'manual' : undefined;
  useLayoutEffect(() => {
    const tip = ref.current;
    tip.showPopover?.();
    const position = () => {
      const anchor = node.getBoundingClientRect();
      const { width, height } = tip.getBoundingClientRect();
      const left = anchor.left + (anchor.width - width) / 2;
      const top = anchor.bottom + height + 16 <= window.innerHeight ? anchor.bottom + 8 : anchor.top - height - 8;
      tip.style.left = Math.max(8, Math.min(left, window.innerWidth - width - 8)) + 'px';
      tip.style.top = Math.max(8, top) + 'px';
    };
    position();
    const close = () => setPreview(null);
    const scroll = (e) => {
      if (node.matches(':focus-visible')) position();
      else outside(e);
    };
    const outside = (e) => {
      if (!tip.contains(e.target) && !node.contains(e.target)) close();
    };
    const escape = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', close);
      tip.hidePopover?.();
    };
  }, [node, setPreview]);

  return (
    <div className="net-preview" ref={ref} popover={popover} role={touch ? 'group' : 'tooltip'}>
      <strong>{row.title}</strong>
      {feature && <small>
        {[row.id, row.markText, row.mark !== 'absent' && graphStatus(row)].filter(Boolean).join(' · ')}
      </small>}
      {touch && (
        <button
          onClick={() => {
            setPreview(null);
            choose(row.id);
          }}
        >
          {feature ? 'Open feature' : 'Open group'}
        </button>
      )}
    </div>
  );
}
