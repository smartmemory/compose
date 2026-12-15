/**
 * mapLayout.js — COMP-TAB-MAP-1: where the Map tab puts its cards and which lines it may draw. Pure functions, no DOM.
 *
 *   1. cards     efforts plus the open asks that hold one (an ask with a payload edge), ranked by state, then newest
 *   2. fold      past `maxCards` the quietest fold into one "Also moving" card that names each
 *   3. grid      fixed-size cells, so no two cards can overlap whatever the count (M2)
 *   4. edges     ONLY payload `edges` (a wave `after`, an ask that holds an effort, a unit record waitsOn): an endpoint
 *                resolves to a card by id or `<card id>#<piece>`; an edge whose ends are not both on the map is not drawn
 *                and is reported, never guessed (M1, "never draw an edge no source holds")
 *   5. focus     the chosen card at the centre, its pieces gathered on the slots around it, again in fixed cells
 */

// ---- 1. Sizes and ranks ---------------------------------------------------------------------------------------------
export const MAP_MAX_CARDS = 8; // default by comp-ux-tabs-plan-opus, not owner-set (`map.max_cards`)
export const CARD_W = 272;
export const CARD_H = 156;
export const GAP_X = 128; // wide enough for a line's label between two neighbours
export const GAP_Y = 72;
export const PIECE_W = 208;
export const PIECE_H = 92;
export const PIECE_GAP = 20;
export const ALSO_ID = 'map:also';
export const DEFAULT_WIDTH = 1200;

const RANK = { you: 0, held: 1, moving: 2, next: 3, wait: 4, done: 5 };
const rankOf = (c) => RANK[c.state] ?? 4;
const ms = (t) => { const v = Date.parse(t ?? ''); return Number.isFinite(v) ? v : 0; };

// ---- 2. Cards -------------------------------------------------------------------------------------------------------
/** Efforts, plus an ask card for each waiting ask a payload edge ties to an effort (an unattached ask is already an effort). */
export function mapCards(data) {
  // An unattached open ask arrives as an effort of kind 'ask' (id `ask:<ask id>`): give it its ask record, so the ask card
  // has the title, line and options it reads (COMP-OVERVIEW-1: before this the card read `undefined.title` and the panel crashed).
  const askById = new Map((data?.waiting ?? []).map((a) => ['ask:' + a.id, a]));
  const efforts = (data?.efforts ?? []).map((e) => ({ id: e.id, kind: e.kind, name: e.name, state: e.state, effort: e, ask: e.kind === 'ask' ? askById.get(e.id) : undefined, updatedAt: e.updatedAt }));
  const ids = new Set(efforts.map((c) => c.id));
  const asks = [];
  for (const a of data?.waiting ?? []) {
    const id = 'ask:' + a.id;
    if (ids.has(id)) continue;
    const holds = (data?.edges ?? []).some((e) => e.from === id && resolveEnd(e.to, [...ids]) != null);
    if (holds) asks.push({ id, kind: 'ask', name: a.title || a.id, state: 'you', ask: a, updatedAt: null });
  }
  return [...asks, ...efforts].sort((x, y) => rankOf(x) - rankOf(y) || ms(y.updatedAt) - ms(x.updatedAt));
}

/** Keep the loudest `maxCards - 1` and fold the rest into one card that names them (no fold at or under the cap). */
export function foldCards(cards, maxCards = MAP_MAX_CARDS) {
  const cap = Math.max(2, maxCards | 0);
  if (cards.length <= cap) return { shown: cards, folded: [] };
  const shown = cards.slice(0, cap - 1);
  const folded = cards.slice(cap - 1);
  return { shown: [...shown, { id: ALSO_ID, kind: 'also', name: 'Also moving', state: 'wait', folded }], folded };
}

// ---- 3. Edges -------------------------------------------------------------------------------------------------------
/** The card an edge end names: the card id itself, or a piece of it (`<card id>#<piece>`). Null when no card. */
export function resolveEnd(end, cardIds) {
  if (typeof end !== 'string') return null;
  let best = null;
  for (const id of cardIds) if ((end === id || end.startsWith(id + '#')) && (!best || id.length > best.length)) best = id;
  return best;
}

/**
 * Payload edges sorted into: `between` cards on the map (merged per ordered pair, every label and cite kept),
 * `inside` one card (piece to piece, drawn when that card is the subject), and `lost` (an end on no card, not drawn).
 */
