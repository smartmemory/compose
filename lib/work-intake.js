// A filing records intent. It cannot assign a participant, write a roadmap
// feature, grant an approval or apply an edit to the relationship graph.
import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { isFeatureCode } from './feature-code.js'
import { commandKind, digest, fingerprint, validateIntakeDraft } from './work-contracts.js'
import { activeStops, isControl } from './work-execution-stops.js'

const normalize=value=>value.trim().replace(/\s+/gu,' ').toLowerCase()

// Project-scoped events only. Keep the original filing through subsequent
// assignments. A historical relationship observation alone is not a filing.
function records(events) {
  const index=new Map()
  for (const {command,view,detail} of events) {
    const {context,change}=command
    const work=context.subject.work
    if (change.op==='file_work') index.set(work,{work,request:context.request,intake:change})
    if (view) {
      if (!index.has(work)) index.set(work,{work,request:view.request})
      index.get(work).view=view
    }
    if (index.has(work) && ['apply','reverse'].includes(change.op) &&
        detail.proposal.edits.some(edit=>[edit.value,edit.previous].some(edge=>['contributes','standalone'].includes(edge?.kind)))) {
      index.get(work).approvedFeatures=detail.after.filter(edge=>edge.kind==='contributes').map(edge=>edge.target.feature)
    }
  }
  return index
}

function summary({work,request,intake,view,approvedFeatures}) {
  return {work,request,description:intake?.description??view.title,module:intake?.module??null,
    state:view?.state??'filed',features:approvedFeatures??intake?.features.map(f=>f.code)??[]}
}

export function workItems(events) {
  return [...records(events).values()].map(summary)
}

export function searchWork(events,query) {
  if (typeof query!=='string'||!query.trim()) throw Error('Search text required')
  const term=normalize(query)
  const matches=[]
  for (const row of records(events).values()) {
    const item=summary(row)
    if ([item.work,item.request,item.description,item.module,row.intake?.deliverable,...item.features]
      .some(value=>value && normalize(value).includes(term))) matches.push(item)
  }
  return {matches:matches.slice(0,50),total:matches.length}
}

// Compare complete intent, independent of item order and cosmetic wording.
// Keep separate features, briefs and deliverables independently fileable.
function intentKey(change) {
  const {module,description,deliverable,features,standaloneReason,input,criteria,dependencies}=change
  return fingerprint({module,description:normalize(description),deliverable:normalize(deliverable),
    features:features.map(ref=>fingerprint([ref.module,ref.code])).sort(),
    standaloneReason:standaloneReason && normalize(standaloneReason),input,
    criteria:criteria.map(normalize).sort(),dependencies:[...dependencies].sort()})
}

// Look up exact codes only in the bound project's registered catalogs. An
// explicitly null module denotes the project catalog. No paths from the caller.
function candidates(ref,policy) {
  // Existing catalogs include numeric versions. Check only the shape with
  // numeric separators removed. The lookup and read-back use the exact ID.
  if (!isFeatureCode(ref.code.replace(/(?<=\d)\.(?=\d)/g,''))) throw Error('Invalid feature code')
  const canonical=policy.canonicalFeature?.(ref)
  if (canonical) return canonical
  const matches=[]
  for (const entry of policy.scope.entries) {
    if (entry.project!==policy.project || (ref.module!==undefined && ref.module!==entry.module)) continue
    if (entry.conflict) throw Error('Conflicting feature catalog registration')
    if (!entry.featuresPath) continue
    const folder=join(entry.featuresPath,ref.code)
    const file=join(folder,'feature.json')
    const meta=lstatSync(folder,{throwIfNoEntry:false})
    if (!meta) continue
    if (!meta.isDirectory() || realpathSync.native(folder)!==folder) throw Error('Invalid feature catalog folder')
    const info=lstatSync(file,{throwIfNoEntry:false})
    if (!info) continue
    if (!info.isFile() || info.size>16777216) throw Error('Invalid feature catalog record')
    const bytes=readFileSync(file)
    let data
    try { data=JSON.parse(bytes) } catch { throw Error('Unreadable feature catalog record') }
    if (data?.code!==ref.code) throw Error('Feature code mismatch')
    matches.push({code:ref.code,module:entry.module,sha256:digest(bytes)})
  }
  return matches
}

