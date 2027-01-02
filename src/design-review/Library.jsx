// The mockups of the project and of one feature, and bringing in a page.
import React, { useId, useState } from 'react';
import { button, field, Form } from '../components/shared/RecordDiscussions.jsx';
import { ROUTE } from './Notes.jsx';

const FIELDS = { title: { label: 'Name of the mockup', required: true, max: 120 }, by: { label: 'Your name (optional)', max: 60 } };
const count = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`;

export function FeatureChoice({ overview, codes, usual, onOpen }) {
  const at = useId();
  const [code, setCode] = useState(usual ?? '');
  return <div className="space-y-4">
    {overview.features.length === 0 ? <p>No feature of this project has a mockup yet.</p>
      : <ul className="space-y-2">{overview.features.map((row) => <li key={row.feature}>
        <button type="button" className={button} onClick={() => onOpen(row.feature)}>{row.feature}</button> <span className="text-muted-foreground">{count(row.mockups, 'mockup')}, {count(row.notes, 'note')}</span></li>)}</ul>}
    <form className="max-w-md space-y-2" onSubmit={(event) => { event.preventDefault(); onOpen(code.trim()); }}>
      <label className="block" htmlFor={at}>Feature
        <input id={at} list={at + 'l'} required autoComplete="off" className={field} value={code} onChange={(event) => setCode(event.target.value)} /></label>
      <datalist id={at + 'l'}>{codes.map((one) => <option key={one} value={one} />)}</datalist>
      <button type="submit" className={button}>Open its mockups</button></form>
  </div>;
}

/** With `mockup`, as it was when the form opened, the page becomes its next revision. Without one it starts a new mockup. `last` is its last revision now. */
export function ImportForm({ feature, mockup, last, read, onClose }) {
  const at = useId();
  const [page, setPage] = useState(null);
  const [fault, setFault] = useState(null);
  const after = mockup?.revisions.at(-1).hash ?? null;
  async function choose(event) {
    const file = event.target.files[0];
    setPage(null);
    setFault(null);
    if (!file) return;
    if (file.size > 1_000_000) return setFault(`This file has ${file.size.toLocaleString('en')} bytes. A mockup can have up to 1,000,000.`);
    try { setPage({ file: file.name, html: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer()) }); } catch { setFault('This file cannot be read as text.'); }
  }
  return <Form label={mockup ? 'New revision' : 'New mockup'} submit={mockup ? 'Save as next revision' : 'Save mockup'} names={mockup ? ['by'] : ['title', 'by']} fields={FIELDS} read={read} route={ROUTE} onClose={onClose}
    before={(busy) => <>{mockup && <p>It becomes revision {mockup.revisions.length + 1} of “{mockup.title}”.</p>}
      {mockup && !busy && last !== after && <p role="alert">Another revision came in since you opened this, so yours cannot follow the one you saw. Cancel, look at the new one, and add yours again.</p>}
      <label className="block" htmlFor={at}>One HTML file that needs no other file
      <input id={at} type="file" accept=".html,.htm,text/html" required disabled={busy} className={field} onChange={choose} /></label>
      {fault && <p role="alert">{fault}</p>}
      <p className="text-muted-foreground">The page stays on this computer, in this project's own data. It is not part of its source.</p></>}
    make={(typed) => ({ action: 'import', feature, mockup: mockup?.id ?? null, after, file: page?.file ?? '', html: page?.html ?? '', ...typed })} />;
}