export function sortEdges(edges, shown, folded = []) {
  const shownIds = shown.filter((c) => c.id !== ALSO_ID).map((c) => c.id);
  const foldedIds = folded.map((c) => c.id);
  const all = [...shownIds, ...foldedIds];
  const toCard = (end) => { const id = resolveEnd(end, all); return id == null ? null : foldedIds.includes(id) ? ALSO_ID : id; };
  const pairs = new Map();
  const inside = [];
  const lost = [];
  for (const e of edges ?? []) {
    if (!e || !e.cite || !e.label) { lost.push({ edge: e, why: 'no label or no source' }); continue; }
    const a = toCard(e.from); const b = toCard(e.to);
    const ra = resolveEnd(e.from, all); const rb = resolveEnd(e.to, all);
    if (a == null || b == null) { lost.push({ edge: e, why: 'an end names no effort on the map' }); continue; }
    if (ra === rb) { inside.push({ ...e, card: ra }); continue; }
    if (a === b) continue; // both ends folded into "Also moving": the card names them; no line to itself
    const k = a + '\u0000' + b;
    const p = pairs.get(k) ?? { from: a, to: b, labels: [], cites: [] };
    if (!p.labels.includes(e.label)) p.labels.push(e.label);
    if (!p.cites.includes(e.cite)) p.cites.push(e.cite);
    pairs.set(k, p);
  }
  const between = [...pairs.values()].map((p) => ({ ...p, label: p.labels.join('; ') }));
  return { between, inside, lost };
}

/** Put cards joined by a line next to each other (ranked order otherwise), so most lines are short and cross nothing. */
export function neighbourOrder(shown, between) {
  const partners = new Map(shown.map((c) => [c.id, []]));
  for (const e of between) { partners.get(e.from)?.push(e.to); partners.get(e.to)?.push(e.from); }
  const placed = new Set();
  const out = [];
  const byId = new Map(shown.map((c) => [c.id, c]));
  for (const c of shown) {
    if (placed.has(c.id)) continue;
    placed.add(c.id); out.push(c);
    for (const p of partners.get(c.id) ?? []) if (!placed.has(p) && byId.has(p)) { placed.add(p); out.push(byId.get(p)); }
  }
  return out;
}

// ---- 4. Grid --------------------------------------------------------------------------------------------------------
export const columnsFor = (width) => Math.max(1, Math.min(4, Math.floor(((width || DEFAULT_WIDTH) + GAP_X) / (CARD_W + GAP_X))));

/** `{positions: Map(id -> {x,y,w,h}), width, height}`: one card per fixed cell, centred in the width. */
export function gridLayout(cards, width = DEFAULT_WIDTH) {
  const cols = columnsFor(width);
  const used = Math.min(cols, Math.max(1, cards.length));
  const span = used * CARD_W + (used - 1) * GAP_X;
  const left = Math.max(0, Math.floor(((width || DEFAULT_WIDTH) - span) / 2));
  const positions = new Map();
  cards.forEach((c, i) => {
    const col = i % cols; const row = Math.floor(i / cols);
    positions.set(c.id, { x: left + col * (CARD_W + GAP_X), y: row * (CARD_H + GAP_Y), w: CARD_W, h: CARD_H });
  });
  const rows = Math.ceil(cards.length / cols);
  return { positions, width: width || DEFAULT_WIDTH, height: rows ? rows * CARD_H + (rows - 1) * GAP_Y : 0 };
}

