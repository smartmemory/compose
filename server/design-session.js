/**
 * design-session.js — Manages design conversation sessions for product and feature scopes.
 */
import { randomUUID } from 'node:crypto';
import { staleCompletion, staleDesign } from './design-marks.js';
import { namedDocument } from '../lib/design-version.js';
import { readDesigns, updateDesigns } from './design-session-file.js';
import { replacedByAnswer } from './design-successor.js';

/** A change made for another design than the saved one: nothing is written, `text` says why. */
function refuse(text) {
  if (text) throw Object.assign(new Error(text), { code: 'DESIGN_CHANGED' });
}

const addMessage = (session, message) => session.messages.push({ ...message, timestamp: message.timestamp || new Date().toISOString() });

export class DesignSessionManager {
  constructor(dataDir) {
    this._dataDir = dataDir;
    this._saved = null;
    try {
      this._saved = readDesigns(dataDir);
    } catch {
      // Said in the terminal by readDesigns. Every call below reads again and tells the person, until the file is repaired.
    }
  }

  /**
   * The designs as they are saved now: another process may have changed them. A file that was good and cannot be read any more
   * leaves the ones read before on the page (readDesigns says it in the terminal); a save is then refused.
   */
  get _sessions() {
    try {
      this._saved = readDesigns(this._dataDir);
    } catch (error) {
      if (!this._saved) throw error;
    }
    return this._saved;
  }

  _validateFeatureCode(code) {
    if (!code || typeof code !== 'string') throw new Error('featureCode is required');
    if (/^(__proto__|constructor|prototype|toString|valueOf|hasOwnProperty)$/.test(code)) {
      throw new Error(`Invalid featureCode: "${code}"`);
    }
    // Also validate format — should be alphanumeric with hyphens
    if (!/^[A-Za-z0-9][\w-]*$/.test(code)) {
      throw new Error(`"${code}" is not a short code. Write the code alone, without a project name or spaces, for example ${/[A-Za-z0-9][\w-]*$/.exec(code)?.[0] ?? 'ABC-1'}.`);
    }
  }

  getSession(scope, featureCode = null, { requireCurrent = false } = {}) {
    // A cached design can stay visible after a read error, but cannot open a new review.
    return this._in(requireCurrent ? readDesigns(this._dataDir) : this._sessions, scope, featureCode);
  }

  /** The design in this place of `designs`, or null. */
  _in(designs, scope, featureCode) {
    if (scope === 'product') return designs.product || null;
    this._validateFeatureCode(featureCode);
    return designs.features[featureCode] || null;
  }

  /** @param {object|null} startedFrom — what the design starts from (design-marks.js startMarks), kept as it was then */
  startSession(scope, featureCode = null, startedFrom = null) {
    const session = {
      id: randomUUID(),
      scope,
      featureCode: featureCode || null,
      messages: [],
      decisions: [],
      status: 'active',
      createdAt: new Date().toISOString(),
      ...(startedFrom && { startedFrom }),
    };
    this._saved = updateDesigns(this._dataDir, (designs) => {
      const existing = this._in(designs, scope, featureCode);
      if (existing && existing.status === 'active') {
        throw Object.assign(new Error(`A design of ${featureCode || 'the product'} is already active. Open it and go on there, or complete it before you start another one.`), { code: 'DESIGN_ACTIVE' });
      }
      // The completed design makes room, with its messages, decisions and document. It is not deleted.
      return this._with(existing ? { ...designs, earlier: [...designs.earlier, existing] } : designs, session);
    });
    return session;
  }

  /** The completed designs that a newer one took the place of, newest first. */
  getEarlierDesigns() {
    return [...this._sessions.earlier].reverse();
  }

  /** @param {object} [seen] — the design the writer has in front of them ({ designId, designVersion }); another one refuses the change */
  appendMessage(scope, featureCode, message, seen) {
    return this._change(scope, featureCode, (session) => addMessage(session, message), seen);
  }

  /** @param {number|null} answered — place of the message whose question is answered; ties a changed decision to this one
   *  @param {{ message?: object, seen?: object }} [also] — the message that makes the decision, saved with it; `seen` as above */
  recordDecision(scope, featureCode, question, card, comment = null, answered = null, { message, seen } = {}) {
    return this._change(scope, featureCode, (session) => {
      const successor = session.decisions.length;
      for (const decision of replacedByAnswer(session, question, answered)) decision.replacedBy = successor;
      session.decisions.push({
        question,
        selectedOption: card,
        comment,
        timestamp: new Date().toISOString(),
        superseded: false,
      });
      if (message) addMessage(session, message);
    }, seen);
  }

  /** @param {{ message?: object, seen?: object }} [also] — the message that asks the question again, saved with the change */
  reviseDecision(scope, featureCode, decisionIndex, { message, seen } = {}) {
    return this._change(scope, featureCode, (session) => {
      if (decisionIndex >= session.decisions.length) {
        throw new Error(`decisionIndex ${decisionIndex} out of range (${session.decisions.length} decisions)`);
      }
      const decision = session.decisions[decisionIndex];
      // The question is asked again by the message that comes next. A decision that was changed before keeps what is stored.
      if (!decision.superseded) decision.askedAgainAt = session.messages.length;
      decision.superseded = true;
      if (message) addMessage(session, message);
    }, seen);
  }

  /** @param {string} document — the text of the design, kept with it because the next one is written to the same file
   *  @param {string|null} documentFile — where it was written, null when no file was made
   *  @param {{ asked?: object, about?: object, write?: (text: string) => void }} [how] — the design the completion was asked for, as it was then: when it is not
   *  that one any more, or has gone on, the completion is refused. `about` is the version it had then. `write` puts the document in its file once that is certain. */
  completeSession(scope, featureCode = null, document = '', documentFile = null, { asked, about, write } = {}) {
    return this._change(scope, featureCode, (session) => {
      if (asked) refuse(staleCompletion(session, asked));
      session.status = 'complete';
      session.completedAt = new Date().toISOString();
      if (about) session.completedFrom = about;
      const text = write ? namedDocument(document, session) : document;
      write?.(text);
      if (text) session.document = text;
      session.documentFile = documentFile;
    });
  }

  /** Change one design as it is saved now. Memory never shows an entry that was not saved. */
  _change(scope, featureCode, change, seen) {
    let session;
    this._saved = updateDesigns(this._dataDir, (designs) => {
      session = structuredClone(this._in(designs, scope, featureCode));
      if (!session) throw new Error(`No session found for ${scope}${featureCode ? `:${featureCode}` : ''}`);
      refuse(staleDesign(session, seen));
      change(session);
      return this._with(designs, session);
    });
    return session;
  }

  /** `designs` with `session` in its place. */
  _with(designs, session) {
    return session.scope === 'product'
      ? { ...designs, product: session }
      : { ...designs, features: Object.assign(Object.create(null), designs.features, { [session.featureCode]: session }) };
  }

  /** Write the designs again. Every change is already on the disk when its call returns. */
  _saveNow() {
    this._saved = updateDesigns(this._dataDir, (designs) => designs);
  }

  destroy() {
    // Nothing waits: a stop of any kind, also a kill, finds every change saved.
  }
}
