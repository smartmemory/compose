/** SourceCite.jsx — COMP-EFFORTS-UNFOLD-1 (N8): a sentence that shows its source on hover, focus or click. No cites = plain text. */
import { useState } from 'react';
import { readCite } from './useSourceReads.js';

export default function SourceCite({ text, cites = [], className = '', as: Tag = 'span' }) {
  const [open, setOpen] = useState(false);
  const [reads, setReads] = useState(null);
  const show = () => {
    setOpen(true);
    if (!reads) Promise.all(cites.map(async (c) => ({ c, r: await readCite(c) }))).then(setReads);
  };
  if (!cites.length) return <Tag className={className}>{text}</Tag>;
  return (
    <Tag className={'relative ' + className} onMouseEnter={show} onMouseLeave={() => setOpen(false)}>
      <span
        role="button" tabIndex={0} className="cursor-help underline decoration-dotted decoration-muted-foreground/40 underline-offset-2"
        aria-label={'Source of: ' + text} data-testid="source-cite"
        onFocus={show} onBlur={() => setOpen(false)}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open ? setOpen(false) : show(); } }}
      >{text}</span>
      {open && (
        <span role="tooltip" data-testid="source-cite-pop" className="absolute left-0 top-full z-20 mt-1 block w-max max-w-[32rem] rounded border border-border bg-background p-2 text-[11px] leading-snug text-muted-foreground shadow-lg">
          {reads == null ? 'Reading the source…' : reads.map(({ c, r }) => (
            <span key={c} className="block">
              {r.ok ? <><span className="text-foreground">{r.data.text}</span>{r.data.path ? <span> ({r.data.path}{r.data.line ? ':' + r.data.line : ''})</span> : null}</>
                : <>Source {c} could not be read: {r.why}</>}
            </span>
          ))}
        </span>
      )}
    </Tag>
  );
}