/** A path from the side of one box to the facing side of the other, plus where its label sits. */
const LABEL_LIFT = 10;
const SKIP_SPAN = Math.max(GAP_X, PIECE_GAP) + 1; // wider than any gap between two neighbouring boxes
export function edgeGeometry(a, b, others = []) {
  const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 }; const bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const sameRow = Math.abs(ac.y - bc.y) < Math.min(a.h, b.h) / 2;
  let p; let q;
  if (sameRow) {
    const ltr = ac.x < bc.x;
    p = { x: ltr ? a.x + a.w : a.x, y: ac.y }; q = { x: ltr ? b.x : b.x + b.w, y: bc.y };
    if (Math.abs(q.x - p.x) > SKIP_SPAN) {
      // the boxes are not neighbours, so a straight line would cross the box between them: arc over the row's top
      const lo = Math.min(a.x + a.w, b.x + b.w); const hi = Math.max(a.x, b.x);
      const between = others.filter((o) => o !== a && o !== b && o.x < hi && o.x + o.w > lo && o.y < ac.y && o.y + o.h > ac.y);
      const top = Math.min(a.y, b.y, ...between.map((o) => o.y));
      p = { x: ac.x, y: a.y }; q = { x: bc.x, y: b.y };
      return { d: `M${p.x},${p.y} C${p.x},${top - 2 * LABEL_LIFT} ${q.x},${top - 2 * LABEL_LIFT} ${q.x},${q.y}`,
        mid: { x: (p.x + q.x) / 2, y: top - LABEL_LIFT }, label: { x: (p.x + q.x) / 2, y: top - LABEL_LIFT } };
    }
    const dx = (q.x - p.x) / 2;
    return { d: `M${p.x},${p.y} C${p.x + dx},${p.y} ${q.x - dx},${q.y} ${q.x},${q.y}`, mid: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } };
  }
  const down = ac.y < bc.y;
  p = { x: ac.x, y: down ? a.y + a.h : a.y }; q = { x: bc.x, y: down ? b.y : b.y + b.h };
  const dy = (q.y - p.y) / 2;
  // the label sits in the gap just before the arrow head: a midpoint can land on a card the line passes over
  const label = { x: q.x, y: q.y + (down ? -LABEL_LIFT : LABEL_LIFT) };
  return { d: `M${p.x},${p.y} C${p.x},${p.y + dy} ${q.x},${q.y - dy} ${q.x},${q.y}`, mid: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, label };
}

// ---- 5. Focus -------------------------------------------------------------------------------------------------------
/**
 * The subject card at the centre and its pieces in fixed cells around it: one each side of it first, then rows above
 * and below it, alternating, outward. Returns `{centre, slots: Map(pieceId -> box), width, height}`; no two boxes overlap.
 */
export function focusLayout(pieces, width = DEFAULT_WIDTH) {
  const w = width || DEFAULT_WIDTH;
  const perRow = Math.max(1, Math.floor((w + PIECE_GAP) / (PIECE_W + PIECE_GAP)));
  const sides = w >= CARD_W + 2 * (PIECE_W + 2 * PIECE_GAP) ? 2 : 0;
  const n = pieces.length;
  const rest = Math.max(0, n - sides);
  const rows = Math.ceil(rest / perRow);
  const above = Math.ceil(rows / 2); const below = rows - above;
  const rowH = PIECE_H + PIECE_GAP;
  const centreRowH = Math.max(CARD_H, PIECE_H);
  const top = above * rowH;
  const centre = { x: Math.floor((w - CARD_W) / 2), y: top + Math.floor((centreRowH - CARD_H) / 2), w: CARD_W, h: CARD_H };
  const slots = new Map();
  const midY = top + Math.floor((centreRowH - PIECE_H) / 2);
  const ids = pieces.map((p) => p.id);
  if (sides >= 1 && ids[0] != null) slots.set(ids[0], { x: centre.x - 2 * PIECE_GAP - PIECE_W, y: midY, w: PIECE_W, h: PIECE_H });
  if (sides >= 2 && ids[1] != null) slots.set(ids[1], { x: centre.x + CARD_W + 2 * PIECE_GAP, y: midY, w: PIECE_W, h: PIECE_H });
  const queue = ids.slice(sides);
  // row order outward: above-1, below-1, above-2, below-2 ...
  const rowYs = [];
  for (let i = 0; i < Math.max(above, below); i++) {
    if (i < above) rowYs.push(top - (i + 1) * rowH);
    if (i < below) rowYs.push(top + centreRowH + PIECE_GAP + i * rowH);
  }
  let qi = 0;
  for (const y of rowYs) {
    const inRow = queue.slice(qi, qi + perRow); qi += inRow.length;
    const span = inRow.length * PIECE_W + (inRow.length - 1) * PIECE_GAP;
    const left = Math.max(0, Math.floor((w - span) / 2));
    inRow.forEach((id, j) => slots.set(id, { x: left + j * (PIECE_W + PIECE_GAP), y, w: PIECE_W, h: PIECE_H }));
  }
  const height = top + centreRowH + (below ? PIECE_GAP + below * rowH - PIECE_GAP : 0);
  return { centre, slots, width: w, height };
}

/** True when two boxes overlap (the M2 check, used by the test and nowhere hidden). */
export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
