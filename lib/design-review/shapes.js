/**
 * shapes.js: what a person sends to the design review (COMP-DESIGN-STUDIO-LITE).
 * Contract: docs/features/COMP-DESIGN-STUDIO-LITE/review-contract.json.
 */
import { z } from 'zod';
import { parseWith, shape } from '../research-record.js';
import { CUT_PARTS, STATE_PARTS } from './messages.js';

const { text, maybe, mark } = shape;
const id = text(200);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const frame = z.string().regex(/^(\d{1,2}(\.\d{1,2}){0,4})?$/);
const path = text(1000);
const none = (kind) => kind.nullish().transform((value) => value ?? null);

const element = none(z.object({ frame, path, label: text(120), tag: text(40) }).strict());
const part = none(z.string().max(300));
const state = none(z.object({ project: part, release: part, filters: none(z.record(z.string().max(60), z.string().max(300))
  .refine((filters) => Object.keys(filters).length <= 20)), selected: part, inspector: part }).strict());
const scene = z.object({ id: text(80), label: text(120), kind: z.enum(['reading', 'example']), time: maybe(80),
  control: none(z.object({ frame, path, value: z.string().max(300) }).strict()) }).strict()
  .refine((row) => row.kind !== 'reading' || row.time, { path: ['time'] });
const place = { mark, mockup: id, revision: hash, scene: none(scene), element, state, cut: z.array(z.enum(CUT_PARTS)).max(CUT_PARTS.length).default([]), by: maybe(60) };

const change = z.discriminatedUnion('action', [
  z.object({ action: z.literal('import'), mark, feature: text(80), mockup: none(id), after: none(hash), title: maybe(120), file: text(200),
    html: z.string().min(1), by: maybe(60) }).strict(),
  z.object({ action: z.literal('scenes'), mark, mockup: id, revision: hash, scenes: z.array(scene).max(40), left: z.number().int().min(0).max(100_000).default(0), by: maybe(60) }).strict(),
  z.object({ action: z.literal('note'), ...place, text: text(4000) }).strict(),
  z.object({ action: z.literal('choose'), ...place, reason: text(2000), openNotes: z.array(id).max(200).default([]), unresolved: maybe(2000) }).strict(),
]);
const NAMES = { text: 'the note', reason: 'the reason', unresolved: 'what is still open', title: 'the name of the mockup', by: 'your name',
  scenes: 'the name of each scene, and a time for each dated reading', file: 'the file name', html: 'the page' };

export const parseReview = (body) => parseWith(change, NAMES, body);

/** The parts of the shown state that the page did not give. Those it gave and that were not kept whole are in `cut`. They cannot be restored, and every view of a note says so. */
export const notKept = (given, cut = []) => STATE_PARTS.filter((name) => (given?.[name] === null || given?.[name] === undefined) && !cut.includes(name));
