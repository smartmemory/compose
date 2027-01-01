import { randomUUID } from 'node:crypto'
import { filingProject, workspace } from './filing-project.js'
import { roadmapService } from '../../lib/roadmap-service.js'

export function replanProject(t) {
  const p = filingProject(t)
  const policy = structuredClone(p.policy)
  for (const project of Object.values(policy.projects)) project.replan = { approve: true }
  const authorize = value => { process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify(value) }
  authorize(policy)
  const review = (project = 'app', code = 'SHOW-1', targetProject = 'app') => ({
    workspace, project, code, operation: 'approve-revision', request: randomUUID(),
    reason: 'Keep completed work and check the next handoff', values: { targetProject },
  })
  const prepare = cmd => {
    const { digest, scope } = p.preview(cmd)
    return { ...cmd, digest, scope }
  }
  const apply = body => roadmapService(p.root, 'apply', body)
  const history = (cmd, version) => p.preview({
    workspace, project:cmd.project, code:cmd.code, operation:'plan-history',
    values: { targetProject: cmd.values.targetProject, ...(version && {version}) },
  })
  return { ...p, review, prepare, apply, history, authorize, policy }
}
