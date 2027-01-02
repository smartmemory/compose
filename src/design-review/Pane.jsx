// One revision of a mockup: its preview, scenes, notes and design choices. A comparison shows two of these.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePanelDismiss } from '../components/cockpit/useDismissable.js';
import { button, signed } from '../components/shared/RecordDiscussions.jsx';
import { act, Item, More } from './Bar.jsx';
import { useHeight } from './height.js';
import { ChoiceForm, ChoiceList, NoteForm, NoteList, UnsentWords } from './Notes.jsx';
import { cutWords, returnTo } from './returnTo.js';
import { PickHelp, SceneBar, SceneForm } from './Scenes.jsx';
import { useOpenForm } from './unsent.js';
import { usePreview } from './usePreview.js';

const STOPPED = { link: 'The mockup tried to open a link. A preview cannot leave its frame.', form: 'The mockup tried to send a form. A preview sends nothing.' };
const SAVED = { note: 'Your note is saved.', choice: 'Your design choice is saved.' };
/** A mockup can be much higher than the window, so what is said or typed about it stays in view under the bar. */
const STAYS = ' sticky top-[calc(var(--bar)+0.5rem)] bg-background ';
const sentence = (names) => new Intl.ListFormat('en').format(names);

/** What the mockup shows right now: read from its control, or from the page itself when it declares its state. */
function useShown({ question, pageOffer, view }, scenes) {
  const [shown, setShown] = useState({ scene: null, state: null, cut: [], known: false });
  const controls = scenes[0]?.control ?? null;
  const latest = useRef(0);
  const look = useCallback(async () => {
    const turn = ++latest.current;
    const offer = pageOffer && await question(pageOffer.frame, 'state');
    const seen = controls ? await question(controls.frame, 'look', { path: controls.path }) : null;
    const scene = controls ? seen?.ok && scenes.find((row) => row.control.value === seen.value) : scenes.find((row) => row.id === offer?.scene);
    // The mockup shows a scene, and it is none of those in the list: the 41st one, or one nobody named.
    const unlisted = !scene && (controls || offer?.scene);
    const cut = [...new Set([...(unlisted ? ['scene'] : []), ...(offer?.cut ?? [])])];
    const next = { scene: scene || null, state: offer?.state ?? null, cut, known: true };
    if (turn === latest.current) setShown(next); // a late answer never replaces a newer one
    return next;
  }, [question, pageOffer, controls, scenes]);
  useEffect(() => { latest.current += 1; setShown({ scene: null, state: null, cut: [], known: false }); if (view) look(); }, [view, look]);
  return [shown, look];
}

/** Waits for a page that declares itself a moment after it has loaded. */
function useOffer(pageOffer) {
  const latest = useRef(pageOffer);
  latest.current = pageOffer;
  return useCallback(async () => {
    for (let tries = 0; !latest.current && tries < 30; tries += 1) await new Promise((done) => setTimeout(done, 100));
    return latest.current;
  }, []);
}

