// A control that changes the size of what is below it must stay under the pointer. Browsers keep the text below in place
// instead (scroll anchoring) and push the control away. Anchoring is off for the change only: later refreshes still use it.
const frame = (next) => (window.requestAnimationFrame ?? ((fn) => setTimeout(fn, 16)))(next);

export function holdPlace(from = document.activeElement) {
  const boxes = [];
  for (let el = from; el; el = el.parentElement) if (el.scrollTop > 0) boxes.push(el);
  for (const el of boxes) el.style.overflowAnchor = 'none';
  frame(() => frame(() => { for (const el of boxes) el.style.overflowAnchor = ''; }));
}
