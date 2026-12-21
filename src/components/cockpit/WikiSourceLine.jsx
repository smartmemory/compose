import { useEffect, useState } from 'react';
import { readDecisionsLedgerLine } from './decisionsPaneLogic.js';

export default function WikiSourceLine({ indexedNote, client, workspace, docId, line, ledgerPath }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    let live = true;
    async function loadLine() {
      try {
        if (ledgerPath) {
          const text = await readDecisionsLedgerLine({ path: ledgerPath, line });
          if (live) setResult({ text });
          return;
        }
        const note = indexedNote ?? (await client.note({ workspace, id: docId })).note;
        const lines = typeof note?.text === 'string' ? note.text.split(/\r?\n/) : [];
        if (line > lines.length || (note?.text_truncated && line === lines.length)) {
          throw new Error('The indexed document does not contain the complete source line.');
        }
        if (live) setResult({ text: lines[line - 1] });
      } catch (error) {
        if (live) setResult({ error: error.message || 'The source line could not be read.' });
      }
    }
    loadLine();
    return () => { live = false; };
  }, [indexedNote, client, workspace, docId, line, ledgerPath]);

  return (
    <div className="shrink-0 border-b border-border px-3 py-2 text-xs">
      <div className="font-medium">Source line {line}</div>
      {!result && <p role="status">Loading source line…</p>}
      {result?.error && <p role="alert" className="text-destructive">{result.error}</p>}
      {result && !result.error && <pre className="whitespace-pre-wrap break-words">{result.text}</pre>}
    </div>
  );
}
