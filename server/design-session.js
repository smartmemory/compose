/**
 * design-session.js — Manages design conversation sessions for product and feature scopes.
 */
import { randomUUID } from 'node:crypto';
import { readDesigns, writeDesigns } from './design-session-file.js';
import { replacedByAnswer } from './design-successor.js';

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

  /** The designs in memory. Throws while the file on the disk cannot be read. */
  get _sessions() {
    this._saved ??= readDesigns(this._dataDir);
    return this._saved;
  }

  _validateFeatureCode(code) {
    if (!code || typeof code !== 'string') throw new Error('featureCode is required');
    if (/^(__proto__|constructor|prototype|toString|valueOf|hasOwnProperty)$/.test(code)) {
      throw new Error(`Invalid featureCode: "${code}"`);
    }
    // Also validate format — should be alphanumeric with hyphens
    if (!/^[A-Za-z0-9][\w-]*$/.test(code)) {
      throw new Error(`Invalid featureCode format: "${code}"`);
    }
  }

  getSession(scope, featureCode = null) {
    if (scope === 'product') {
      return this._sessions.product || null;
    }
    this._validateFeatureCode(featureCode);
    return this._sessions.features[featureCode] || null;
  }

  /** @param {object|null} startedFrom — what the design starts from (design-marks.js startMarks), kept as it was then */
  startSession(scope, featureCode = null, startedFrom = null) {
    const existing = this.getSession(scope, featureCode);
    if (existing && existing.status === 'active') {
      throw new Error(`Session already active for ${scope}${featureCode ? `:${featureCode}` : ''}`);
    }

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
    // The completed design makes room, with its messages, decisions and document. It is not deleted.
    this._put(scope, featureCode, session, existing);
    return session;
  }

  /** The completed designs that a newer one took the place of, newest first. */
  getEarlierDesigns() {
    return [...this._sessions.earlier].reverse();
  }

  appendMessage(scope, featureCode, message) {
    return this._change(scope, featureCode, (session) => {
      session.messages.push({
        ...message,
        timestamp: message.timestamp || new Date().toISOString(),
      });
    });
  }

  /** @param {number|null} answered — place of the message whose question is answered; ties a changed decision to this one */
  recordDecision(scope, featureCode, question, card, comment = null, answered = null) {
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
    });
  }

  reviseDecision(scope, featureCode, decisionIndex) {
    return this._change(scope, featureCode, (session) => {
      if (decisionIndex >= session.decisions.length) {
        throw new Error(`decisionIndex ${decisionIndex} out of range (${session.decisions.length} decisions)`);
      }
      const decision = session.decisions[decisionIndex];
      // The question is asked again by the message that comes next. A decision that was changed before keeps what is stored.
      if (!decision.superseded) decision.askedAgainAt = session.messages.length;
      decision.superseded = true;
    });
  }

  /** @param {string} document — the text of the design, kept with it because the next one is written to the same file
   *  @param {string|null} documentFile — where it was written, null when no file was made */
  completeSession(scope, featureCode = null, document = '', documentFile = null) {
    return this._change(scope, featureCode, (session) => {
      session.status = 'complete';
      session.completedAt = new Date().toISOString();
      if (document) session.document = document;
      session.documentFile = documentFile;
    });
  }

  _getSessionOrThrow(scope, featureCode) {
    const session = this.getSession(scope, featureCode);
    if (!session) {
      throw new Error(`No session found for ${scope}${featureCode ? `:${featureCode}` : ''}`);
    }
    return session;
  }

  /** Change a copy and put it in place once it is on the disk, so memory never shows an entry that was not saved. */
  _change(scope, featureCode, change) {
    const session = structuredClone(this._getSessionOrThrow(scope, featureCode));
    change(session);
    this._put(scope, featureCode, session);
    return session;
  }

  _put(scope, featureCode, session, replaced = null) {
    const next = { ...this._sessions };
    if (replaced) next.earlier = [...next.earlier, replaced];
    if (scope === 'product') next.product = session;
    else next.features = Object.assign(Object.create(null), next.features, { [featureCode]: session });
    writeDesigns(this._dataDir, next);
    this._saved = next;
  }

  /** Write the designs again. Every change is already on the disk when its call returns. */
  _saveNow() {
    writeDesigns(this._dataDir, this._sessions);
  }

  destroy() {
    // Nothing waits: a stop of any kind, also a kill, finds every change saved.
  }
}
