import React from 'react';
import StatusPill from './StatusPill.jsx';
import { markdownToPlain } from '../../lib/markdownPlain.js';
import { codeBeside, itemPriority, itemTitle } from '../../../lib/item-record.js';

function trim(str, n = 140) {
  if (typeof str !== 'string') return '';
  const s = str.trim();
  if (s.length <= n) return s;
  return s.slice(0, n - 1).trimEnd() + '…';
}

export default function ItemCard({ item, onSelect }) {
  if (!item) return null;
  const title = itemTitle(item) || 'Untitled';
  const status = item.status || 'unknown';
  const group = item.group || '';
  const code = codeBeside(item);
  const priority = itemPriority(item);
  const desc = trim(markdownToPlain(item.description));

  return (
    <button
      type="button"
      className="m-item-card"
      data-testid={`mobile-item-card-${item.id}`}
      onClick={() => onSelect?.(item)}
    >
      <div className="m-item-card-row">
        <div className="m-item-card-title">{title}</div>
        <StatusPill status={status} />
      </div>
      {group || code || priority || item.notHere ? (
        <div className="m-item-card-meta">
          {item.notHere && <span data-testid="mobile-item-not-here">Not in this checkout</span>}
          {code && <span data-testid="mobile-item-code">{code}</span>}
          {priority && <span data-testid="mobile-item-priority">Priority {priority}</span>}
          {group && <span className="m-item-card-group" data-testid="mobile-item-group">{group}</span>}
        </div>
      ) : null}
      {desc ? <div className="m-item-card-desc">{desc}</div> : null}
    </button>
  );
}
