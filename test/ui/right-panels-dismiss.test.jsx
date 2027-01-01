// COMP-RIGHT-PANELS-DISMISS-1: one click outside a right-hand panel closes it, and never costs the person their work.
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ContextPanel from '../../src/components/cockpit/ContextPanel.jsx';
import DetailsDrawer from '../../src/components/cockpit/process/DetailsDrawer.jsx';
import { LookPanel } from '../../src/components/cockpit/ops/looks/LookDetail.jsx';
import UnitRecordPanel from '../../src/components/shared/UnitRecordPanel.jsx';
import { BlockPanelView } from '../../src/components/roadmap/BlockPanel.jsx';
import FeaturePanel from '../../src/components/roadmap/FeaturePanel.jsx';
import { useModal } from '../../src/overview/RoomFrame.jsx';

const settle = () => new Promise((done) => setTimeout(done, 20));
/** A real mouse click: press and release, `from` and `to` being where each happens. */
async function click(from, to = from, { at = [5, 5], end = at } = {}) {
  fireEvent.mouseDown(from, { clientX: at[0], clientY: at[1] });
  fireEvent.mouseUp(to, { clientX: end[0], clientY: end[1] });
  // A browser sends the click of a drag to the nearest element that holds both ends.
  let target = from;
  while (!target.contains(to)) target = target.parentElement;
  fireEvent.click(target, { clientX: end[0], clientY: end[1], detail: 1 });
  await settle();
}

const ITEM = { key: 'a', id: 'DEMO-1', name: 'Demo', date: '2027-01-02', lane: 'web', state: 'building', stamps: [], linkState: 'unlinked' };
const PANELS = {
  'process details': (close) => <DetailsDrawer open focus="pace" name="demo" onClose={close} />,
  'unit record': (close) => <UnitRecordPanel id="DEMO-1" onClose={close} />,
  'map block': (close) => <BlockPanelView id="B1" onClose={close} />,
  'map feature': (close) => <FeaturePanel id="F1" onClose={close} />,
  'day unit': (close) => <LookPanel item={ITEM} unavailable onClose={close} />,
  'side panel': (close) => <ContextPanel isOpen onToggle={() => {}} onDismiss={close}><p>Record</p></ContextPanel>,
};

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' }))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('a click outside closes the panel', () => {
  for (const [name, panel] of Object.entries(PANELS)) {
    it(name, async () => {
      const close = vi.fn();
      const { container } = render(<><main><p>Page</p></main><div data-testid="host">{panel(close)}</div></>);
      const inside = screen.getByTestId('host').firstElementChild;
      const page = screen.getByText('Page');
      await click(inside);
      await click(inside, page, { at: [900, 300], end: [400, 300] }); // text marked inside, released outside
      await click(page, page, { at: [100, 100], end: [200, 100] }); // text marked on the page
      expect(close).not.toHaveBeenCalled();
      await click(page);
      expect(close).toHaveBeenCalledTimes(1);
      expect(container).toBeTruthy();
    });
  }
});

/** A list beside the side panel, as the rooms have it. */
function Room({ children }) {
  const [picked, pick] = useState('one');
  return (
    <>
      {['one', 'two'].map((id) => <button key={id} type="button" onClick={() => pick(id)}>row {id}</button>)}
      <p>Page</p>
      {picked && <ContextPanel isOpen subject={picked} onDismiss={() => pick(null)}><h2>Record {picked}</h2>{children}</ContextPanel>}
    </>
  );
}

it('another row opens its record with one click', async () => {
  render(<Room />);
  await click(screen.getByText('row two'));
  expect(screen.getByText('Record two')).toBeTruthy();
  await click(screen.getByText('Page'));
  expect(screen.queryByText('Record two')).toBeNull();
});

