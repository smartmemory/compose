/**
 * server/ideabox-routes.js — REST API for the ideabox feature.
 *
 * COMP-PLAN-IDEA-UNIFY S3b-2: this module reads and writes FLUID RECORDS.
 *
 * Routes:
 *   GET    /api/ideabox                     — the whole ideabox, from the records
 *   POST   /api/ideabox/ideas               — capture a new idea
 *   PATCH  /api/ideabox/ideas/:id           — edit fields (priority, effort, impact, …)
 *   POST   /api/ideabox/ideas/:id/promote   — promote to a feature
 *   POST   /api/ideabox/ideas/:id/kill      — kill with a reason
 *   POST   /api/ideabox/ideas/:id/resurrect — return a killed idea to the live set
 *   POST   /api/ideabox/ideas/:id/set-aside — pause with a reason (needs workspace and revision)
 *   POST   /api/ideabox/ideas/:id/reopen    — end that pause (needs workspace and revision)
 *   POST   /api/ideabox/ideas/:id/duplicate — record it as a duplicate of the idea named in `of` (same two)
 *   POST   /api/ideabox/ideas/:id/not-duplicate — undo that (same two)
 *   POST   /api/ideabox/ideas/:id/discuss   — append to the deliberation trail
 *   DELETE /api/ideabox/ideas/:id           — not allowed (use kill)
 *
 * WHAT S3b-1 LEFT HERE AND WHY IT IS GONE
 * ---------------------------------------
 * S3b-1 cut the CLI over to the record store and closed all six mutating
 * handlers with a 409, because they rewrote `docs/product/ideabox.md` directly
 * and that file had just become generated output: an idea saved here would have
 * reported success, been overwritten by the next render, and taken the user's
 * text with it. Failing closed was the honest interim state. This slice replaces
 * it with real handlers rather than restoring the old bodies.
 *
 * EVERY MUTATION GOES THROUGH `fluid/ideabox-ops.js`, WHICH THE CLI ALSO USES.
 * Not "the same way the CLI does" — the same code. Two call sites that each had
 * to remember to run the migration gate before writing, and to re-render after,
 * would drift exactly the way `smartmemory-provider.js` drifted from
 * `local-provider.js` in S3b-1: satisfying the interface completely while
 * silently missing a guarantee.
 *
 * Responses come from `fluid/ideabox-view.js`, which projects records into the
 * shape the cockpit and the mobile app have always consumed (`id` is the handle,
 * `description` is the body, an untriaged priority is an em dash).
 */

import { run } from './roadmap-cuts.js'
import { requireSensitiveOrPaired } from './security.js'
import fs from 'node:fs'
import path from 'node:path'
import { deriveId } from '../lib/discover-workspaces.js'
import { journal, hash } from '../lib/roadmap-journal.js'

import {
  ideaboxContext,
  addDiscussion,
  killIdea,
  promoteIdea,
  previewPromotion,
  resurrectIdea,
  updateIdea,
  IdeaboxConflict,
  IdeaboxInvalid,
  IdeaboxNotFound,
  IdeaboxRenderFailed,
} from '../lib/fluid/ideabox-ops.js'
import { writeIdeaboxProjection } from '../lib/fluid/render-ideabox.js'
import { IdeaboxMigrationConflict, IdeaboxUnreadable } from '../lib/fluid/ideabox-migrate.js'
import { reviewIdea } from '../lib/fluid/idea-review.js'
import { submitIdea } from '../lib/fluid/idea-submission.js'
import { localIdeaSource } from '../lib/fluid/idea-source.js'
import { ideaboxView, toClientIdeaWith } from '../lib/fluid/ideabox-view.js'
import { relForDisplay } from '../lib/project-paths.js'

/**
 * @param {object} app              — Express app
 * @param {{ getProjectRoot, getDataDir, broadcastMessage }} deps
 */
