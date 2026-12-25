/**
 * test/fluid-cutover.test.js — the guarantees the ideabox cutover stands on
 * (COMP-PLAN-IDEA-UNIFY S3b-1).
 *
 * Real backends throughout: real temp directories, real files, real child
 * processes for the concurrency case. Every suite here covers a defect that was
 * live in shipped code and that the existing tests did not catch, because each
 * one sat on a path no idea on disk had ever exercised.
 *
 * The concurrency suite spawns processes rather than using Promise.all on
 * purpose. The allocator's critical section has an `await` in it, but the write
 * either side of that await is synchronous, so in-process concurrency does NOT
 * reproduce the collision — it takes two OS processes. A same-process test here
 * would pass against completely unlocked code and prove nothing.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { withDirLock, acquireDirLock, DirLockTimeout } from '../lib/dir-lock.js';
import { ensureIdeaboxMigrated } from '../lib/fluid/ideabox-migrate.js';
import { manifestPath, openManifest, readManifest } from '../lib/fluid/ideabox-manifest.js';
import { adoptFile, discardEdits, reconcileRecords } from '../lib/fluid/ideabox-recover.js';
import { preamblePath } from '../lib/fluid/ideabox-preamble.js';
import { toMarkdownDate, toRecordTimestamp } from '../lib/fluid/ideabox-dates.js';
import { LocalFluidProvider } from '../lib/fluid/local-provider.js';
import { renderIdeabox, renderIdeaboxFrom, writeIdeaboxProjection } from '../lib/fluid/render-ideabox.js';
import { importIdeabox } from '../lib/fluid/import-ideabox.js';
import { fluidProviderFor } from '../lib/fluid/factory.js';
import { runIdeaboxCommand } from '../lib/ideabox-cli.js';
import { parseIdeabox, readIdeabox, serializeIdeabox } from '../lib/ideabox.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const REAL_IDEABOX = join(REPO, 'docs/product/ideabox.md');

let tmp;
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'fluid-cutover-')); });
afterEach(() => { rmSync(tmp, { recursive: true, force: true }); });

const provider = (root) => new LocalFluidProvider().init(tmp, { recordsRoot: root ?? join(tmp, 'records') });

// ---------------------------------------------------------------------------

describe('handle allocation is serialized across processes', () => {
  it('gives every concurrent creator a distinct handle', async () => {
    const root = join(tmp, 'records');
    const script = join(tmp, 'one-create.mjs');
    writeFileSync(script, `
      import { LocalFluidProvider } from ${JSON.stringify(join(REPO, 'lib/fluid/local-provider.js'))};
      const p = await new LocalFluidProvider().init(${JSON.stringify(tmp)}, { recordsRoot: ${JSON.stringify(root)} });
      const r = await p.createRecord({ kind: 'idea', title: 'concurrent' });
      console.log(r.handle);
    `);

    // MUST be launched together and awaited together. `execFileSync` inside a
    // map looks like a fan-out and is not one: each child runs to completion
    // before the next starts, so the processes never overlap and the assertion
    // below holds even with no lock at all. That version of this test passed
    // against completely unlocked code, which is worse than having no test —
    // it certifies a guarantee it never exercised.
    const N = 3;
    const kids = await Promise.all(Array.from({ length: N }, () =>
      new Promise((resolve, reject) =>
        execFile(process.execPath, [script], (err, stdout) =>
          err ? reject(err) : resolve(stdout.trim())))));

    // Three, not eight. The children are real node processes and this file runs
    // alongside the rest of the suite, so a larger fan-out starves unrelated
    // subprocess-backed tests — an 8-way version of this reliably broke
    // `lifecycle-guard-e2e` under `npm test`. Three still discriminates:
    // removing the lock fails this test and the in-process one below.
    //
    // Unlocked, all N allocate IDEA-1 and last-writer-wins destroys N-1 ideas.
    assert.equal(new Set(kids).size, N, `expected ${N} distinct handles, got ${JSON.stringify(kids)}`);
  });
});

describe('dir-lock', () => {
  it('serializes overlapping holders rather than letting them interleave', async () => {
    const path = join(tmp, 'x.lock');
    const order = [];
    const body = async (tag) => withDirLock(path, async () => {
      order.push(`${tag}:in`);
      await new Promise((r) => setTimeout(r, 20));
      order.push(`${tag}:out`);
    });
    await Promise.all([body('a'), body('b')]);
    // Whoever wins, neither may enter before the other leaves.
    assert.ok(
      order.join(',') === 'a:in,a:out,b:in,b:out' || order.join(',') === 'b:in,b:out,a:in,a:out',
      `holders interleaved: ${order.join(',')}`
    );
  });

  it('releases the lock when the body throws', async () => {
    const path = join(tmp, 'x.lock');
    await assert.rejects(withDirLock(path, async () => { throw new Error('boom'); }), /boom/);
    assert.equal(existsSync(path), false, 'a thrown body must not strand the lock');
  });

  it('does not remove a lock that is no longer ours (the ABA case)', async () => {
    const path = join(tmp, 'x.lock');
    const release = await acquireDirLock(path);
    // Someone else declared us stale and took the lock.
    rmSync(path, { recursive: true });
    mkdirSync(path);
    writeFileSync(join(path, 'owner'), 'someone-elses-token');
    release();
    assert.equal(existsSync(path), true, 'release stole a lock it did not own');
  });

  it('exposes a typed timeout rather than hanging forever', () => {
    assert.equal(new DirLockTimeout('/p', 5).code, 'DIR_LOCK_TIMEOUT');
  });
});

// ---------------------------------------------------------------------------

describe('markdown/record date conversion', () => {
  it('widens a markdown date to a contract date-time', () => {
    assert.equal(toRecordTimestamp('2026-07-19'), '2026-07-19T00:00:00.000Z');
  });

  it('passes an existing timestamp through untouched', () => {
    assert.equal(toRecordTimestamp('2026-07-19T12:00:00.000Z'), '2026-07-19T12:00:00.000Z');
  });

  it('narrows a timestamp back to the markdown grammar', () => {
    assert.equal(toMarkdownDate('2026-08-05T12:34:56.789Z'), '2026-08-05');
  });

  it('round-trips a provider-written discussion entry through the projection', () => {
    // The renderer used to emit the full ISO timestamp, which the parser's
    // discussion grammar cannot match — so the entry degraded to an unparsed
    // extra line and the discussion was silently lost on the next read. That
    // would have surfaced only after cutover, on the first `ideabox discuss`.
    const rec = {
      handle: 'IDEA-1', kind: 'idea', title: 'T', body: 'B', status: 'new',
      tags: [], links: [], discussion: [{ at: '2026-08-05T12:34:56.789Z', text: 'hello', author: 'human' }],
    };
    const back = parseIdeabox(renderIdeabox({ ideas: [rec], clusters: [] })).ideas[0];
    assert.equal(back.discussion.length, 1, 'the discussion entry did not survive the projection');
    assert.deepEqual(back.discussion[0], { date: '2026-08-05', author: 'human', text: 'hello' });
  });

  it('imports an idea carrying a discussion entry', async () => {
    // This threw `/discussion/0/at must match format "date-time"` before the fix.
    const p = await provider();
    const md = '# Ideabox\n\n## Ideas\n\n#### IDEA-1 — T\n**Status:** NEW | **Priority:** —\n'
      + '**Idea:** body\n**Discussion:**\n- [2026-07-19] human: a note\n\n## Killed Ideas\n';
    await importIdeabox(p, { markdown: md });
    const rec = await p.getRecord('IDEA-1');
    assert.equal(rec.discussion[0].at, '2026-07-19T00:00:00.000Z');
    assert.equal(rec.discussion[0].text, 'a note');
  });
});

// ---------------------------------------------------------------------------

describe('the one-time import is restartable', () => {
  it('recreates a handle burned by a create that never finished', async () => {
    const root = join(tmp, 'records');
    const p = await provider(root);
    const markdown = readFileSync(REAL_IDEABOX, 'utf8');
    await importIdeabox(p, { markdown });
    const before = (await p.listRecords()).length;

    // The tombstone is appended before the record is written, so a crash in
    // between leaves the handle issued with no record behind it.
    rmSync(join(root, 'records', 'IDEA-12.json'));
    assert.equal((await p.listRecords()).length, before - 1);

    await importIdeabox(p, { markdown });
    assert.equal((await p.listRecords()).length, before, 'the rerun did not restore the lost record');
    assert.ok(await p.getRecord('IDEA-12'));
  });

  it('still refuses a handle that was genuinely retired', async () => {
    // The reclaim must be narrow. A retired handle was once live, so a citation
    // to it can exist — which is the entire reason handles are never reused.
    const p = await provider();
    const rec = await p.createRecord({ kind: 'idea', title: 'will be retired' });
    await p.deleteRecord(rec.handle);
    await assert.rejects(
      p.createRecord({ kind: 'idea', title: 'thief', handle: rec.handle, reclaimAborted: true }),
      /already been issued/
    );
  });
});

// ---------------------------------------------------------------------------

describe('the projection never silently drops a record', () => {
  const cluster = {
    handle: 'CLUS-1', kind: 'cluster', title: 'Umbrella A', body: 'theme',
    cluster_order: 1, tags: [], links: [], discussion: [],
  };
  const idea = (handle, clusterRef) => ({
    handle, kind: 'idea', title: `T ${handle}`, body: 'b', status: 'new',
    tags: [], links: [], discussion: [], cluster: clusterRef,
  });

  it('renders an idea that names a real cluster handle', () => {
    assert.match(renderIdeabox({ ideas: [idea('IDEA-1', 'CLUS-1')], clusters: [cluster] }), /IDEA-1/);
  });

  it('renders an idea with no cluster', () => {
    assert.match(renderIdeabox({ ideas: [idea('IDEA-2', null)], clusters: [cluster] }), /IDEA-2/);
  });

  it('refuses to render an idea naming a cluster that does not exist', () => {
    // The CLI takes a free-form cluster name, so this is one typo away. Such an
    // idea matches neither the cluster filter nor the unclustered filter: it
    // vanishes from the only surface anyone reads, while its record sits on disk.
    assert.throws(
      () => renderIdeabox({ ideas: [idea('IDEA-3', 'Umbrella A')], clusters: [cluster] }),
      /IDEA-3 → "Umbrella A"/
    );
  });
});

// ---------------------------------------------------------------------------

describe('the first-use migration gate', () => {
  const IDEABOX = (n) => '# Ideabox\n\n## Ideas\n\n'
    + Array.from({ length: n }, (_, i) =>
      `#### IDEA-${i + 1} — legacy idea ${i + 1}\n**Status:** NEW | **Priority:** —\n**Idea:** body ${i + 1}\n`).join('\n')
    + '\n## Killed Ideas\n';

  const writeIdeabox = (text) => {
    const p = join(tmp, 'ideabox.md');
    writeFileSync(p, text);
    return p;
  };

  it('imports an existing markdown ideabox into an empty store', async () => {
    // THE UPGRADE PATH. Without this, an installation that upgrades with a
    // populated ideabox and no records has its ideas replaced by the first idea
    // the user adds.
    const p = await provider();
    const path = writeIdeabox(IDEABOX(5));
    const result = await ensureIdeaboxMigrated(p, path);
    assert.equal(result.migrated, true);
    assert.equal((await p.listRecords({ kind: 'idea' })).length, 5);
    // and the next handle must clear the imported ones
    const next = await p.createRecord({ kind: 'idea', title: 'new' });
    assert.equal(next.handle, 'IDEA-6');
  });

  it('does nothing when the store already matches the markdown', async () => {
    const p = await provider();
    const path = writeIdeabox(IDEABOX(3));
    await ensureIdeaboxMigrated(p, path);
    const again = await ensureIdeaboxMigrated(p, path);
    assert.equal(again.migrated, false);
    assert.equal((await p.listRecords({ kind: 'idea' })).length, 3);
  });

  it('refuses an idea hand-typed into what is now generated output', async () => {
    // Never issued by this store, so it cannot be a crashed create. Importing it
    // would treat the markdown as authoritative when it no longer is.
    const p = await provider();
    const path = writeIdeabox(IDEABOX(3));
    await ensureIdeaboxMigrated(p, path);
    writeIdeabox(IDEABOX(3).replace('## Killed Ideas',
      '#### IDEA-99 — typed in by hand\n**Status:** NEW | **Priority:** —\n**Idea:** x\n\n## Killed Ideas'));
    await assert.rejects(ensureIdeaboxMigrated(p, path), (err) => {
      assert.equal(err.code, 'IDEABOX_MIGRATION_CONFLICT');
      assert.deepEqual(err.missing, ['IDEA-99']);
      return true;
    });
  });

  it('resumes an import that actually crashed partway, tail included', async () => {
    // REPLACES the previous version of this test, which completed the migration
    // and then deleted record FILES. That constructs a resumable PREFIX — every
    // handle it removed had already been issued and carried an event — and so it
    // never exercised the failure it was named for: the ideas the import never
    // reached. Those carry no event anywhere, and the gate read them as
    // hand-added strays and refused, stranding the installation with a recovery
    // that runs the same gate (COMP-IDEABOX-MIGRATE-DIALECT FU-1).
    //
    // A real crash, therefore: the store is made to fail on the second idea, so
    // ideas 3..6 are never attempted at all.
    const p = await provider();
    const path = writeIdeabox(IDEABOX(6));

    const realCreate = p.createRecord.bind(p);
    let ideasSeen = 0;
    // Throws BEFORE delegating, so IDEA-2's handle is never issued either. A
    // failure after delegation would leave an event behind and the event log
    // alone would resume it — which is the case that already worked.
    p.createRecord = async (input) => {
      if (input.kind === 'idea' && ++ideasSeen === 2) throw new Error('disk full');
      return realCreate(input);
    };
    await assert.rejects(() => ensureIdeaboxMigrated(p, path), /disk full/);
    p.createRecord = realCreate;

    assert.equal((await p.listRecords({ kind: 'idea' })).length, 1, 'only IDEA-1 got written');
    assert.ok(existsSync(manifestPath(p, path)), 'the interrupted migration left its manifest');

    const result = await ensureIdeaboxMigrated(p, path);
    assert.equal(result.migrated, true);
    const handles = (await p.listRecords({ kind: 'idea' })).map((r) => r.handle).sort();
    assert.deepEqual(handles, ['IDEA-1', 'IDEA-2', 'IDEA-3', 'IDEA-4', 'IDEA-5', 'IDEA-6'],
      'the unattempted tail is recovered, not refused as strays');
    assert.ok(!existsSync(manifestPath(p, path)), 'and the completed migration closes its manifest');
  });

  it('still refuses a hand-added idea once the migration has completed', async () => {
    // THE PROTECTION, restated against the manifest. This is the whole reason
    // the gate exists, and the resume widening must not buy recovery with it:
    // a completed import removes its manifest, so there is nothing left to
    // vouch for an idea typed into what is now generated output.
    const p = await provider();
    const path = writeIdeabox(IDEABOX(3));
    await ensureIdeaboxMigrated(p, path);
    assert.ok(!existsSync(manifestPath(p, path)), 'a completed migration leaves no open manifest');

    writeIdeabox(IDEABOX(3).replace('## Killed Ideas',
      '#### IDEA-42 — typed in by hand after the migration\n**Status:** NEW | **Priority:** —\n**Idea:** x\n\n## Killed Ideas'));
    await assert.rejects(ensureIdeaboxMigrated(p, path), (err) => {
      assert.equal(err.code, 'IDEABOX_MIGRATION_CONFLICT');
      assert.deepEqual(err.missing, ['IDEA-42']);
      return true;
    });
  });

  it('refuses to resume when the file changed since the migration started', async () => {
    // The manifest may only widen the resumable set for the document it was
    // written against. An edit during (or after) an interrupted migration means
    // the plan and the file disagree, and resuming would import a version
    // nobody checked while projecting away whatever was added.
    const p = await provider();
    const path = writeIdeabox(IDEABOX(4));

    const realCreate = p.createRecord.bind(p);
    let ideasSeen = 0;
    p.createRecord = async (input) => {
      if (input.kind === 'idea' && ++ideasSeen === 2) throw new Error('disk full');
      return realCreate(input);
    };
    await assert.rejects(() => ensureIdeaboxMigrated(p, path), /disk full/);
    p.createRecord = realCreate;

    // Someone with the file open saves a new idea into it mid-migration.
    writeIdeabox(IDEABOX(4).replace('## Killed Ideas',
      '#### IDEA-7 — added while the migration was down\n**Status:** NEW | **Priority:** —\n**Idea:** x\n\n## Killed Ideas'));

    await assert.rejects(ensureIdeaboxMigrated(p, path), (err) => {
      assert.equal(err.code, 'IDEABOX_MANIFEST_STALE');
      assert.match(err.message, /edited while the migration was running/);
      return true;
    });
  });

  it('refuses a handle that was deliberately retired but still listed', async () => {
    // Distinct from a crashed create: this one carries a `deleted` event, so
    // importing would resurrect an idea someone removed on purpose. The file is
    // simply stale output and a render fixes it.
    const p = await provider();
    const path = writeIdeabox(IDEABOX(4));
    await ensureIdeaboxMigrated(p, path);
    await p.deleteRecord('IDEA-3');
    await assert.rejects(ensureIdeaboxMigrated(p, path), (err) => {
      assert.equal(err.code, 'IDEABOX_MIGRATION_CONFLICT');
      assert.deepEqual(err.missing, ['IDEA-3']);
      return true;
    });
  });

  it('is a no-op for a fresh project with no markdown at all', async () => {
    const p = await provider();
    const result = await ensureIdeaboxMigrated(p, join(tmp, 'absent.md'));
    assert.equal(result.migrated, false);
  });
});

describe('the projection re-checks the file inside its own lock', () => {
  // COMP-IDEABOX-MIGRATE-DIALECT FU-3. The gate runs OUTSIDE the write lock —
  // it has to, because it can import and importing takes the same
  // non-reentrant lock — so the file it approves is not necessarily the file
  // that gets replaced. An editor saving a new idea into the window between
  // the two had it destroyed: the projection was built from records made out of
  // the older document.
  //
  // Real lock, real files, real waiting. Holding `provider.lockPath` from the
  // test is exactly the state a concurrent writer produces, and it is the only
  // way to open the window wide enough to write into.

  const IDEABOX = (n) => '# Ideabox\n\n## Ideas\n\n'
    + Array.from({ length: n }, (_, i) =>
      `#### IDEA-${i + 1} — legacy idea ${i + 1}\n**Status:** NEW | **Priority:** —\n**Idea:** body ${i + 1}\n`).join('\n')
    + '\n## Killed Ideas\n';

  const settle = () => new Promise((r) => setTimeout(r, 150));

  it('refuses the write when an idea was hand-added while it waited', async () => {
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    writeFileSync(path, IDEABOX(3));
    await ensureIdeaboxMigrated(p, path);

    const release = await acquireDirLock(p.lockPath);
    const pending = writeIdeaboxProjection(p, path);
    // The gate has to be allowed to FINISH before the file changes. Editing it
    // synchronously here would have the gate itself see the new idea and refuse
    // outside the lock, which passes against unfixed code and proves nothing.
    await settle();

    const edited = IDEABOX(3).replace('## Killed Ideas',
      '#### IDEA-77 — saved by a human while the render waited\n**Status:** NEW | **Priority:** —\n**Idea:** keep me\n\n## Killed Ideas');
    writeFileSync(path, edited);
    release();

    await assert.rejects(pending, (err) => {
      assert.equal(err.code, 'IDEABOX_MIGRATION_CONFLICT');
      assert.deepEqual(err.missing, ['IDEA-77']);
      return true;
    });
    assert.equal(readFileSync(path, 'utf8'), edited,
      "the editor's save must survive byte for byte");
  });

  it('does not refuse an ordinary concurrent render', async () => {
    // THE REASON THIS IS AN ASSESSMENT AND NOT A FINGERPRINT. A hash captured
    // at gate time and compared under the lock cannot tell an edit from a
    // second legitimate writer: the CLI and the REST API each re-read the
    // records, and whichever landed second would refuse for no reason. Here the
    // file changes under the waiting render — to exactly what another render
    // would have written — and the write must go through.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    writeFileSync(path, IDEABOX(3));
    await ensureIdeaboxMigrated(p, path);

    const release = await acquireDirLock(p.lockPath);
    const pending = writeIdeaboxProjection(p, path);
    await settle();

    writeFileSync(path, await renderIdeaboxFrom(p, { outPath: path }));
    release();

    const written = await pending;
    assert.match(written, /IDEA-3/);
    assert.equal(readFileSync(path, 'utf8'), written);
  });
});

describe('round 2 — the windows the ID comparison and the lock left open', () => {
  // Codex adversarial review of the FU-1/2/3 work. All three are the same
  // family as everything above: content that only ever existed in the user's
  // file being replaced by a projection built from an older read of it.

  const IDEABOX = (n) => '# Ideabox\n\n## Ideas\n\n'
    + Array.from({ length: n }, (_, i) =>
      `#### IDEA-${i + 1} — legacy idea ${i + 1}\n**Status:** NEW | **Priority:** —\n**Idea:** body ${i + 1}\n`).join('\n')
    + '\n## Killed Ideas\n';

  it('does not erase an edit to an EXISTING idea made during the migration', async () => {
    // Finding 1. Every check compares IDs, and editing an idea that already has
    // a record changes no ID: the assessment sees a file whose handles are all
    // known, calls it consistent, and the projection replaces the edited body
    // with the one imported from the version read at the start.
    //
    // The edit lands mid-import, after IDEA-1's record exists — which is when
    // the file is still the user's source document and the store holds nothing
    // that could restore it.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    writeFileSync(path, IDEABOX(4));

    const edited = IDEABOX(4).replace('**Idea:** body 1', '**Idea:** body 1, rewritten by hand');
    const realCreate = p.createRecord.bind(p);
    let created = 0;
    p.createRecord = async (input) => {
      const rec = await realCreate(input);
      if (input.kind === 'idea' && ++created === 1) writeFileSync(path, edited);
      return rec;
    };

    await assert.rejects(() => ensureIdeaboxMigrated(p, path), (err) => {
      assert.equal(err.code, 'IDEABOX_SOURCE_CHANGED_DURING_IMPORT');
      return true;
    });
    p.createRecord = realCreate;

    assert.equal(readFileSync(path, 'utf8'), edited, 'the edit survives the interrupted import');
    assert.ok(existsSync(manifestPath(p, path)), 'and the migration is still recorded as unfinished');

    // The state it leaves is one the gate already refuses, so the projection
    // that would have erased the edit cannot run either.
    await assert.rejects(() => writeIdeaboxProjection(p, path), (err) => {
      assert.equal(err.code, 'IDEABOX_MANIFEST_STALE');
      return true;
    });
    assert.equal(readFileSync(path, 'utf8'), edited, 'and the file is still the human version');
  });

  it('refuses the write when the file is saved after the locked assessment', async () => {
    // Finding 2. The assessment closed the window between the gate and the
    // lock; this is the window INSIDE it. Reading the records and rendering
    // them takes time, and a person saving a new idea never acquires this lock
    // — nothing invites them to — so the whole idea was still lost, one step
    // later than before.
    //
    // The save is timed off the cluster listing, which only `renderIdeaboxFrom`
    // performs: that puts it strictly after the assessment, so a test that
    // passes here cannot be passing because the assessment caught it.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    writeFileSync(path, IDEABOX(3));
    await ensureIdeaboxMigrated(p, path);

    const edited = IDEABOX(3).replace('## Killed Ideas',
      '#### IDEA-77 — saved while the render was reading records\n**Status:** NEW | **Priority:** —\n**Idea:** keep me\n\n## Killed Ideas');
    const realList = p.listRecords.bind(p);
    let fired = false;
    p.listRecords = async (filter = {}) => {
      if (filter.kind === 'cluster' && !fired) { fired = true; writeFileSync(path, edited); }
      return realList(filter);
    };

    await assert.rejects(() => writeIdeaboxProjection(p, path), (err) => {
      assert.equal(err.code, 'IDEABOX_CHANGED_UNDER_LOCK');
      return true;
    });
    assert.ok(fired, 'the save really did land after the assessment');
    assert.equal(readFileSync(path, 'utf8'), edited, "the human's save survives byte for byte");
  });

  it('two concurrent renders both complete', async () => {
    // The negative for finding 2, and the reason that check compares the
    // destination against ITSELF rather than against a gate-time snapshot. The
    // lock serializes every render Compose performs, so no legitimate render
    // can change this file between the two reads, and none may be refused.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    writeFileSync(path, IDEABOX(3));
    await ensureIdeaboxMigrated(p, path);

    const [a, b] = await Promise.all([
      writeIdeaboxProjection(p, path),
      writeIdeaboxProjection(p, path),
    ]);
    assert.equal(a, b);
    assert.equal(readFileSync(path, 'utf8'), a);
  });

  it('replaces the manifest atomically instead of truncating it', async () => {
    // Finding 3. The file whose entire job is surviving a crash was written
    // with a truncating `writeFileSync`: a crash between the truncate and the
    // write leaves a manifest that is present and empty, which vouches for
    // nothing and turns the remaining corpus into strays.
    //
    // Inode identity is the observable difference. `writeFileSync` overwrites
    // in place and keeps it; temp + rename cannot, because the file that lands
    // is a different one that was already complete before it was named.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    const mpath = openManifest(p, path, { markdown: 'one', planned: ['IDEA-1'] });
    const before = statSync(mpath).ino;

    openManifest(p, path, { markdown: 'two', planned: ['IDEA-1', 'IDEA-2'] });
    assert.notEqual(statSync(mpath).ino, before, 'the manifest was replaced, not overwritten');
    assert.deepEqual(JSON.parse(readFileSync(mpath, 'utf8')).planned, ['IDEA-1', 'IDEA-2']);
  });

  it('a retry leaves the plan it is retrying untouched', async () => {
    // The other half of finding 3: every resumed import came back through
    // `openManifest`, so each attempt to recover from a crash destroyed and
    // recreated the only record of what it was recovering. An open manifest
    // already carrying this hash and this plan is correct as it stands.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    const mpath = openManifest(p, path, { markdown: 'one', planned: ['IDEA-1', 'IDEA-2'] });
    const before = statSync(mpath);

    // Same document, same plan, order deliberately different — a retry is not a
    // new intention just because it enumerates the same handles differently.
    openManifest(p, path, { markdown: 'one', planned: ['IDEA-2', 'IDEA-1'] });
    const after = statSync(mpath);
    assert.equal(after.ino, before.ino, 'the manifest file was not replaced');
    assert.equal(after.mtimeMs, before.mtimeMs, 'and it was not rewritten');
  });
});

describe("the project's own heading and introduction survive migration", () => {
  // COMP-IDEABOX-MIGRATE-DIALECT FU-4. The projection emitted a hardcoded
  // template preamble, so the first render after migration replaced a project's
  // own title and introductory prose with the standard one. Every idea
  // survived; the document around them did not. Measured on forge-top.
  //
  // The fix is a local sidecar written at migration, NOT the destination file:
  // a projection that reads its own output cannot be the repair path for it.

  const CUSTOM = [
    '# Forge Ideabox',
    '',
    'Ideas for the Forge pipeline itself, kept separate from product ideas.',
    'Promoted entries move to the roadmap and are struck through here.',
    '',
    '## Conventions',
    '- **Umbrella:** grouped by the part of the pipeline they touch',
  ].join('\n');

  const DOC = `${CUSTOM}\n\n## Ideas\n\n`
    + '#### IDEA-1 — legacy idea 1\n**Status:** NEW | **Priority:** —\n**Idea:** body 1\n'
    + '\n## Killed Ideas\n';

  it('carries a custom preamble through the migration into the projection', async () => {
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    writeFileSync(path, DOC);

    await ensureIdeaboxMigrated(p, path);
    assert.ok(existsSync(preamblePath(path)), 'the migration captured the preamble');

    const rendered = await writeIdeaboxProjection(p, path);
    assert.match(rendered, /^# Forge Ideabox$/m, "the project's own title survives");
    assert.match(rendered, /Ideas for the Forge pipeline itself/, 'and its introduction');
    assert.match(rendered, /grouped by the part of the pipeline they touch/,
      'including its own convention bullets');
    assert.doesNotMatch(rendered, /\*\*Purpose:\*\* Capture raw ideas/,
      'and the template preamble does not appear alongside it');
    assert.equal(readFileSync(path, 'utf8'), rendered);

    // The property the whole cutover rests on, re-checked with a preamble the
    // template does not know: the projection must be a fixed point of the
    // legacy serializer.
    assert.equal(serializeIdeabox(parseIdeabox(rendered)), rendered);
  });

  it('still discards a hand edit to the preamble in the file', async () => {
    // THE CONTRACT. `render` is the way back from any hand edit
    // (`lib/ideabox-cli.js`), which requires the projection to be independent of
    // its destination. The sidecar satisfies that; reading the file back would
    // not, and would let a corrupted heading survive the repair that exists to
    // remove it.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    writeFileSync(path, DOC);
    await ensureIdeaboxMigrated(p, path);
    await writeIdeaboxProjection(p, path);

    const corrupted = readFileSync(path, 'utf8').replace('# Forge Ideabox', '# VANDALISED');
    writeFileSync(path, corrupted);

    const repaired = await writeIdeaboxProjection(p, path);
    assert.doesNotMatch(repaired, /VANDALISED/, 'the hand edit is discarded');
    assert.match(repaired, /^# Forge Ideabox$/m, 'and the captured heading is restored');
  });

  it('carries the real forge-top preamble through the legacy dialect', async () => {
    // The document this defect was MEASURED on, not a synthetic one. This
    // suite's standing rule is that a synthetic fixture passes while a real
    // document loses content, and the legacy flat dialect reaches a different
    // branch of the preamble collection than the nested one above.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    writeFileSync(path, readFileSync(join(REPO, 'docs/bugs/COMP-IDEABOX-MIGRATE-DIALECT/repro/flat-dialect-fixture.md'), 'utf8'));

    await ensureIdeaboxMigrated(p, path);
    assert.match(readFileSync(preamblePath(path), 'utf8'), /^# Forge Ideabox$/m);

    const rendered = await writeIdeaboxProjection(p, path);
    assert.match(rendered, /^# Forge Ideabox$/m, 'the heading the bug destroyed');
    assert.match(rendered, /Lightweight capture for raw ideas/, 'and the introduction under it');
  });

  it('keeps the fixed point for a sidecar written by hand', async () => {
    // The documented recovery for a project that migrated before this existed
    // is to write the sidecar itself — and every editor ends a file with a
    // newline. A trailing blank there renders a second blank before `## Ideas`,
    // which the parser pops on the way back, so `serialize(parse(projection))`
    // stops being the identity on exactly the path we recommend.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    await p.createRecord({ kind: 'idea', title: 'an idea' });
    mkdirSync(dirname(preamblePath(path)), { recursive: true });
    writeFileSync(preamblePath(path), '# Restored By Hand\n\nA heading recovered from git.\n');

    const rendered = await writeIdeaboxProjection(p, path);
    assert.match(rendered, /^# Restored By Hand$/m);
    assert.equal(serializeIdeabox(parseIdeabox(rendered)), rendered);
  });

  it('renders the custom heading on a clone that never ran the migration', async () => {
    // THE TEST THAT WOULD HAVE CAUGHT THE FIRST VERSION OF THIS.
    //
    // The sidecar was originally written to gitignored `.compose/data/`, keyed
    // off the provider's lock path. The heading then survived only on the
    // machine that migrated: any other clone found no sidecar, rendered the
    // template over the custom heading and committed that, and the migrating
    // machine restored it on its next render — FU-4's own defect recurring on
    // every clone, with git churn on a tracked file. The owner had already
    // ruled on this shape (the S3 entry-gate ruling, 2026-08-04): a tracked
    // projection cannot be generated from untracked canon.
    //
    // A clone is modelled by what a clone actually is — the TRACKED files, and
    // nothing else. Records and the sidecar are copied; `.compose/data/`, which
    // holds the lock and the manifest, is not, and neither is any provider
    // state from the first machine.
    const origin = await provider();
    const originPath = join(tmp, 'ideabox.md');
    writeFileSync(originPath, DOC);
    await ensureIdeaboxMigrated(origin, originPath);
    await writeIdeaboxProjection(origin, originPath);

    const clone = mkdtempSync(join(tmpdir(), 'fluid-clone-'));
    try {
      cpSync(join(tmp, 'records'), join(clone, 'records'), { recursive: true });
      const clonePath = join(clone, 'ideabox.md');
      cpSync(originPath, clonePath);
      cpSync(preamblePath(originPath), preamblePath(clonePath));
      assert.ok(!existsSync(join(clone, '.compose')),
        'a clone carries no gitignored machine state');

      const fresh = await new LocalFluidProvider().init(clone, { recordsRoot: join(clone, 'records') });
      const rendered = await writeIdeaboxProjection(fresh, clonePath);
      assert.match(rendered, /^# Forge Ideabox$/m,
        'the clone must not replace the heading with the template');
      assert.doesNotMatch(rendered, /\*\*Purpose:\*\* Capture raw ideas/);
      assert.equal(readFileSync(clonePath, 'utf8'), readFileSync(originPath, 'utf8'),
        'and both machines render identical bytes, so neither undoes the other');
    } finally {
      rmSync(clone, { recursive: true, force: true });
    }
  });

  it('puts the sidecar beside the ideabox, where git will track it', async () => {
    // The location IS the fix, so it is asserted rather than left implicit. A
    // future move back under `.compose/data/` would restore the clone defect
    // above while every other test still passed.
    const path = join(tmp, 'docs', 'product', 'ideabox.md');
    assert.equal(preamblePath(path), join(tmp, 'docs', 'product', 'ideabox.preamble.md'));
    // Derived from the ideabox alone: no provider is consulted, so SmartMemory —
    // which has no lock path, and whose existence was the whole argument for a
    // file-side sidecar — gets one exactly like every other provider.
    assert.equal(preamblePath.length, 1, 'the path depends on the ideabox, not the provider');
  });

  it('falls back to the standard template when nothing was captured', async () => {
    // A project that migrated before this existed, and every project that never
    // migrated at all. Its file already contains the template, so nothing
    // changes for it.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    await p.createRecord({ kind: 'idea', title: 'natively captured' });
    assert.ok(!existsSync(preamblePath(path)), 'no sidecar for this ideabox');

    const rendered = await writeIdeaboxProjection(p, path);
    assert.match(rendered, /^# Ideabox$/m);
    assert.match(rendered, /\*\*Purpose:\*\* Capture raw ideas/);
  });
});

describe('recovering a stranded ideabox', () => {
  // The escape hatch FU-1 left open. When an interrupted migration's document
  // has changed, the gate refuses every ideabox command — correctly — and the
  // only exit needing no tooling was to delete the manifest, which makes the
  // partially migrated store canon so the next render destroys the edit.
  //
  // Two commands say which document is right. Both refuse unless the project is
  // actually stranded, which is the constraint everything else here rests on:
  // without it, `adopt-file` is a general "make the file canon" door that
  // defeats FU-1, FU-2 and FU-3 together.

  const IDEABOX = (n, body = (i) => `body ${i}`) => '# Ideabox\n\n## Ideas\n\n'
    + Array.from({ length: n }, (_, i) =>
      `#### IDEA-${i + 1} — legacy idea ${i + 1}\n**Status:** NEW | **Priority:** —\n**Idea:** ${body(i + 1)}\n`).join('\n')
    + '\n## Killed Ideas\n';

  /** The real stranded state: crash mid-import, then edit the document. */
  const strand = async (p, path, { edited }) => {
    writeFileSync(path, IDEABOX(4));
    const realCreate = p.createRecord.bind(p);
    let seen = 0;
    p.createRecord = async (input) => {
      if (input.kind === 'idea' && ++seen === 2) throw new Error('disk full');
      return realCreate(input);
    };
    await assert.rejects(() => ensureIdeaboxMigrated(p, path), /disk full/);
    p.createRecord = realCreate;
    writeFileSync(path, edited);
    // The state the user actually meets: every command refuses.
    await assert.rejects(() => ensureIdeaboxMigrated(p, path),
      (e) => e.code === 'IDEABOX_MANIFEST_STALE');
  };

  // IDEA-1 is already imported, so its body is an EDIT to an existing record;
  // IDEA-99 was never issued at all.
  const EDITED = IDEABOX(4, (i) => (i === 1 ? 'body 1, rewritten by hand' : `body ${i}`))
    .replace('## Killed Ideas',
      '#### IDEA-99 — added by hand during the outage\n**Status:** NEW | **Priority:** —\n**Idea:** keep me\n\n## Killed Ideas');

  it('adopt-file keeps the edit, imports the new idea, and finishes', async () => {
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    await strand(p, path, { edited: EDITED });

    const report = await adoptFile(p, path);
    assert.deepEqual(report.updated, ['IDEA-1'], 'the already-imported record was corrected');
    assert.ok(report.imported.includes('IDEA-99'), 'and the hand-added idea was imported');

    assert.equal((await p.getRecord('IDEA-1')).body, 'body 1, rewritten by hand');
    assert.equal((await p.getRecord('IDEA-99')).title, 'added by hand during the outage');
    assert.equal((await p.listRecords({ kind: 'idea' })).length, 5);
    assert.ok(!existsSync(manifestPath(p, path)), 'the migration is finished');

    // And the project is usable again — the state it was stranded out of.
    await ensureIdeaboxMigrated(p, path);
  });

  it('discard-edits restores the original, saves a copy, and finishes', async () => {
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    await strand(p, path, { edited: EDITED });

    const { backup } = await discardEdits(p, path);
    assert.ok(backup && existsSync(backup), 'the discarded text is saved before it is discarded');
    assert.equal(readFileSync(backup, 'utf8'), EDITED, 'byte for byte');

    assert.equal((await p.getRecord('IDEA-1')).body, 'body 1', 'the original body is canon');
    assert.equal(await p.getRecord('IDEA-99').catch(() => null), null,
      'and the hand-added idea is not imported');
    assert.equal((await p.listRecords({ kind: 'idea' })).length, 4);
    assert.ok(!existsSync(manifestPath(p, path)), 'the migration is finished');
    await ensureIdeaboxMigrated(p, path);
  });

  it('adopt-file refuses on a clean, fully migrated project', async () => {
    // THE GATE. Without it this is a general "make the file canon" backdoor,
    // and every protection FU-1..FU-3 built is one command away from being
    // bypassed. A hand edit to a migrated ideabox is `render`'s job, not this.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    writeFileSync(path, IDEABOX(3));
    await ensureIdeaboxMigrated(p, path);
    writeFileSync(path, IDEABOX(3).replace('## Killed Ideas',
      '#### IDEA-50 — typed into generated output\n**Status:** NEW | **Priority:** —\n**Idea:** x\n\n## Killed Ideas'));

    await assert.rejects(() => adoptFile(p, path), (err) => {
      assert.equal(err.code, 'IDEABOX_NOT_STRANDED');
      return true;
    });
    assert.equal((await p.listRecords({ kind: 'idea' })).length, 3, 'and it changed nothing');
  });

  it('discard-edits refuses on a clean, fully migrated project', async () => {
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    writeFileSync(path, IDEABOX(3));
    await ensureIdeaboxMigrated(p, path);
    const before = readFileSync(path, 'utf8');

    await assert.rejects(() => discardEdits(p, path), (err) => {
      assert.equal(err.code, 'IDEABOX_NOT_STRANDED');
      return true;
    });
    assert.equal(readFileSync(path, 'utf8'), before, 'the file is untouched');
  });

  it('a v1 manifest can be adopted but not discarded', async () => {
    // v1 stored only a hash, so there is no document to put back and discarding
    // would delete the current text and restore nothing. Adopting still works,
    // which is what keeps such a project recoverable at all.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    await strand(p, path, { edited: EDITED });

    const mpath = manifestPath(p, path);
    const v1 = JSON.parse(readFileSync(mpath, 'utf8'));
    delete v1.text;
    v1.version = 1;
    writeFileSync(mpath, JSON.stringify(v1, null, 2));

    await assert.rejects(() => discardEdits(p, path), (err) => {
      assert.equal(err.code, 'IDEABOX_NO_STORED_SOURCE');
      assert.match(err.message, /adopt-file/, 'and it names the recovery that does work');
      return true;
    });
    assert.equal(readFileSync(path, 'utf8'), EDITED, 'the refusal destroyed nothing');

    const report = await adoptFile(p, path);
    assert.deepEqual(report.updated, ['IDEA-1']);
    assert.ok(report.imported.includes('IDEA-99'));
  });

  it('adopt-file interrupted after the reconcile step reruns cleanly', async () => {
    // The step order is what makes a crash mid-recovery safe, and it only works
    // because step 2 is idempotent: a crash between 2 and 3 leaves the manifest
    // stale, so the command reruns and repeats the reconcile over records it
    // already fixed.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    await strand(p, path, { edited: EDITED });

    const first = await reconcileRecords(p, path, parseIdeabox(readFileSync(path, 'utf8')));
    assert.deepEqual(first.updated, ['IDEA-1']);
    // Still stranded: nothing re-planned the manifest.
    await assert.rejects(() => ensureIdeaboxMigrated(p, path),
      (e) => e.code === 'IDEABOX_MANIFEST_STALE');

    const report = await adoptFile(p, path);
    assert.deepEqual(report.updated, [], 'the second pass finds nothing left to change');
    assert.ok(report.imported.includes('IDEA-99'), 'and it still completes the migration');
    assert.equal((await p.getRecord('IDEA-1')).body, 'body 1, rewritten by hand');
  });

  it('adopt-file appends a discussion entry rather than patching the trail', async () => {
    // Discussion is APPEND-ONLY on the seam: `updateRecord` refuses to patch it,
    // deliberately, because the deliberation trail is evidence rather than a
    // mutable blob (`record-shape.js`). So the reconcile cannot treat it like
    // any other field — patching it makes the whole update throw and the
    // recovery fails on a document that merely gained a comment.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    await strand(p, path, {
      edited: IDEABOX(4).replace('**Idea:** body 1',
        '**Idea:** body 1\n**Discussion:**\n- [2026-09-07] human: still worth doing'),
    });

    const report = await adoptFile(p, path);
    assert.equal(report.discussed.length, 1, 'the new entry is reported');
    const rec = await p.getRecord('IDEA-1');
    assert.equal(rec.discussion.length, 1);
    assert.equal(rec.discussion[0].text, 'still worth doing');
    assert.equal(rec.discussion[0].author, 'human');

    // Idempotent: adopting again must not append the same entry twice.
    const second = await reconcileRecords(p, path, parseIdeabox(readFileSync(path, 'utf8')));
    assert.deepEqual(second.discussed, []);
    assert.equal((await p.getRecord('IDEA-1')).discussion.length, 1);
  });

  it('adopt-file recaptures the preamble from the document it adopts', async () => {
    // FU-4 captured the heading from the version this file has now superseded.
    // Adopting a document whose heading was part of the edit has to take the
    // heading too, or the render puts the old one back over it.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    const withHeading = (h) => `# ${h}\n\nThe project's own introduction.\n\n`
      + IDEABOX(4).split('# Ideabox\n\n')[1];
    writeFileSync(path, withHeading('Original Heading'));

    const realCreate = p.createRecord.bind(p);
    let seen = 0;
    p.createRecord = async (input) => {
      if (input.kind === 'idea' && ++seen === 2) throw new Error('disk full');
      return realCreate(input);
    };
    await assert.rejects(() => ensureIdeaboxMigrated(p, path), /disk full/);
    p.createRecord = realCreate;
    writeFileSync(path, withHeading('Renamed While Down'));

    await adoptFile(p, path);
    assert.match(readFileSync(preamblePath(path), 'utf8'), /^# Renamed While Down$/m);
    assert.match(readFileSync(path, 'utf8'), /^# Renamed While Down$/m,
      'and the render keeps it rather than restoring the superseded heading');
  });

  it('adopt-file files an existing idea into an umbrella that did not exist yet', async () => {
    // The edit moved an ALREADY-IMPORTED idea under a new umbrella. Clusters
    // have to be resolved before the mapping runs, exactly as the import does
    // them first: otherwise the idea's cluster resolves to null, the record is
    // silently unfiled, and step 4 skips it because the handle already exists.
    // A null cluster also renders as Unclustered, so the move looks undone.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    const grouped = '# Ideabox\n\n## Ideas\n\n### New Umbrella\n\n**Theme:** things that go together\n\n'
      + Array.from({ length: 4 }, (_, i) =>
        `#### IDEA-${i + 1} — legacy idea ${i + 1}\n**Status:** NEW | **Priority:** —\n**Idea:** body ${i + 1}\n`).join('\n')
      + '\n## Killed Ideas\n';
    await strand(p, path, { edited: grouped });

    const report = await adoptFile(p, path);
    assert.ok(report.updated.includes('IDEA-1'), 'the already-imported idea was refiled');

    const clusters = await p.listRecords({ kind: 'cluster' });
    const umbrella = clusters.find((c) => c.title === 'New Umbrella');
    assert.ok(umbrella, 'the umbrella was created');
    assert.equal((await p.getRecord('IDEA-1')).cluster, umbrella.handle,
      'and the idea points at its handle, not at nothing');
    assert.match(readFileSync(path, 'utf8'), /### New Umbrella/);
    assert.doesNotMatch(readFileSync(path, 'utf8'), /### Unclustered/);
  });

  it('adopt-file keeps and reports a handle the file no longer mentions', async () => {
    // Never deletes. The line may have been removed by accident, and guessing
    // that a missing line means "delete this idea" is exactly the silent loss
    // the gate exists to refuse.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    // IDEA-1 imported, then the user's edit drops it entirely and adds IDEA-99.
    await strand(p, path, {
      edited: IDEABOX(4).split('#### IDEA-1')[0]
        + IDEABOX(4).split('\n\n').filter((b) => !b.startsWith('#### IDEA-1')).slice(1).join('\n\n'),
    });

    const report = await adoptFile(p, path);
    assert.deepEqual(report.kept, ['IDEA-1'], 'the absent handle is reported, not removed');
    assert.ok(await p.getRecord('IDEA-1'), 'and its record survives');
    assert.match(readFileSync(path, 'utf8'), /IDEA-1/,
      'the render puts it back in the file, so it is visible rather than a surprise later');
  });

  it('adopt-file keeps an edit to an EXISTING umbrella\'s theme', async () => {
    // `findOrCreateRecord` leaves a cluster that already exists exactly as it
    // was, and step 4's import skips known clusters too — so an edit to the
    // theme of an umbrella that was already imported reached neither, and the
    // projection wrote the old theme back over it. Same content loss as an
    // edited idea body, one record kind over, and the umbrella test above did
    // not catch it because its umbrella was NEW.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    const grouped = (theme) => '# Ideabox\n\n## Ideas\n\n### Existing Umbrella\n\n'
      + `**Theme:** ${theme}\n\n`
      + Array.from({ length: 4 }, (_, i) =>
        `#### IDEA-${i + 1} — legacy idea ${i + 1}\n**Status:** NEW | **Priority:** —\n**Idea:** body ${i + 1}\n`).join('\n')
      + '\n## Killed Ideas\n';

    writeFileSync(path, grouped('the theme as first written'));
    const realCreate = p.createRecord.bind(p);
    let seen = 0;
    p.createRecord = async (input) => {
      if (input.kind === 'idea' && ++seen === 2) throw new Error('disk full');
      return realCreate(input);
    };
    await assert.rejects(() => ensureIdeaboxMigrated(p, path), /disk full/);
    p.createRecord = realCreate;
    // The umbrella record already exists; only its theme changes.
    writeFileSync(path, grouped('the theme as rewritten by hand'));
    await assert.rejects(() => ensureIdeaboxMigrated(p, path),
      (e) => e.code === 'IDEABOX_MANIFEST_STALE');

    await adoptFile(p, path);
    const umbrella = (await p.listRecords({ kind: 'cluster' }))
      .find((c) => c.title === 'Existing Umbrella');
    assert.equal(umbrella.body, 'the theme as rewritten by hand', 'the record carries the edit');
    assert.match(readFileSync(path, 'utf8'), /the theme as rewritten by hand/,
      'and the projection does not put the old theme back');

    // The step order's crash-safety argument needs EVERY part of the reconcile
    // to be idempotent, and the cluster pass is a part of it.
    const second = await reconcileRecords(p, path, parseIdeabox(readFileSync(path, 'utf8')));
    assert.deepEqual(second.reclustered, [], 'the theme reconcile is idempotent too');
  });

  it('discard-edits undoes an adoption that was interrupted after the reconcile', async () => {
    // The two commands can be run in sequence: `adopt-file` crashes after step 2
    // has already patched records to match the edited file, the project is still
    // stranded, and the user changes their mind and discards. Restoring the
    // markdown alone is not enough — the ordinary import skips records that
    // exist, so the edited body survived in the store and the projection wrote
    // it straight back into the file the user had just restored. "Discard" that
    // silently keeps the edits is the loss this whole feature exists to prevent.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    await strand(p, path, { edited: EDITED });

    // Step 2 of an adoption, then the crash.
    await reconcileRecords(p, path, parseIdeabox(readFileSync(path, 'utf8')));
    assert.equal((await p.getRecord('IDEA-1')).body, 'body 1, rewritten by hand');

    const { backup } = await discardEdits(p, path);
    assert.equal(readFileSync(backup, 'utf8'), EDITED, 'the discarded text is still saved');
    assert.equal((await p.getRecord('IDEA-1')).body, 'body 1',
      'and the record is back to what the migration read');
    assert.doesNotMatch(readFileSync(path, 'utf8'), /rewritten by hand/,
      'so the projection cannot reintroduce the discarded edit');
  });

  it('discard-edits names what an interrupted adoption left behind', async () => {
    // Discarding puts back every field it can, but it deletes nothing — so an
    // umbrella the adoption created and a comment that reached a record both
    // survive, the first rendering with no ideas under it. Neither loses
    // anything the user had; both are things they did not ask to keep, and
    // silence is what would make that a defect.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    const edited = '# Ideabox\n\n## Ideas\n\n### Brand New Umbrella\n\n**Theme:** invented during the outage\n\n'
      + '#### IDEA-1 — legacy idea 1\n**Status:** NEW | **Priority:** —\n**Idea:** body 1\n'
      + '**Discussion:**\n- [2026-09-07] human: typed during the outage\n\n'
      + [2, 3, 4].map((i) =>
        `#### IDEA-${i} — legacy idea ${i}\n**Status:** NEW | **Priority:** —\n**Idea:** body ${i}\n`).join('\n')
      + '\n## Killed Ideas\n';
    await strand(p, path, { edited });

    // An adoption that got as far as step 2, then crashed.
    await reconcileRecords(p, path, parseIdeabox(edited));
    const { leftover } = await discardEdits(p, path);

    assert.deepEqual(leftover.clusters, ['Brand New Umbrella'], 'the umbrella is named, not deleted');
    assert.deepEqual(leftover.discussed, ['IDEA-1'], 'and so is the comment that stays');
    // Reported because it is real: both are visible in the file the user gets back.
    assert.match(readFileSync(path, 'utf8'), /Brand New Umbrella/);
    assert.match(readFileSync(path, 'utf8'), /typed during the outage/);
    // What discard DOES undo is still undone.
    assert.equal((await p.getRecord('IDEA-1')).cluster, null, 'the idea is out of that umbrella');
  });

  it('discard-edits names the saved copy even when the resume then fails', async () => {
    // The one moment the path matters is the one where it was not printed: the
    // return value never arrives if the resume throws after the overwrite, so
    // the user is told their text is gone and not where the copy is. The error
    // that leads here promises the path is printed; a promise kept only on the
    // happy path is not kept.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    await strand(p, path, { edited: EDITED });

    const announced = [];
    p.createRecord = async () => { throw new Error('disk full again'); };
    await assert.rejects(
      () => discardEdits(p, path, { onBackup: (b) => announced.push(b) }),
      /disk full again/,
    );

    assert.equal(announced.length, 1, 'the path was surfaced before the overwrite, not after');
    assert.equal(readFileSync(announced[0], 'utf8'), EDITED, 'and it holds the discarded text');
  });

  it('adopt-file recaptures the preamble when there is nothing left to import', async () => {
    // The crash-at-the-tail shape: every record landed and only the manifest
    // close was missed, so step 4 imports nothing. `adoptFile` leaves the
    // preamble to that import rather than writing it itself, which is only
    // correct if the resume still runs the writer with an empty import set.
    // Nothing else covers that branch — every other adopt test has a handle
    // waiting to be imported.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    const withHeading = (h) => `# ${h}\n\nThe project's own introduction.\n\n`
      + IDEABOX(4).split('# Ideabox\n\n')[1];
    writeFileSync(path, withHeading('Original Heading'));

    // Everything imports; then stand in for a crash that landed every record
    // but missed the manifest close, by re-opening a manifest over the finished
    // state. That is the state on disk after such a crash.
    await ensureIdeaboxMigrated(p, path);
    assert.equal((await p.listRecords({ kind: 'idea' })).length, 4);
    openManifest(p, path, {
      markdown: readFileSync(path, 'utf8'),
      planned: ['IDEA-1', 'IDEA-2', 'IDEA-3', 'IDEA-4'],
      plannedClusters: [],
    });

    writeFileSync(path, withHeading('Renamed While Down'));

    await adoptFile(p, path);
    assert.match(readFileSync(preamblePath(path), 'utf8'), /^# Renamed While Down$/m);
    assert.match(readFileSync(path, 'utf8'), /^# Renamed While Down$/m,
      'and the render keeps it rather than restoring the superseded heading');
  });

  it('adopt-file files an existing idea into an umbrella that did not exist yet', async () => {
    // The edit moved an ALREADY-IMPORTED idea under a new umbrella. Clusters
    // have to be resolved before the mapping runs, exactly as the import does
    // them first: otherwise the idea's cluster resolves to null, the record is
    // silently unfiled, and step 4 skips it because the handle already exists.
    // A null cluster also renders as Unclustered, so the move looks undone.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    const grouped = '# Ideabox\n\n## Ideas\n\n### New Umbrella\n\n**Theme:** things that go together\n\n'
      + Array.from({ length: 4 }, (_, i) =>
        `#### IDEA-${i + 1} — legacy idea ${i + 1}\n**Status:** NEW | **Priority:** —\n**Idea:** body ${i + 1}\n`).join('\n')
      + '\n## Killed Ideas\n';
    await strand(p, path, { edited: grouped });

    const report = await adoptFile(p, path);
    assert.ok(report.updated.includes('IDEA-1'), 'the already-imported idea was refiled');

    const clusters = await p.listRecords({ kind: 'cluster' });
    const umbrella = clusters.find((c) => c.title === 'New Umbrella');
    assert.ok(umbrella, 'the umbrella was created');
    assert.equal((await p.getRecord('IDEA-1')).cluster, umbrella.handle,
      'and the idea points at its handle, not at nothing');
    assert.match(readFileSync(path, 'utf8'), /### New Umbrella/);
    assert.doesNotMatch(readFileSync(path, 'utf8'), /### Unclustered/);
  });

  it('adopt-file keeps and reports a handle the file no longer mentions', async () => {
    // Never deletes. The line may have been removed by accident, and guessing
    // that a missing line means "delete this idea" is exactly the silent loss
    // the gate exists to refuse.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    // IDEA-1 imported, then the user's edit drops it entirely and adds IDEA-99.
    await strand(p, path, {
      edited: IDEABOX(4).split('#### IDEA-1')[0]
        + IDEABOX(4).split('\n\n').filter((b) => !b.startsWith('#### IDEA-1')).slice(1).join('\n\n'),
    });

    const report = await adoptFile(p, path);
    assert.deepEqual(report.kept, ['IDEA-1'], 'the absent handle is reported, not removed');
    assert.ok(await p.getRecord('IDEA-1'), 'and its record survives');
    assert.match(readFileSync(path, 'utf8'), /IDEA-1/,
      'the render puts it back in the file, so it is visible rather than a surprise later');
  });

  it('discard-edits names the saved copy even when the resume then fails', async () => {
    // The one moment the path matters is the one where it was not printed: the
    // return value never arrives if the resume throws after the overwrite, so
    // the user is told their text is gone and not where the copy is. The error
    // that leads here promises the path is printed; a promise kept only on the
    // happy path is not kept.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    await strand(p, path, { edited: EDITED });

    const announced = [];
    p.createRecord = async () => { throw new Error('disk full again'); };
    await assert.rejects(
      () => discardEdits(p, path, { onBackup: (b) => announced.push(b) }),
      /disk full again/,
    );

    assert.equal(announced.length, 1, 'the path was surfaced before the overwrite, not after');
    assert.equal(readFileSync(announced[0], 'utf8'), EDITED, 'and it holds the discarded text');
  });

  it('adopt-file recaptures the preamble when there is nothing left to import', async () => {
    // The crash-at-the-tail shape: every record landed and only the manifest
    // close was missed, so step 4 imports nothing. `adoptFile` leaves the
    // preamble to that import rather than writing it itself, which is only
    // correct if the resume still runs the writer with an empty import set.
    // Nothing else covers that branch — every other adopt test has a handle
    // waiting to be imported.
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    const withHeading = (h) => `# ${h}\n\nThe project's own introduction.\n\n`
      + IDEABOX(4).split('# Ideabox\n\n')[1];
    writeFileSync(path, withHeading('Original Heading'));

    // Import everything, then crash before the manifest is closed.
    const realDelete = p.deleteManifest?.bind(p);
    await assert.rejects(async () => {
      const real = p.createRecord.bind(p);
      await ensureIdeaboxMigrated(p, path).catch(() => {});
      void real; void realDelete;
      throw new Error('sentinel');
    }, /sentinel/);
    // All four ideas are in the store now; re-open a manifest by hand to stand
    // in for the close that never happened.
    assert.equal((await p.listRecords({ kind: 'idea' })).length, 4);
    openManifest(p, path, {
      markdown: readFileSync(path, 'utf8'),
      planned: ['IDEA-1', 'IDEA-2', 'IDEA-3', 'IDEA-4'],
      plannedClusters: [],
    });

    writeFileSync(path, withHeading('Renamed While Down'));
    await assert.rejects(() => ensureIdeaboxMigrated(p, path),
      (e) => e.code === 'IDEABOX_MANIFEST_STALE');

    const report = await adoptFile(p, path);
    assert.deepEqual(report.imported, [], 'nothing was left to import');
    assert.match(readFileSync(preamblePath(path), 'utf8'), /^# Renamed While Down$/m);
    assert.match(readFileSync(path, 'utf8'), /^# Renamed While Down$/m);
  });
});

describe('every parser caller reads a failed parse as a failure', () => {
  // COMP-IDEABOX-MIGRATE-DIALECT FU-2. The readability check lived in the
  // migration gate only, so the two callers that parse independently treated a
  // failed parse as an empty one — the same shape as the original bug, one
  // level up: the guard was on the destructive path, not on the parse.
  const UNREADABLE = '## Salvage\n\n### IDEA-9 Hand typed with no dash\n';

  it('importIdeabox refuses rather than importing the subset it recognised', async () => {
    const p = await provider();
    const path = join(tmp, 'ideabox.md');
    writeFileSync(path, UNREADABLE);
    await assert.rejects(() => importIdeabox(p, { path }), (err) => {
      assert.equal(err.code, 'IDEABOX_UNREADABLE');
      assert.deepEqual(err.unread, ['IDEA-9']);
      return true;
    });
    assert.equal((await p.listRecords({ kind: 'idea' })).length, 0, 'and writes nothing');
  });

  it('readIdeabox throws instead of reporting an ideabox with no ideas', async () => {
    // The live surface: `compose new --from-idea IDEA-9` printed "idea not
    // found" for an idea plainly present in the file, then built a feature
    // without the content it had been asked for.
    mkdirSync(join(tmp, 'docs', 'product'), { recursive: true });
    writeFileSync(join(tmp, 'docs', 'product', 'ideabox.md'), UNREADABLE);
    assert.throws(() => readIdeabox(tmp, 'docs/product/ideabox.md'), (err) => {
      assert.equal(err.code, 'IDEABOX_UNREADABLE');
      return true;
    });
  });
});

describe('a killed idea round-trips through the projection', () => {
  it('omits the priority segment, matching the legacy serializer', async () => {
    // The legacy serializer writes `**Status:** KILLED` with no priority. The
    // projection emitted one, so serialize(parse(projection)) stopped being the
    // identity the moment anyone killed an idea — and no idea on disk was
    // killed, so nothing caught it.
    const p = await provider();
    const rec = await p.createRecord({ kind: 'idea', title: 'doomed', tags: ['x'] });
    await p.updateRecord(rec.handle, {
      status: 'killed',
      killed: { at: new Date('2026-08-05').toISOString(), reason: 'obsolete' },
    });
    const ideas = await p.listRecords({ kind: 'idea' });
    const rendered = renderIdeabox({ ideas, clusters: [] });

    assert.match(rendered, /\*\*Status:\*\* KILLED \| \*\*Tags:\*\* x/);
    assert.doesNotMatch(rendered, /KILLED \| \*\*Priority:\*\*/);
    assert.equal(serializeIdeabox(parseIdeabox(rendered)), rendered);
    assert.match(rendered, /\*\*Killed:\*\* 2026-08-05 — obsolete/);
  });

  it('keeps the fixed point when the killed idea was discussed', async () => {
    // The legacy serializer writes `**Killed:**` BEFORE the discussion block
    // (lib/ideabox.js:465-471). The projection wrote it after, so the fixed
    // point broke for any killed idea carrying a discussion — the ordinary case,
    // since an idea worth killing is usually one that got argued about. The test
    // above missed it only because its idea had never been discussed.
    const p = await provider();
    const rec = await p.createRecord({ kind: 'idea', title: 'argued then dropped' });
    await p.appendDiscussion(rec.handle, { text: 'not convinced', author: 'human' });
    await p.updateRecord(rec.handle, {
      status: 'killed',
      killed: { at: new Date('2026-08-05').toISOString(), reason: 'lost the argument' },
    });
    const rendered = renderIdeabox({ ideas: await p.listRecords({ kind: 'idea' }), clusters: [] });

    assert.ok(
      rendered.indexOf('**Killed:**') < rendered.indexOf('**Discussion:**'),
      'the killed line must precede the discussion block, as the legacy serializer writes it'
    );
    assert.equal(serializeIdeabox(parseIdeabox(rendered)), rendered);
  });
});

describe('a discussion author with a space survives the projection', () => {
  // COMP-FLUID-SEAM-GUARANTEES F7-1. The parser's author grammar was `\w+`,
  // which matches no real person's name. An entry by `Jane Doe` rendered into
  // the file correctly and then parsed to ZERO entries — the comment silently
  // gone, and the fixed point the cutover rests on broken with it. Unreachable
  // while the CLI was the only writer (it always writes `human`); reachable the
  // moment the REST API took an author from a request body (S3b-2).
  it('round-trips a multi-word author, keeping the entry and the fixed point', async () => {
    const p = await provider();
    const rec = await p.createRecord({ kind: 'idea', title: 'author probe' });
    await p.appendDiscussion(rec.handle, { text: 'a real point', author: 'Jane Doe' });

    const rendered = renderIdeabox({ ideas: await p.listRecords({ kind: 'idea' }), clusters: [] });
    const [parsed] = parseIdeabox(rendered).ideas;

    assert.equal(parsed.discussion.length, 1, 'the entry vanished from the projection');
    assert.equal(parsed.discussion[0].author, 'Jane Doe');
    assert.equal(parsed.discussion[0].text, 'a real point');
    assert.equal(serializeIdeabox(parseIdeabox(rendered)), rendered);
  });

  it('keeps a colon inside the comment text, which is where colons actually appear', async () => {
    // The author match is lazy so the FIRST colon delimits. A greedy match would
    // hand the author everything up to the LAST colon and truncate the comment.
    const p = await provider();
    const rec = await p.createRecord({ kind: 'idea', title: 'colon probe' });
    await p.appendDiscussion(rec.handle, { text: 'see this: it matters', author: 'Jane Doe' });

    const rendered = renderIdeabox({ ideas: await p.listRecords({ kind: 'idea' }), clusters: [] });
    const [parsed] = parseIdeabox(rendered).ideas;

    assert.equal(parsed.discussion[0].author, 'Jane Doe');
    assert.equal(parsed.discussion[0].text, 'see this: it matters');
  });

  it('refuses an author the projection could not represent', async () => {
    // A colon in the author is unrepresentable in `- [date] author: text`.
    // Refused at the contract rather than escaped in the renderer: a value the
    // surface cannot express is a value the store should not hold.
    const p = await provider();
    const rec = await p.createRecord({ kind: 'idea', title: 'bad author' });
    await assert.rejects(
      () => p.appendDiscussion(rec.handle, { text: 'x', author: 'Bad: Author' }),
      /author must match pattern/
    );
    assert.equal((await p.getRecord(rec.handle)).discussion.length, 0, 'the refusal still wrote');
  });
});

describe('the projection is published under the provider lock', () => {
  it('waits for a held lock instead of publishing a snapshot alongside another writer', async () => {
    // COMP-PLAN-IDEA-UNIFY S3b-2. Each mutation is locked inside the provider,
    // but rendering is a separate read-then-publish. With two writers (the CLI
    // and the REST API) writer A can read a snapshot, writer B can mutate AND
    // publish a newer projection, and A's rename lands last carrying the older
    // content — leaving the file humans read wrong until the next write, while
    // canon is perfectly correct.
    //
    // Asserted by direction, not by timing: while another holder owns the lock
    // the render cannot complete, and it completes once the lock is released.
    const p = await provider();
    await p.createRecord({ kind: 'idea', title: 'contended' });
    const out = join(tmp, 'locked-ideabox.md');

    const release = await acquireDirLock(p.lockPath);
    let done = false;
    const render = writeIdeaboxProjection(p, out).then((md) => { done = true; return md; });

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(done, false, 'the render published while another writer held the lock');
    assert.equal(existsSync(out), false, 'the render wrote a file while another writer held the lock');

    release();
    await render;
    assert.equal(done, true);
    assert.match(readFileSync(out, 'utf8'), /contended/);
  });
});

describe('the projection is a fixed point for every field a client reads', () => {
  // COMP-PLAN-IDEA-UNIFY S3b-2, D21. The API derives its responses by parsing
  // the markdown it just rendered, which buys one shape for reads and writes at
  // the cost of a real hazard: a field the renderer does not emit is invisible
  // to every client even when canon holds it. That is not a hypothetical — it is
  // exactly how effort and impact went missing. This is the standing guard.

  const consumed = (idea) => ({
    id: idea.id,
    title: idea.title,
    status: idea.status,
    priority: idea.priority,
    tags: idea.tags,
    source: idea.source,
    description: idea.description,
    cluster: idea.cluster,
    mapsTo: idea.mapsTo,
    effort: idea.effort,
    impact: idea.impact,
  });

  it('carries every consumed field through render → parse', async () => {
    const p = await provider();
    const cluster = await p.createRecord({ kind: 'cluster', title: 'Umbrella A', body: 'a theme' });
    const rec = await p.createRecord({
      kind: 'idea',
      title: 'fully populated',
      body: 'the description',
      source: 'a conversation',
      tags: ['ux', 'core'],
      cluster: cluster.handle,
      priority: 'P1',
      effort: 'M',
      impact: 'medium',
      links: [{ type: 'maps_to', target: 'COMP-FOO-1' }],
    });
    await p.appendDiscussion(rec.handle, { text: 'a point', author: 'human' });

    const rendered = renderIdeabox({
      ideas: await p.listRecords({ kind: 'idea' }),
      clusters: await p.listRecords({ kind: 'cluster' }),
    });
    const [parsed] = parseIdeabox(rendered).ideas;

    assert.deepEqual(consumed(parsed), {
      id: rec.handle,
      title: 'fully populated',
      status: 'NEW',
      priority: 'P1',
      tags: ['ux', 'core'],
      source: 'a conversation',
      description: 'the description',
      cluster: 'Umbrella A',
      mapsTo: 'COMP-FOO-1',
      effort: 'M',
      impact: 'medium',
    });

    // Asserted separately because the date is stamped at write time. The shape
    // and the content are the part a client reads; pinning today's date here
    // would make the test fail tomorrow for no reason.
    assert.equal(parsed.discussion.length, 1);
    assert.equal(parsed.discussion[0].author, 'human');
    assert.equal(parsed.discussion[0].text, 'a point');
    assert.match(parsed.discussion[0].date, /^\d{4}-\d{2}-\d{2}$/);

    assert.equal(serializeIdeabox(parseIdeabox(rendered)), rendered);
  });

  it('keeps the fixed point when an idea carries both a maps_to and a promotion', async () => {
    // The legacy parser knows `Maps to` and does not know `Promoted to`, so the
    // latter becomes an extra line — and extras are re-serialized BEFORE the
    // trailing known fields. Emitting them in the readable order therefore flips
    // them on the first round trip. No idea has ever had both, which is why it
    // was invisible.
    const p = await provider();
    const rec = await p.createRecord({
      kind: 'idea',
      title: 'mapped and promoted',
      links: [{ type: 'maps_to', target: 'COMP-FOO-1' }],
    });
    await p.updateRecord(rec.handle, {
      status: 'promoted',
      links: [
        { type: 'maps_to', target: 'COMP-FOO-1' },
        { type: 'promoted_to', target: 'COMP-BAR-2' },
      ],
    });
    const rendered = renderIdeabox({ ideas: await p.listRecords({ kind: 'idea' }), clusters: [] });

    assert.equal(serializeIdeabox(parseIdeabox(rendered)), rendered);
  });
});

describe('the compose ideabox CLI, writing through the record store', () => {
  // Driving runIdeaboxCommand directly is the point of the extraction: the
  // cutover is testable in-process instead of only through a subprocess.
  let project, ideabox, log;

  const run = async (...args) => {
    const original = console.log;
    console.log = (...a) => log.push(a.join(' '));
    try { return await runIdeaboxCommand(project, args, { config: {} }); }
    finally { console.log = original; }
  };
  const read = () => readFileSync(ideabox, 'utf8');
  const parse = () => parseIdeabox(read());

  beforeEach(() => {
    project = join(tmp, 'project');
    ideabox = join(project, 'docs/product/ideabox.md');
    log = [];
  });

  it('reports a stranded ideabox as a message, not a stack trace', async () => {
    // THE PAYOFF, and it was one line from being unreachable. Every migration
    // refusal escaped `reportOpFailure` and killed the process with a Node
    // stack trace — so the stale-manifest message, which is the ONLY place the
    // two recovery commands are named, reached the user buried inside a crash
    // dump. A supported exit nobody can read is not an exit.
    const errors = [];
    const original = console.error;
    console.error = (...a) => errors.push(a.join(' '));
    try {
      mkdirSync(join(project, 'docs/product'), { recursive: true });
      writeFileSync(ideabox, '# Ideabox\n\n## Ideas\n\n'
        + '#### IDEA-1 — one\n**Status:** NEW | **Priority:** —\n**Idea:** body 1\n\n'
        + '#### IDEA-2 — two\n**Status:** NEW | **Priority:** —\n**Idea:** body 2\n\n## Killed Ideas\n');
      const p = await new LocalFluidProvider().init(project);
      const realCreate = p.createRecord.bind(p);
      let seen = 0;
      p.createRecord = async (input) => {
        if (input.kind === 'idea' && ++seen === 2) throw new Error('disk full');
        return realCreate(input);
      };
      await assert.rejects(() => ensureIdeaboxMigrated(p, ideabox), /disk full/);
      writeFileSync(ideabox, readFileSync(ideabox, 'utf8').replace('body 1', 'body 1 edited'));

      // An exit code and a readable message, not an exception.
      assert.equal(await run('add', 'anything'), 1);
      assert.match(errors.join('\n'), /compose ideabox adopt-file/);
      assert.match(errors.join('\n'), /compose ideabox discard-edits/);
    } finally {
      console.error = original;
    }
  });

  it('runs adopt-file end to end and prints what it did', async () => {
    // The module-level tests never construct the CLI's report, so a field the
    // command prints but the command's own return value does not carry is
    // invisible to them — `reclustered` was exactly that, and `adopt-file`
    // died on a TypeError while every recovery test stayed green. Driving the
    // real command is the only thing that covers the reporting.
    {
      mkdirSync(join(project, 'docs/product'), { recursive: true });
      writeFileSync(ideabox, '# Ideabox\n\n## Ideas\n\n### Umbrella\n\n**Theme:** as first written\n\n'
        + '#### IDEA-1 — one\n**Status:** NEW | **Priority:** —\n**Idea:** body 1\n\n'
        + '#### IDEA-2 — two\n**Status:** NEW | **Priority:** —\n**Idea:** body 2\n\n## Killed Ideas\n');
      const p = await new LocalFluidProvider().init(project);
      const realCreate = p.createRecord.bind(p);
      let seen = 0;
      p.createRecord = async (input) => {
        if (input.kind === 'idea' && ++seen === 2) throw new Error('disk full');
        return realCreate(input);
      };
      await assert.rejects(() => ensureIdeaboxMigrated(p, ideabox), /disk full/);
      writeFileSync(ideabox, readFileSync(ideabox, 'utf8')
        .replace('body 1', 'body 1 edited').replace('as first written', 'as rewritten'));

      assert.equal(await run('adopt-file'), 0);
      // `run` collects the command's stdout into `log`.
      const out = log.join('\n');
      assert.match(out, /Updated to match the file: IDEA-1/);
      assert.match(out, /Umbrellas updated: Umbrella/);
      assert.match(out, /Imported: IDEA-2/);
      // And the project is usable again.
      assert.equal(await run('add', 'after the recovery'), 0);
    }
  });

  it('adds an idea, and the file it writes is a faithful projection', async () => {
    assert.equal(await run('add', 'first idea', '--desc', 'the body', '--tags', 'alpha,beta'), 0);
    const parsed = parse();
    assert.equal(parsed.ideas.length, 1);
    assert.equal(parsed.ideas[0].id, 'IDEA-1');
    assert.equal(parsed.ideas[0].description, 'the body');
    // `#` is stripped: the projection's own convention line documents bare words.
    assert.deepEqual(parsed.ideas[0].tags, ['alpha', 'beta']);
    assert.equal(serializeIdeabox(parsed), read(), 'the CLI wrote a file it cannot round-trip');
  });

  it('carries an existing markdown ideabox into the store on first use', async () => {
    // The upgrade path, through the command the user actually types.
    const legacy = '# Ideabox\n\n## Ideas\n\n'
      + '#### IDEA-1 — theirs\n**Status:** NEW | **Priority:** —\n**Idea:** existing work\n\n'
      + '#### IDEA-2 — also theirs\n**Status:** NEW | **Priority:** —\n**Idea:** more\n\n## Killed Ideas\n';
    mkdirSync(join(project, 'docs/product'), { recursive: true });
    writeFileSync(ideabox, legacy);

    await run('add', 'mine');
    const parsed = parse();
    assert.equal(parsed.ideas.length, 3, 'the existing ideas were destroyed by the first add');
    assert.deepEqual(parsed.ideas.map((i) => i.id), ['IDEA-1', 'IDEA-2', 'IDEA-3']);
    assert.equal(parsed.ideas[0].description, 'existing work');
  });

  it('walks the full lifecycle and keeps the file round-tripping throughout', async () => {
    await run('add', 'lifecycle idea');
    await run('pri', 'idea-1', 'P0');              // lowercase id, as the old CLI allowed
    await run('discuss', 'IDEA-1', 'a comment');
    assert.equal(serializeIdeabox(parse()), read());

    const parsed = parse();
    assert.equal(parsed.ideas[0].priority, 'P0');
    assert.equal(parsed.ideas[0].discussion.length, 1);
    assert.equal(parsed.ideas[0].discussion[0].text, 'a comment');

    await run('add', 'doomed');
    await run('kill', 'IDEA-2', 'not worth it');
    const afterKill = parse();
    assert.equal(afterKill.killed.length, 1);
    assert.equal(afterKill.killed[0].killedReason, 'not worth it');
    assert.equal(serializeIdeabox(afterKill), read(), 'killing an idea broke the round-trip');
  });

  it('does not rewrite the kill evidence when kill is retried', async () => {
    // Every command writes its record before re-rendering, so "record committed,
    // render failed" invites a retry — and an unconditional write would replace
    // the original date and reason, most likely with "(no reason given)".
    await run('add', 'doomed');
    await run('kill', 'IDEA-1', 'the original reason');
    const provider = await fluidProviderFor(project);
    const first = await provider.getRecord('IDEA-1');

    await run('kill', 'IDEA-1');           // retry, no reason given
    const second = await provider.getRecord('IDEA-1');
    assert.equal(second.killed.reason, 'the original reason');
    assert.equal(second.killed.at, first.killed.at);
    assert.match(read(), /the original reason/);
  });

  it('records promotion as a link, not a formatted status string', async () => {
    await run('add', 'promote me');
    assert.equal(await run('promote', 'IDEA-1', 'FEAT-X'), 0);
    assert.match(read(), /\*\*Promoted to:\*\* FEAT-X/);
    const provider = await fluidProviderFor(project);
    const rec = await provider.getRecord('IDEA-1');
    assert.equal(rec.status, 'promoted');
    assert.deepEqual(rec.links, [{ type: 'promoted_to', target: 'FEAT-X' }]);
    assert.equal(rec.status_label, null, 'promotion must be a link, not a formatted status string');
  });

  it('resolves --cluster to a handle instead of storing a name that vanishes', async () => {
    await run('add', 'clustered', '--cluster', 'Umbrella A');
    const provider = await fluidProviderFor(project);
    const [cluster] = await provider.listRecords({ kind: 'cluster' });
    const idea = await provider.getRecord('IDEA-1');
    assert.equal(idea.cluster, cluster.handle, 'the raw name was stored, so the idea would vanish');
    assert.match(read(), /### Umbrella A/);
    assert.match(read(), /IDEA-1/);

    // The same name a second time reuses the cluster rather than creating a twin.
    await run('add', 'also clustered', '--cluster', 'Umbrella A');
    assert.equal((await provider.listRecords({ kind: 'cluster' })).length, 1);
  });

  it('render rebuilds the file from the records without touching them', async () => {
    await run('add', 'an idea');
    const before = read();
    writeFileSync(ideabox, '# corrupted by hand\n');
    assert.equal(await run('render'), 0);
    assert.equal(read(), before, 'render did not restore the projection');
  });

  it('reports unknown subcommands and missing arguments without writing', async () => {
    assert.equal(await run('nonsense'), 1);
    assert.equal(await run('add'), 1);
    assert.equal(existsSync(ideabox), false, 'a failed command created the ideabox anyway');
  });
});

describe('the real ideabox survives the cutover', () => {
  it('imports, renders, and loses nothing but the accepted three changes', async () => {
    const p = await provider();
    const real = readFileSync(REAL_IDEABOX, 'utf8');
    await importIdeabox(p, { markdown: real });

    const ideas = await p.listRecords({ kind: 'idea' });
    const clusters = await p.listRecords({ kind: 'cluster' });
    const rendered = renderIdeabox({ ideas, clusters });

    // The strongest statement available: the projection is a fixed point of the
    // legacy serializer, so `compose ideabox <anything>` cannot corrupt it.
    assert.equal(serializeIdeabox(parseIdeabox(rendered)), rendered);

    // Counts are derived from the file, never hard-coded. An earlier version
    // pinned "20 ideas, nextId 21" and broke the moment someone filed an idea —
    // a test that fails on ordinary use trains people to edit the test. The
    // invariant that actually matters is conservation: whatever the file holds,
    // the projection holds exactly that, with the same handles.
    const before = parseIdeabox(real);
    const parsed = parseIdeabox(rendered);
    const handles = (d) => [...d.ideas, ...d.killed].map((i) => i.id).sort();

    assert.deepEqual(handles(parsed), handles(before), 'an idea went missing or was renamed');
    assert.equal(parsed.nextId, before.nextId, 'handle numbering drifted — external citations break');
    assert.match(parsed.preamble, /\*\*Umbrella:\*\*/, 'the hand-authored convention bullet was dropped');

    // IDEA-20's content is the re-ruling that created this epic. It had no
    // `**Idea:**` field at all — both blocks were unparsed extras, so it
    // imported with an empty body and the text was destroyed on render.
    const twenty = parsed.ideas.find((i) => i.id === 'IDEA-20');
    assert.ok(twenty.description.length > 100, 'IDEA-20 imported with an empty body');
    assert.equal(twenty.discussion.length, 1, 'IDEA-20 lost its original framing');
    assert.match(twenty.discussion[0].text, /^\*\*Original framing\.\*\*/);
  });
});
