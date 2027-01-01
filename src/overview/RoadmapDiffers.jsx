/** One line on a Monitor about live work: the roadmap file and the records disagree. Review has the whole list. */
import React from 'react';
import { ArrowRight } from 'lucide-react';
import { statusWord } from '../lib/statusWord.js';

export default function RoadmapDiffers({ differs, onNavigate }) {
  if (!differs) return null;
  const review = onNavigate && <button className="ghost" onClick={() => onNavigate('validate')}>Open Review <ArrowRight /></button>;
  if (differs.unavailable) return <p className="caution" role="alert" data-testid="roadmap-differs">Whether the roadmap file and the records agree could not be checked. {review}</p>;
  const { count, rows } = differs;
  const more = count - new Set(rows.map((row) => row.code)).size;
  return (
    <p className="caution" role="alert" data-testid="roadmap-differs">
      The roadmap file and the {count === 1 ? 'record of one item' : `records of ${count} items`} do not agree.{' '}
      {rows.map(({ code, row, record }) => `${code}: ${statusWord(row)} in the file, ${statusWord(record)} in the record.`).join(' ')}{' '}
      {rows.length > 0 && more > 0 && `${more} more. `}{review}
    </p>
  );
}
