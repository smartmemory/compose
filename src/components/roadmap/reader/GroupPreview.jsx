import React, { useLayoutEffect, useRef } from 'react';

export function clippedTitle(node) {
  const title = node.querySelector('strong');
  return title.scrollHeight > title.clientHeight + 1 || title.scrollWidth > title.clientWidth + 1;
}

// The map clips its contents. Open the preview in the top layer, including in full screen.
export function GroupPreview({ preview, setPreview, choose }) {
  const { node, row, touch } = preview;
  const ref = useRef(null);
  useLayoutEffect(() => {
    const tip = ref.current;
    tip.showPopover?.();
    const anchor = node.getBoundingClientRect();
    const { width, height } = tip.getBoundingClientRect();
    const left = anchor.left + (anchor.width - width) / 2;
    const top = anchor.bottom + height + 16 <= window.innerHeight ? anchor.bottom + 8 : anchor.top - height - 8;
    tip.style.left = Math.max(8, Math.min(left, window.innerWidth - width - 8)) + 'px';
    tip.style.top = Math.max(8, top) + 'px';

    const close = () => setPreview(null);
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
    document.addEventListener('scroll', outside, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', close);
      tip.hidePopover?.();
    };
  }, [node, setPreview]);

  return (
    <div className="net-preview" ref={ref} popover="manual" role={touch ? 'group' : 'tooltip'}>
      <strong>{row.title}</strong>
      {touch && (
        <button
          onClick={() => {
            setPreview(null);
            choose(row.id);
          }}
        >
          Open group
        </button>
      )}
    </div>
  );
}