export function attachIdeaboxRoutes(app, { getProjectRoot, broadcastMessage }) {
  /**
   * A fresh context per request, deliberately.
   *
   * The provider holds paths, not state — every handle lookup re-reads the
   * records directory and the events log — so caching one would buy nothing and
   * cost correctness the moment the project root changes underneath a long-lived
   * server, which is the case this file has always had to handle.
   */
  function context() {
    const projectRoot = getProjectRoot()
    return ideaboxContext(projectRoot, { config: loadConfig(projectRoot) ?? {}, origin: 'ui:ideabox' })
  }

  function broadcastUpdate() {
    if (broadcastMessage) {
      broadcastMessage({ type: 'ideaboxUpdated', timestamp: new Date().toISOString() })
    }
  }

  /**
   * Map an op failure onto HTTP.
   *
   * `IdeaboxRenderFailed` is deliberately NOT an error response. The record is
   * durable; only the generated markdown is stale. Both clients roll their
   * optimistic update back on any non-ok response, so reporting a failure here
   * would make a committed idea vanish from the UI and invite the user to type
   * it again — producing the duplicate the whole record store exists to prevent.
   * It is answered as a success carrying `projectionStale`, so a client that
   * wants to surface the staleness can, and one that ignores unknown fields
   * behaves correctly by default.
   */
  async function send(res, run, okStatus = 200) {
    try {
      const { body, broadcast = true } = await run()
      if (broadcast) broadcastUpdate()
      res.status(okStatus).json(body)
    } catch (err) {
      if (err instanceof IdeaboxRenderFailed) {
        // The write landed. Tell the truth about both halves.
        broadcastUpdate()
        const idea = err.record ? await safeIdea(err.record) : null
        return res.status(okStatus).json({
          ...(idea ?? {}),
          projectionStale: true,
          warning: err.message,
        })
      }
      if (err instanceof IdeaboxNotFound) return res.status(404).json({ error: err.message, code: err.code })
      if (err instanceof IdeaboxInvalid) return res.status(400).json({ error: err.message, code: err.code, field: err.field })
      if (err instanceof IdeaboxConflict) return res.status(409).json({ error: err.message, code: err.code })
      // The migration gate's two refusals. Both mean "the file on disk is in a
      // state this operation must not write over", which is a conflict, not a
      // server fault — and the client needs the code to say so.
      if (err instanceof IdeaboxMigrationConflict || err instanceof IdeaboxUnreadable) {
        return res.status(409).json({ error: err.message, code: err.code })
      }
      return res.status(500).json({ error: err.message })
    }
  }

  /** Best-effort client projection for the render-failed path, which must not
   *  fail a second time on the way out. */
  async function safeIdea(record) {
    try {
      const ctx = await context()
      return await toClientIdeaWith(ctx.provider, record)
    } catch {
      return null
    }
  }

  // Only compare the source already visible on an empty local board. A
  // caller can't supply its own IDs, archive path, or a different workspace.
  app.get('/api/ideabox/claims', async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    const stale = () => res.status(409).json({ error: 'Refresh Ideas before comparing this source.' })
    const { source } = req.query
    if (typeof source !== 'string' || !/^[a-f0-9]{64}$/.test(source) || Object.keys(req.query).length !== 1)
      return res.sendStatus(400)
    try {
      const root = getProjectRoot()
      const workspace = deriveId({ root }).id
      if (req.get('X-Compose-Workspace-Id') !== workspace) return stale()
      const read = async () => {
        if (getProjectRoot() !== root) return null
        const ctx = await context()
        if (ctx.provider.name() !== 'local') return null
        const view = await ideaboxView(ctx.provider)
        return localIdeaSource(ctx, view)
      }
      const ideaReview = await read()
      if (ideaReview?.revision !== source) return stale()
      const comparison = await run({ root, ideaReview })
      if (comparison.workspace !== workspace || (await read())?.revision !== source ||
          getProjectRoot() !== root || deriveId({ root }).id !== workspace) return stale()
      return res.json({ ...comparison, at: new Date().toISOString() })
    } catch {
      return res.status(503).json({ error: 'Unable to compare the source with this roadmap.' })
    }
  })

  // Records alone populate the board. A separate review of source headings
  // is available before first import for an empty local store. Never use
  // a machine's projection to infer the state of a shared provider.
  app.get('/api/ideabox', async (_req, res) => {
    try {
      const ctx = await context()
      const view = await ideaboxView(ctx.provider)
      const workspace = deriveId({ root: ctx.cwd }).id
      const portfolio = fs.existsSync(path.join(ctx.cwd, '.compose', 'roadmap-portfolio.json'))
      // Never infer an old promotion's project from today's enrollment or a matching short code.
      const promoted = [...view.ideas, ...view.killed].filter(idea => idea.promotedTo)
      if (portfolio && promoted.length) {
        try {
          const events = new Map(journal(ctx.cwd).events.map(event => [event.request, event]))
          for (const idea of promoted) {
            const event = events.get('ideabox-' + hash(idea.id))
            if (event?.workspace === workspace && event.code === idea.promotedTo)
              idea.promotedProject = event.project
          }
        } catch {
          // A missing receipt must not block the entire idea list.
        }
      }
      const sourceReview = localIdeaSource(ctx, view)
      res.json({ ...view, roadmap: { workspace, portfolio }, ...(sourceReview && { sourceReview }) })
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })

  function checkWorkspace(req, ctx) {
    const header = req.get('X-Compose-Workspace-Id')
    if (header && header !== deriveId({ root: ctx.cwd }).id) throw new IdeaboxConflict('Workspace changed.')
  }

  // POST /api/ideabox/ideas
  app.post('/api/ideabox/ideas', async (req, res) => {
    await send(res, async () => {
      const ctx = await context()
      checkWorkspace(req, ctx)
      const body = await submitIdea(ctx, req.body || {}, { allowLegacy: true })
      return { body, broadcast: !body.replayed }
    }, 201)
  })

  // PATCH /api/ideabox/ideas/:id
  app.patch('/api/ideabox/ideas/:id', async (req, res) => {
    await send(res, async () => {
      const ctx = await context()
      checkWorkspace(req, ctx)
      const { workspace, revision, ...fields } = req.body || {}
      if (revision !== undefined || workspace !== undefined) {
        const body = await reviewIdea(ctx, { action: 'edit', id: req.params.id, workspace, revision, fields })
        return { body }
      }
      const { record } = await updateIdea(ctx, req.params.id, fields)
      return { body: await toClientIdeaWith(ctx.provider, record) }
    })
  })

  function guardPromotion(req,res,next) {
    const root=getProjectRoot()
    if(!fs.existsSync(path.join(root,'.compose','roadmap-portfolio.json')))return next()
    if(!req.workspace || req.workspace.root!==root || req.get('X-Compose-Workspace-Id')!==req.workspace.id)
      return res.status(409).json({error:'Verify workspace before promoting'})
    // A paired phone may change the project everywhere else on this page, so also here. A phone that is not paired stays out.
    return requireSensitiveOrPaired(req,res,next)
  }

  app.post('/api/ideabox/ideas/:id/promote/preview', guardPromotion, async (req, res) => {
    await send(res, async () => ({
      body: await previewPromotion(await context(), req.params.id, req.body?.featureCode),
      broadcast: false,
    }))
  })

  app.post('/api/ideabox/ideas/:id/promote', guardPromotion, async (req, res) => {
    await send(res, async () => {
      const ctx = await context()
      const { record, featureCode, featurePath, planning, warning } = await promoteIdea(
        ctx, req.params.id, req.body?.featureCode, req.body?.digest
      )
      // `featureCode` and `featurePath` are a promotion-specific envelope around
      // the idea, not fields of it. The mobile client reads `result.featureCode`
      // to name what it just created, and it matters most in exactly the case
      // where the client did not supply one and the server derived it.
      return {
        body: {
          ...(await toClientIdeaWith(ctx.provider, record)),
          featureCode,
          ...(planning ? { planning } : {}),
          ...(warning && { warning }),
          featurePath: relForDisplay(ctx.cwd, featurePath),
        },
      }
    })
  })

  for (const action of ['kill', 'resurrect']) {
    app.post('/api/ideabox/ideas/:id/' + action, async (req, res) => {
      await send(res, async () => {
        const ctx = await context()
        checkWorkspace(req, ctx)
        const args = req.body ?? {}
        const id = req.params.id
        if (args.workspace !== undefined || args.revision !== undefined) {
          const { workspace, revision, ...extra } = args
          if (Object.keys(extra).some(key => action !== 'kill' || key !== 'reason'))
            throw new IdeaboxInvalid('Unexpected lifecycle fields.', 'action')
          const body = await reviewIdea(ctx, { action, id, workspace, revision, ...extra })
          return { body }
        }
        const { record } = action === 'kill' ? await killIdea(ctx, id, args.reason) : await resurrectIdea(ctx, id)
        return { body: await toClientIdeaWith(ctx.provider, record) }
      })
    })
  }

  // Newer changes have no unversioned form: each names the workspace and the
  // revision that was on screen, and nothing else than its own fields.
  for (const action of ['set-aside', 'reopen', 'duplicate', 'not-duplicate']) {
    app.post('/api/ideabox/ideas/:id/' + action, async (req, res) => {
      await send(res, async () => {
        const ctx = await context()
        checkWorkspace(req, ctx)
        const args = req.body ?? {}
        if (args.action !== undefined || args.id !== undefined) throw new IdeaboxInvalid('Unexpected fields.', 'action')
        return { body: await reviewIdea(ctx, { ...args, action, id: req.params.id }) }
      })
    })
  }

  // POST /api/ideabox/ideas/:id/discuss
  app.post('/api/ideabox/ideas/:id/discuss', async (req, res) => {
    const { author, text } = req.body || {}
    if (!author) return res.status(400).json({ error: 'author is required' })
    await send(res, async () => {
      const ctx = await context()
      checkWorkspace(req, ctx)
      if (req.body.requestKey !== undefined || req.body.workspace !== undefined) {
        const body = await reviewIdea(ctx, { ...req.body, action: 'discuss', id: req.params.id })
        return { body, broadcast: !body.replayed }
      }
      const { record } = await addDiscussion(ctx, req.params.id, { author, text })
      return { body: await toClientIdeaWith(ctx.provider, record) }
    }, 201)
  })

  // POST /api/ideabox/render — rebuild the projection from the records (the
  // repair for a landed-unrendered write: the durable record is fine, only the
  // generated file is stale). The HTTP twin of `compose ideabox render`;
  // touches no record. (FOH-6 S4 — the colleague panel's repair affordance.)
  app.post('/api/ideabox/render', async (_req, res) => {
    await send(res, async () => {
      const ctx = await context()
      // The migration gate is no longer applied here: it lives inside
      // `writeIdeaboxProjection`, which every projection write goes through.
      // This route reached that writer without a guard once already.
      await writeIdeaboxProjection(ctx.provider, ctx.ideaboxPath)
      return { body: { ok: true } }
    })
  })

  // DELETE /api/ideabox/ideas/:id — not allowed
  app.delete('/api/ideabox/ideas/:id', (_req, res) => {
    res.status(405).json({ error: 'Deletion not allowed. Use POST /api/ideabox/ideas/:id/kill instead.' })
  })
}

// ---------------------------------------------------------------------------
// Internal: load compose.json config
// ---------------------------------------------------------------------------

export function loadConfig(projectRoot) {
  const configPath = path.join(projectRoot, '.compose', 'compose.json')
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf-8'))
  } catch {
    return null
  }
}