/** Runs once for each visit: every visit opens the page afresh, so `view` is a new one. */
function useReturn(row, { view, question, pageOffer }, look) {
  const [result, setResult] = useState(null);
  const offer = useOffer(pageOffer);
  const again = useRef(look);
  again.current = look;
  useEffect(() => {
    let current = true;
    setResult(null);
    if (!view || !row) return undefined;
    returnTo(row, { question, offer }).then((answer) => { if (current) { setResult(answer); again.current(); } });
    return () => { current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a fresh reading of the same note is not a new visit
  }, [row?.id, view, question, offer]);
  return result;
}

function Returned({ row, result, error }) {
  if (!row) return null;
  return <div role="status" className="flex flex-wrap gap-x-4 gap-y-1 rounded border border-border px-2 py-1" data-returned>
    <p><strong>{row.reason ? 'The state this design was chosen in' : 'The state this note was made in'}</strong></p>
    {!result && !error && <p>Going back to it…</p>}
    {result?.back.length > 0 && <p>Back as it was: {sentence(result.back)}.</p>}
    {result?.lost.length > 0 && <p data-lost>Could not be brought back: {sentence(result.lost)}.</p>}
    {row.cut.length > 0 && <div data-cut>{cutWords(row).map((words) => <p key={words}>{words}</p>)}</div>}
    {row.notKept.length > 0 && <p data-not-kept>Never known, because the mockup did not tell it: {sentence(row.notKept.map((name) => (name === 'selected' ? 'selected item' : name)))}.</p>}
  </div>;
}

/** What was saved stands below a tall mockup, so it is said here, with the way to it. */
function Saved({ what }) {
  const show = () => document.querySelector(`[data-row="${CSS.escape(what.id)}"]`)?.scrollIntoView({ block: 'center' });
  return <p role="status" className="flex flex-wrap items-center gap-2" data-saved>{SAVED[what.kind]} It stands below the mockup, with its link.
    <button type="button" className={button} onClick={show}>Show it</button></p>;
}

/** While picking the keyboard is in the mockup, and the bridge keeps it there until something is picked or Escape is pressed. */
function usePicking({ question, view, focus }) {
  const [picking, setPicking] = useState(null);
  const frames = useRef(new Set());
  const turn = useCallback((what) => {
    setPicking(what);
    if (what) focus();
    for (const frame of frames.current) question(frame, 'pick', { on: !!what }, 1000);
  }, [question, focus]);
  useEffect(() => { frames.current = new Set(); setPicking(null); }, [view]);
  const arrived = useCallback((frame) => { frames.current.add(frame); if (picking) question(frame, 'pick', { on: true }, 1000); }, [question, picking]);
  return { picking, turn, arrived };
}

export default function Pane({ workspace, mockup, revision, number, notes, choices, row, at, visit, read, forms: open, bar, menu, beside, frames, onOpen }) {
  const handler = useRef(null);
  const [form, setForm] = useState(null);
  const [stopped, setStopped] = useState(null);
  const [saved, setSaved] = useState(null);
  const tall = useRef(null);
  const page = usePreview({ workspace, mockup: mockup.id, revision: revision.hash, visit, onMessage: (message) => handler.current(message),
    onHeight: useCallback((said) => tall.current.hear(said), []) });
  tall.current = useHeight(revision.hash, page.view, frames);
  // A place is only brought into view once the frame has its height: the page scrolls to it, not the frame.
  const { question: put } = page;
  const question = useCallback(async (frame, type, ...more) => { if (type === 'find') await tall.current.settled(); return put(frame, type, ...more); }, [put]);
  const preview = { ...page, question };
  const scenes = revision.scenes.length ? revision.scenes : preview.pageOffer?.scenes ?? revision.scenes;
  const scenesLeft = revision.scenes.length ? revision.scenesLeft : preview.pageOffer?.scenesLeft ?? 0;
  const [shown, look] = useShown(preview, scenes);
  const result = useReturn(row, preview, look);
  const { picking, turn, arrived } = usePicking(preview);
  const pin = useRef(null);
  useEffect(() => { setSaved(null); setStopped(null); }, [visit]); // both are about what was done before it
  // A click beside the open form closes it and leaves the focus where the person clicked.
  const held = useRef(false);
  const forms = usePanelDismiss(Boolean(form), () => setForm(null), { subject: form, hold: () => held.current });
  const { told, changed } = useOpenForm(open, form, forms, held);
  useEffect(() => { if (form) forms.current?.querySelector('textarea, select, input')?.focus(); }, [form]);

  handler.current = async (message) => {
    if (message.type === 'ready') arrived(message.frame);
    if (message.type === 'ready' || message.type === 'changed') look();
    if (message.type === 'stopped') setStopped(STOPPED[message.what]);
    if (message.type === 'cancelled' && picking) { turn(null); pin.current?.focus(); }
    if (message.type !== 'picked' || !picking) return; // a page that says it was clicked while nobody is picking is not heard
    if (picking === 'scenes') {
      if (!message.control) return setStopped('That is not a list. Click the list in the mockup that switches its scenes.');
      turn(null);
      return setForm({ kind: 'scenes', control: message.control });
    }
    turn(null);
    const now = await look();
    setForm({ kind: 'note', place: { scene: now.scene, state: now.state, cut: now.cut, element: message.element } });
  };

  async function show(scene) {
    if (scene.control) await preview.question(scene.control.frame, 'operate', { path: scene.control.path, value: scene.control.value });
    else await preview.question(preview.pageOffer.frame, 'restore', { scene: scene.id, state: {} });
    look();
  }
  /** Opens nothing while a form of this library holds unsent text. */
  const start = (what) => { if (!open.free()) return false; setForm(null); setStopped(null); setSaved(null); turn(what); return true; };
  const target = { mockup: mockup.id, revision: revision.hash, place: form?.place };
  const close = (answer) => { setSaved(answer?.id && SAVED[form.kind] ? { kind: form.kind, id: answer.id } : null); setForm(null); pin.current?.focus(); };

  /** The design as it is now, with no place in it. */
  const choose = async () => { if (!start(null)) return; const now = await look(); setForm({ kind: 'choice', place: { scene: now.scene, state: now.state, cut: now.cut, element: null } }); };

  const controls = <>
    <SceneBar beside={beside && number} scenes={scenes} left={scenesLeft} scene={shown.scene} known={shown.known} busy={!preview.view || (!!row && !result)} onShow={show} />
    {shown.scene?.kind === 'example' && <span role="note" title="Example scenario. What you see is made up." className="shrink-0 rounded border border-amber-600 px-1.5 py-1" data-example>{beside ? 'Example' : 'Example, made up'}</span>}
    {revision.outside > 0 && <More label={beside ? '!' : 'Parts can be missing'} name="Parts can be missing" mark><p className="p-1">It names {revision.outside} {revision.outside === 1 ? 'address' : 'addresses'} on the network. The preview blocks pictures, styles, scripts and data from the network, so parts can be missing.</p></More>}
    <button ref={pin} type="button" aria-label={beside ? `Pin a note on revision ${number}` : undefined} className={act + ' ml-auto'} disabled={!preview.view} onClick={() => start('note')}>Pin a note</button>
    {!beside && <button type="button" className={act} disabled={!preview.view} onClick={choose}>Choose this design</button>}
  </>;
  const rare = <div role="group" aria-label={`About revision ${number}`} className="space-y-1 border-t border-border pt-1">
    {beside && <Item disabled={!preview.view} onClick={choose}>Choose this design (revision {number})</Item>}
    {!preview.pageOffer?.scenes.length && <Item disabled={!preview.view} onClick={() => start('scenes')}>{scenes.length ? 'Name the scenes again' : 'Name its scenes'}{beside && ` (revision ${number})`}</Item>}
    <p className="px-2 py-1 text-muted-foreground" data-file>Revision {number}: {revision.file} · {signed(revision)}</p></div>;

  return <section aria-label={`Revision ${number}`} className="min-w-0 flex-1 space-y-2">
    {bar && createPortal(controls, bar)}
    {menu && createPortal(rare, menu)}
    <h3 className={'font-medium ' + (beside ? 'lg:sr-only' : 'sr-only')}>Revision {number}</h3>
    <Returned row={row} result={result} error={preview.error} />
    <div className={'z-20 space-y-2 empty:hidden' + STAYS}>
      {picking && <PickHelp what={picking} onStop={() => turn(null)} />}
      {saved && <Saved what={saved} />}
      {stopped && <p role="alert">{stopped}</p>}
    </div>
    {preview.error && <p role="alert">{preview.error}</p>}
    {/* One mockup keeps its place and has the form at its side. Of two, each has it above. */}
    <div className={'flex flex-col gap-2' + (beside ? '' : ' lg:flex-row-reverse lg:items-start')}>
    <div ref={forms} className={'z-10 max-h-[calc(100vh-10rem)] overflow-auto empty:hidden' + STAYS + (beside ? '' : ' lg:w-80 lg:shrink-0')} onInput={changed}>
    {form && told && <UnsentWords />}
    {form?.kind === 'note' && <NoteForm target={target} read={read} onClose={close} />}
    {form?.kind === 'choice' && <ChoiceForm target={target} notes={notes} held={held} read={read} onClose={close} />}
    {form?.kind === 'scenes' && <SceneForm mockup={mockup.id} revision={revision.hash} control={form.control} held={held} read={read} onClose={close} />}
    </div>
    {preview.document && <iframe key={preview.view} ref={preview.iframe} title={`${mockup.title}, revision ${number}`} sandbox="allow-scripts" referrerPolicy="no-referrer"
      srcDoc={preview.document} style={tall.current.style} className="w-full min-w-0 rounded border border-border bg-white" />}
    </div>
    {choices.length > 0 && <ChoiceList {...{ choices, notes, mockup, at, onOpen }} />}
    <h4 className="font-medium">Notes on revision {number}</h4>
    <NoteList {...{ notes, mockup, at, onOpen }} />
  </section>;
}
