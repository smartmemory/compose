// Shared setup for the review-finding reproductions (test/replan-cases-*.test.js). Disposable fixtures only.
import { readFileSync, existsSync } from 'node:fs'
import { replanProject } from './replan-project.js'
import { planFile, readPlan } from '../../lib/work-plan.js'

export const needs = (...codes) => ({ links: codes.map(to_code => ({ kind: 'depends_on', to_code })) })
export function cases(t) {
  const p = replanProject(t)
  const approve = (code, project = 'app', target = 'app') => p.apply(p.prepare(p.review(project, code, target)))
  const look = (code, project = 'app', target = 'app') => p.preview(p.review(project, code, target))
  const row = (preview, work, project = 'app') => preview.items.find(i => i.work.work === work && i.work.project === project)
  const states = planId => Object.fromEntries(readPlan(p.root, planId).steps.map(s => [s.step, s.state]))
  const bytes = planId => existsSync(planFile(p.root, planId)) ? readFileSync(planFile(p.root, planId), 'utf8') : null
  return { ...p, approve, look, row, states, bytes }
}