it('a typed text keeps the panel, a search text and a sent text do not', async () => {
  render(<Room><textarea aria-label="Reply" /><input aria-label="Find a step" /></Room>);
  const reply = screen.getByLabelText('Reply');
  fireEvent.input(screen.getByLabelText('Find a step'), { target: { value: 'build' } });
  fireEvent.input(reply, { target: { value: 'half a sentence' } });
  await click(screen.getByText('Page'));
  expect(reply.isConnected && reply.value).toBe('half a sentence');
  fireEvent.input(reply, { target: { value: '' } });
  await click(screen.getByText('Page'));
  expect(reply.isConnected).toBe(false);
});

it('a field that saved its text and stays on screen does not keep the panel', async () => {
  const group = (saved) => <Room><input aria-label="Group" data-saved={saved} defaultValue="" /></Room>;
  const { rerender } = render(group(''));
  fireEvent.input(screen.getByLabelText('Group'), { target: { value: 'Exports' } });
  await click(screen.getByText('Page'));
  expect(screen.getByText('Record one')).toBeTruthy();
  rerender(group('Exports'));
  await click(screen.getByText('Page'));
  expect(screen.queryByText('Record one')).toBeNull();
});

it('a dialog on top of the panel takes the click', async () => {
  const { rerender } = render(<Room><div role="dialog" aria-label="Confirm">Sure?</div></Room>);
  await click(screen.getByText('Page'));
  expect(screen.getByText('Record one')).toBeTruthy();
  rerender(<Room />);
  await click(screen.getByText('Page'));
  expect(screen.queryByText('Record one')).toBeNull();
});

it('panels side by side close together, a panel lying over another closes first', async () => {
  const under = vi.fn(), over = vi.fn();
  render(<><p>Page</p><UnitRecordPanel id="UNDER" onClose={under} /><UnitRecordPanel id="OVER" onClose={over} /></>);
  const [below, above] = screen.getAllByTestId('unit-record-panel');
  const at = (el, left, right) => { el.getBoundingClientRect = () => ({ left, right, top: 0, bottom: 800 }); };
  at(below, 600, 1000);
  at(above, 700, 1100);
  await click(screen.getByText('Page'));
  expect([under, over].map((f) => f.mock.calls.length)).toEqual([0, 1]);
  at(above, 1000, 1400);
  await click(screen.getByText('Page'));
  expect([under, over].map((f) => f.mock.calls.length)).toEqual([1, 2]);
});

it('a modal drawer closes on its backdrop, not when text is marked inside it', async () => {
  const close = vi.fn();
  function Drawer() { return <dialog {...useModal(close)} aria-label="Drawer"><p>Words</p></dialog>; }
  render(<Drawer />);
  const drawer = screen.getByLabelText('Drawer');
  drawer.getBoundingClientRect = () => ({ left: 600, right: 1000, top: 0, bottom: 800 });
  await click(screen.getByText('Words'), drawer, { at: [700, 100], end: [300, 100] });
  await click(drawer, drawer, { at: [605, 100] }); // its own padding
  expect(close).not.toHaveBeenCalled();
  await click(drawer, drawer, { at: [300, 100] });
  expect(close).toHaveBeenCalledTimes(1);
});

it('the inbox stays while a reply is typed, also one that is folded away', async () => {
  vi.resetModules();
  const typed = { value: true };
  vi.doMock('../../src/components/cockpit/notify/resolveDrafts.js', async (real) => ({ ...(await real()), hasDrafts: () => typed.value }));
  const { default: InboxDrawer } = await import('../../src/components/cockpit/notify/InboxDrawer.jsx');
  render(<><p>Page</p><InboxDrawer /></>);
  fireEvent(window, new CustomEvent('compose:open-inbox', { cancelable: true }));
  await screen.findByTestId('inbox-drawer');
  await click(screen.getByText('Page'));
  expect(screen.getByTestId('inbox-drawer')).toBeTruthy();
  typed.value = false;
  await click(screen.getByText('Page'));
  await waitFor(() => expect(screen.queryByTestId('inbox-drawer')).toBeNull());
});
