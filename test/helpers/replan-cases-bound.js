// A real bound start (fixture launcher, disposable root) inside the two-project replan fixture.
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { filingProject, workspace } from './filing-project.js'
import { host, prepare } from './launch-executor.js'
import { startBound } from '../../lib/launch-executor.js'
import { roadmapService } from '../../lib/roadmap-service.js'

export function boundProject(t) {
  // The fixture launcher only runs below a test_launch_executor_ folder.
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'test_launch_executor_')))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const ws = join(temp, 'ws')
  mkdirSync(join(ws, '.compose'), { recursive: true })
  writeFileSync(join(ws, '.compose/compose.json'), '{}')
  const p = filingProject(t, { ws })
  const policy = structuredClone(p.policy)
  for (const project of Object.values(policy.projects)) project.replan = { approve: true }
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify(policy)
  const review = (project, code) => ({ workspace, project, code, operation: 'approve-revision',
    request: randomUUID(), reason: 'Check the next handoff', values: { targetProject: project } })
  const look = (project, code) => p.preview(review(project, code))
  const apply = (project, code) => {
    const cmd = review(project, code), { digest, scope } = p.preview(cmd)
    return roadmapService(p.root, 'apply', { ...cmd, digest, scope })
  }
  return { ...p, look, apply }
}

// Start `project:work` through startBound; `feature` is how the start's summary names it.
export async function boundStart(p, { project, work, feature, mode = 'reserved' }) {
  const { cfg } = host(p.root)
  for (const dir of [cfg.scriptsDir, cfg.unitsDir, cfg.queuesDir]) mkdirSync(dir, { recursive: true })
  for (const name of ['detach_job.py', 'wave_plan.py'])
    copyFileSync(new URL('../fixtures/launch-executor.py', import.meta.url), join(cfg.scriptsDir, name))
  const input = prepare(p.root)
  const subject = { workspace, project, work }
  Object.assign(input.binding, { subject, target: subject })
  Object.assign(input.summary, { workspace, feature })
  const adapter = { ...host(p.root, mode), canRead: () => true }
  return startBound(p.root, input, adapter)
}
