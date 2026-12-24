/**
 * design-session.test.js — DesignSessionManager unit tests.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { DesignSessionManager } = await import(`${ROOT}/server/design-session.js`);

function freshDir() {
  return mkdtempSync(join(tmpdir(), 'design-session-test-'));
}

// ---------------------------------------------------------------------------
// Constructor
// ---------------------------------------------------------------------------

describe('constructor', () => {
  test('creates fresh state when no file exists', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    assert.equal(mgr.getSession('product'), null);
    mgr.destroy();
  });

  test('loads from existing file', () => {
    const dir = freshDir();
    const existing = {
      product: {
        id: 'abc', scope: 'product', featureCode: null,
        messages: [], decisions: [], status: 'active',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      features: {},
    };
    writeFileSync(join(dir, 'design-sessions.json'), JSON.stringify(existing), 'utf-8');
    const mgr = new DesignSessionManager(dir);
    const session = mgr.getSession('product');
    assert.equal(session.id, 'abc');
    assert.equal(session.status, 'active');
    mgr.destroy();
  });
});

// ---------------------------------------------------------------------------
// startSession
// ---------------------------------------------------------------------------

describe('startSession', () => {
  test('creates product session', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    const session = mgr.startSession('product');
    assert.ok(session.id);
    assert.equal(session.scope, 'product');
    assert.equal(session.featureCode, null);
    assert.equal(session.status, 'active');
    assert.ok(Array.isArray(session.messages));
    assert.ok(Array.isArray(session.decisions));
    assert.ok(session.createdAt);
    mgr.destroy();
  });

  test('creates feature session with featureCode', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    const session = mgr.startSession('feature', 'FEAT-1');
    assert.ok(session.id);
    assert.equal(session.scope, 'feature');
    assert.equal(session.featureCode, 'FEAT-1');
    assert.equal(session.status, 'active');
    mgr.destroy();
  });

  test('throws when session already active for that scope', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('product');
    assert.throws(() => mgr.startSession('product'), /already.*active/i);
    mgr.destroy();
  });

  test('throws when feature session already active for same featureCode', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('feature', 'FEAT-1');
    assert.throws(() => mgr.startSession('feature', 'FEAT-1'), /already.*active/i);
    mgr.destroy();
  });

  test('allows different feature sessions concurrently', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('feature', 'FEAT-1');
    const s2 = mgr.startSession('feature', 'FEAT-2');
    assert.equal(s2.featureCode, 'FEAT-2');
    mgr.destroy();
  });
});

// ---------------------------------------------------------------------------
// getSession
// ---------------------------------------------------------------------------

describe('getSession', () => {
  test('returns null when no session', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    assert.equal(mgr.getSession('product'), null);
    assert.equal(mgr.getSession('feature', 'FEAT-X'), null);
    mgr.destroy();
  });

  test('returns session when it exists', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('product');
    const session = mgr.getSession('product');
    assert.ok(session);
    assert.equal(session.scope, 'product');
    mgr.destroy();
  });

  test('returns feature session by featureCode', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('feature', 'FEAT-1');
    const session = mgr.getSession('feature', 'FEAT-1');
    assert.ok(session);
    assert.equal(session.featureCode, 'FEAT-1');
    mgr.destroy();
  });
});

// ---------------------------------------------------------------------------
// appendMessage
// ---------------------------------------------------------------------------

describe('appendMessage', () => {
  test('adds to messages array', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('product');
    const msg = { role: 'user', type: 'text', content: 'Hello' };
    const updated = mgr.appendMessage('product', null, msg);
    assert.equal(updated.messages.length, 1);
    assert.equal(updated.messages[0].role, 'user');
    assert.equal(updated.messages[0].content, 'Hello');
    assert.ok(updated.messages[0].timestamp);
    mgr.destroy();
  });
});

// ---------------------------------------------------------------------------
// recordDecision
// ---------------------------------------------------------------------------

describe('recordDecision', () => {
  test('adds to decisions array', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('product');
    const updated = mgr.recordDecision('product', null, 'Which DB?', { label: 'Postgres' }, 'Best fit');
    assert.equal(updated.decisions.length, 1);
    assert.equal(updated.decisions[0].question, 'Which DB?');
    assert.deepEqual(updated.decisions[0].selectedOption, { label: 'Postgres' });
    assert.equal(updated.decisions[0].comment, 'Best fit');
    assert.equal(updated.decisions[0].superseded, false);
    assert.ok(updated.decisions[0].timestamp);
    mgr.destroy();
  });

  test('records decision with no comment', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('feature', 'F-1');
    const updated = mgr.recordDecision('feature', 'F-1', 'Color?', { label: 'Blue' });
    assert.equal(updated.decisions[0].comment, null);
    mgr.destroy();
  });
});

// ---------------------------------------------------------------------------
// reviseDecision
// ---------------------------------------------------------------------------

describe('reviseDecision', () => {
  test('marks decision as superseded', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('product');
    mgr.recordDecision('product', null, 'Which DB?', { label: 'Postgres' });
    const updated = mgr.reviseDecision('product', null, 0);
    assert.equal(updated.decisions[0].superseded, true);
    mgr.destroy();
  });
});

// ---------------------------------------------------------------------------
// completeSession
// ---------------------------------------------------------------------------

describe('completeSession', () => {
  test('sets status to complete', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('product');
    const updated = mgr.completeSession('product');
    assert.equal(updated.status, 'complete');
    assert.equal(updated.documentFile, null, 'no document was written');
    mgr.destroy();
  });

  test('keeps where the document was written', () => {
    const mgr = new DesignSessionManager(freshDir());
    mgr.startSession('product');
    assert.equal(mgr.completeSession('product', null, '# Plan', 'docs/design.md').documentFile, 'docs/design.md');
    mgr.destroy();
  });

  test('allows starting new session after completing previous', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('product');
    mgr.completeSession('product');
    const s2 = mgr.startSession('product');
    assert.equal(s2.status, 'active');
    mgr.destroy();
  });
});

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

describe('persistence', () => {
  test('startSession persists to disk', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('product');
    mgr._saveNow();
    const raw = JSON.parse(readFileSync(join(dir, 'design-sessions.json'), 'utf-8'));
    assert.ok(raw.product);
    assert.equal(raw.product.scope, 'product');
    mgr.destroy();
  });

  test('round-trip: new manager reads persisted state', () => {
    const dir = freshDir();
    const mgr1 = new DesignSessionManager(dir);
    mgr1.startSession('product');
    mgr1.appendMessage('product', null, { role: 'user', type: 'text', content: 'Hi' });
    mgr1._saveNow();
    mgr1.destroy();

    const mgr2 = new DesignSessionManager(dir);
    const session = mgr2.getSession('product');
    assert.equal(session.messages.length, 1);
    assert.equal(session.messages[0].content, 'Hi');
    mgr2.destroy();
  });

  test('completeSession persists immediately', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('feature', 'F-1');
    mgr.completeSession('feature', 'F-1');
    // Should be on disk without calling _saveNow
    const raw = JSON.parse(readFileSync(join(dir, 'design-sessions.json'), 'utf-8'));
    assert.equal(raw.features['F-1'].status, 'complete');
    mgr.destroy();
  });

  test('destroy flushes pending saves', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('product');
    mgr.appendMessage('product', null, { role: 'user', type: 'text', content: 'pending' });
    // Don't call _saveNow — destroy should flush
    mgr.destroy();
    const raw = JSON.parse(readFileSync(join(dir, 'design-sessions.json'), 'utf-8'));
    assert.equal(raw.product.messages[0].content, 'pending');
  });
});

// ---------------------------------------------------------------------------
// COMP-V2-ACCEPTANCE-FIXES-1 (N1): nothing a person designed is lost at a restart
// ---------------------------------------------------------------------------

describe('restart keeps every design', () => {
  const file = (dir) => join(dir, 'design-sessions.json');
  const human = (content) => ({ role: 'human', type: 'text', content });

  test('feature designs keep id, messages, decisions and order', () => {
    const dir = freshDir();
    const first = new DesignSessionManager(dir);
    for (const code of ['RD-4', 'RD-5']) {
      first.startSession('feature', code);
      first.appendMessage('feature', code, human(`one ${code}`));
      first.appendMessage('feature', code, human(`two ${code}`));
      first.recordDecision('feature', code, 'Which way?', { id: 'A', title: 'Left' }, 'shorter');
      first.recordDecision('feature', code, 'How far?', { id: 'B', title: 'Ten' }, 'enough');
    }
    const before = structuredClone(first.getSession('feature', 'RD-4'));
    first.destroy();

    const second = new DesignSessionManager(dir);
    assert.deepEqual(second.getSession('feature', 'RD-4'), before);
    assert.equal(second.getSession('feature', 'RD-5').messages[1].content, 'two RD-5');
    second.destroy();
  });

  test('a later message to the product design leaves the feature designs in the file', () => {
    const dir = freshDir();
    const first = new DesignSessionManager(dir);
    first.startSession('product');
    first.startSession('feature', 'RD-4');
    first.appendMessage('feature', 'RD-4', human('keep me'));
    first.destroy();

    const second = new DesignSessionManager(dir);
    second.appendMessage('product', null, human('hello'));
    second.destroy();
    const saved = JSON.parse(readFileSync(file(dir), 'utf-8'));
    assert.equal(saved.features['RD-4'].messages[0].content, 'keep me');
    assert.equal(saved.product.messages[0].content, 'hello');
  });

  test('a message is on the disk when the call returns, so no kind of stop can lose it', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('product');
    mgr.appendMessage('product', null, human('typed just now'));
    const saved = JSON.parse(readFileSync(file(dir), 'utf-8'));
    assert.equal(saved.product.messages.at(-1)?.content, 'typed just now');
    mgr.destroy();
  });

  test('an older file without a features part is still read', () => {
    const dir = freshDir();
    writeFileSync(file(dir), JSON.stringify({ product: null }));
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('feature', 'RD-4');
    assert.equal(mgr.getSession('feature', 'RD-4').status, 'active');
    mgr.destroy();
  });
});

describe('a file that cannot be read is kept', () => {
  const file = (dir) => join(dir, 'design-sessions.json');
  const damaged = {
    'cut off in the middle': '{"product": {"id": "abc", "messages": [{"role": "hum',
    'not a design file': '[1, 2]',
    'features is a list': '{"product": null, "features": ["x"]}',
    'a design without its messages': '{"product": {"id": "abc", "status": "active"}, "features": {}}',
  };
  for (const [name, text] of Object.entries(damaged)) {
    test(`${name}: said in plain words, never written over`, () => {
      const dir = freshDir();
      writeFileSync(file(dir), text);
      const mgr = new DesignSessionManager(dir);
      for (const call of [() => mgr.getSession('product'), () => mgr.startSession('product'), () => mgr.startSession('feature', 'RD-4')]) {
        assert.throws(call, (err) => {
          assert.equal(err.code, 'DESIGNS_UNREADABLE');
          assert.match(err.message, /saved designs/);
          assert.ok(!err.message.includes(dir), 'no path on screen');
          return true;
        });
      }
      mgr.destroy();
      assert.equal(readFileSync(file(dir), 'utf-8'), text);
    });
  }

  test('a file without read rights is kept and said', { skip: process.getuid?.() === 0 }, () => {
    const dir = freshDir();
    writeFileSync(file(dir), '{"product": null, "features": {}}');
    chmodSync(file(dir), 0o000);
    const mgr = new DesignSessionManager(dir);
    assert.throws(() => mgr.startSession('product'), { code: 'DESIGNS_UNREADABLE' });
    mgr.destroy();
    chmodSync(file(dir), 0o600);
    assert.equal(readFileSync(file(dir), 'utf-8'), '{"product": null, "features": {}}');
  });

  test('once the file is repaired the designs are back without a restart', () => {
    const dir = freshDir();
    writeFileSync(file(dir), '{"product": ');
    const mgr = new DesignSessionManager(dir);
    assert.throws(() => mgr.getSession('product'), { code: 'DESIGNS_UNREADABLE' });
    writeFileSync(file(dir), JSON.stringify({ product: { id: 'abc', messages: [], decisions: [], status: 'active' }, features: {} }));
    assert.equal(mgr.getSession('product').id, 'abc');
    mgr.destroy();
  });

  test('a save that fails is said, and the message is not kept as if it were saved', () => {
    const dir = freshDir();
    const mgr = new DesignSessionManager(dir);
    mgr.startSession('product');
    rmSync(dir, { recursive: true });
    writeFileSync(dir, 'a file where the folder was');
    assert.throws(() => mgr.appendMessage('product', null, { role: 'human', type: 'text', content: 'x' }), { code: 'DESIGNS_NOT_SAVED' });
    assert.equal(mgr.getSession('product').messages.length, 0);
    rmSync(dir);
  });
});