// Work can be stopped before it is filed. A stop and its clearance are the only rows a
// first filing may follow, and only once no stop is active. They stay in its history.
const rowsOf=(work,events)=>events.filter(event=>event.receipt.subject.work===work)
const firstVersion=(work,events)=>rowsOf(work,events).filter(row=>isControl(row.command.change)).length

function resolveDraft(draft,events,p) {
  validateIntakeDraft(draft)
  if (!p.participants[p.actor]?.roles.includes('file')) throw Error('Filing role required')
  const {description,deliverable,criteria,dependencies=[],features=[],standaloneReason}=draft
  if (features.length && standaloneReason) throw Error('Choose features or standalone work')
  if (dependencies.includes(draft.work)) throw Error('Work cannot depend on itself')
  const locator=typeof draft.input==='string'?draft.input:draft.input?.locator
  const folder=draft.folder??'.'
  const base=p.scopeFor(folder,true)
  const scope=locator?p.scopeFor(locator):base
  if ((base.module && base.module!==scope.module) || (draft.module!==undefined && draft.module!==scope.module) ||
      (draft.project!==undefined && draft.project!==scope.project)) throw Error('Project or module mismatch')
  const input=locator?p.evidence(locator):undefined
  if (typeof draft.input==='object' && draft.input.sha256!==input.sha256) throw Error('Input digest changed')
  const index=records(events)
  const missing=['work','deliverable','criteria'].filter(key=>draft[key]===undefined)
  if (!features.length && !standaloneReason) missing.push('features or standaloneReason')
  const issues=[], resolved=[]
  for (const ref of features) {
    const found=candidates(ref,p)
    if (found.length===1) resolved.push(found[0])
    else issues.push({field:'features',code:ref.code,reason:found.length?'ambiguous':'unknown',candidates:found})
  }
  for (const work of dependencies) {
    if (!index.has(work)) issues.push({field:'dependencies',work,reason:'unknown'})
  }
  const sameWork=index.get(draft.work)
  if (sameWork && draft.request!==undefined && draft.request!==sameWork.request)
    throw Error('Work and request ID conflict')
  const prelude=rowsOf(draft.work,events)
  if (!sameWork && prelude.some(row=>!isControl(row.command.change)))
    issues.push({field:'work',work:draft.work,reason:'existing relationships'})
  if (!sameWork && activeStops(prelude).length) issues.push({field:'work',work:draft.work,reason:'active stop'})
  const prior=sameWork ?? [...index.values()].find(row=>row.request===draft.request)
  const result={description,scope,missing,issues,command:null}
  if (prior) return {...result,existing:summary(prior)}
  if (missing.length || issues.length) return result
  const change={op:'file_work',schemaVersion:1,policyRevision:p.policyRevision,description,deliverable,criteria,
    folder,module:scope.module,features:resolved,dependencies,...(standaloneReason?{standaloneReason}:{}),...(input?{input}:{})}
  const intent=intentKey(change)
  const duplicate=[...index.values()].find(row=>row.intake && intentKey(row.intake)===intent)
  return duplicate?{...result,existing:summary(duplicate)}:{...result,change}
}

export function prepareIntake(draft,events,p) {
  const {change,...result}=resolveDraft(draft,events,p)
  if (!change) return result
  const subject={workspace:p.workspace,project:p.project,work:draft.work}
  const context={subject,actor:p.actor,request:draft.request??randomUUID(),
    baseVersion:firstVersion(draft.work,events),idempotencyKey:randomUUID()}
  const command={context,change}
  commandKind(command)
  return {...result,command,previewDigest:fingerprint(command)}
}

// Reconstruct the draft under the writer lock. Even a freshly computed preview
// digest cannot authorize a client-provided catalog revision, role or scope.
export function decideIntake({context,change},events,p) {
  const {op,schemaVersion,policyRevision,features,...fields}=change
  const draft={...fields,mode:'intake',work:context.subject.work,request:context.request,
    features:features.map(({code,module})=>({code,module}))}
  const result=resolveDraft(draft,events,p)
  if (result.existing || context.baseVersion!==firstVersion(draft.work,events)) throw Error('Duplicate work or request')
  if (!result.change || fingerprint(result.change)!==fingerprint(change))
    throw Error('Feature catalog, dependency, scope or policy changed. Prepare again.')
  return {view:null,detail:{intake:change}}
}
