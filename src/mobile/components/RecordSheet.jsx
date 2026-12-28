import React from 'react';
import StatusPill from './StatusPill.jsx';
import { codeBeside, itemPriority, itemTitle } from '../../../lib/item-record.js';

/** One record of the shared roadmap. The phone shows it and says where it is changed: an edit here would not reach the record. */
export default function RecordSheet({ item, onClose }) {
  const facts = [['Code', codeBeside(item)], ['Priority', itemPriority(item)], ['Group', item.group]].filter(([, value]) => value);
  return (
    <div className="m-sheet-overlay" role="dialog" aria-modal="true" aria-label={itemTitle(item)} data-testid="mobile-record-sheet">
      <div className="m-sheet">
        <header className="m-sheet-header">
          <button type="button" className="m-sheet-close" onClick={onClose} aria-label="Close">×</button>
          <div className="m-sheet-title-row">
            <div className="m-sheet-title">{itemTitle(item)}</div>
            <StatusPill status={item.status} />
          </div>
        </header>
        <div className="m-sheet-body">
          {facts.map(([label, value]) => (
            <section className="m-sheet-section" key={label}>
              <div className="m-sheet-label">{label}</div>
              <p className="m-sheet-desc">{value}</p>
            </section>
          ))}
          <p className="m-sheet-desc" role="note">This item is kept in the shared roadmap of the project. To change it, open Roadmap in Compose on the computer.</p>
        </div>
      </div>
    </div>
  );
}
