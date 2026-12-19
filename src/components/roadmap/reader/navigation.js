// Restore the active item even when the detail pane stacks below a narrow list.
export function returnToRow() {
  const parent = document.querySelector('.rr');
  const row =
    parent.querySelector('.rr-left [aria-pressed=true], .rr-event[aria-pressed=true]') ||
    parent.querySelector('.rr-tabs [aria-current]');
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: 'center' });
}

export function inspect(go, id, extra = {}) {
  go({ item: id, ...extra });
  requestAnimationFrame(() => {
    const panel = document.querySelector('.rr-inspect');
    if (panel) {
      panel.scrollTop = 0;
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'nearest' });
    }
  });
}
