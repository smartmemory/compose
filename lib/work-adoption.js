// Historical imports are evidence only. The exporter stores units from many
// projects side by side. A storage folder never establishes project association.
import { readFileSync, realpathSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { digest, fingerprint, validateObservationBatch } from './work-contracts.js'
import { resolveWorkScope } from './work-scope.js'

export function adoptObservations(batch,{scope,sourceRoot,workspace}) {
  validateObservationBatch(batch)
  const proposals=[],unresolved=[],index=new Map()
  const storage=realpathSync(sourceRoot)
  for (const [i,row] of batch.observations.entries()) {
    try {
      if (row.workspace!==workspace) throw Error('Workspace mismatch')
      if (!row.jobMark || !row.attempt) throw Error('Missing attempt evidence')
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(row.unit)) throw Error('Invalid unit')
      if (!row.source.locator.startsWith('units/'+row.unit+'/')) throw Error('Unbound source')
      verifySource(storage,row.source)
      if (!index.has(row.unit)) index.set(row.unit, jobs(storage,row.unit))
      const match=index.get(row.unit).filter(j=>j.mark===row.jobMark)
      if (match.length!==1 || match[0].label!==row.attempt) throw Error('Ambiguous or missing launch')
      const {cwd,proof}=match[0]
      if (typeof cwd!=='string'||!cwd.startsWith('/')) throw Error('No job folder')
      const folder=realpathSync.native(cwd)
      if (folder===storage || folder.startsWith(storage+sep)) throw Error('Shared storage')
      const association=resolveWorkScope(scope,{folder,project:row.project ?? undefined})
      if (association.status!=='resolved') throw Error(association.reason)
      if (!association.module && association.relativePath==='.') throw Error('Project root alone is insufficient for historical work')
      proposals.push({index:i,key:fingerprint(row),project:association.project,module:association.module,
        relativePath:association.relativePath,jobMark:row.jobMark,proof,reason:'Matched job mark and configured working folder'})
    } catch (err) {
      unresolved.push({index:i,reason:err.code?'Source unavailable':err.message})
    }
  }
  return {readOnly:true,proposals,unresolved}
}

// Scoped, independently reviewed mappings only. Never discard another conflict.
export function mapObservations(batch,p) {
  validateObservationBatch(batch)
  const observations=batch.observations.map(row=>{
    if (row.workspace!==p.workspace) throw Error('Foreign workspace')
    if (row.project && row.project!==p.project) throw Error('Foreign project')
    const mapping=p.mappings?.[fingerprint(row)]
    if (!mapping || row.project || mapping.project!==p.project || !mapping.reason?.trim() ||
        !row.attempt || !row.jobMark || mapping.jobMark!==row.jobMark ||
        ['unfiled','units-folder'].includes(row.lane)) return row
    if (row.unresolvedReason && !/^project:[^;]+$/i.test(row.unresolvedReason)) return row
    try {
      const source=realpathSync(p.sourceRoot??p.root)
      verifySource(source,row.source)
      if (mapping.proof) {
        verifySource(source,mapping.proof)
        if (!p.scope) throw Error('Folder registry required')
        const {proposals}=adoptObservations({observations:[row]},p)
        if (!proposals.length || proposals[0].project!==mapping.project ||
          proposals[0].module!==mapping.module || proposals[0].proof.sha256!==mapping.proof.sha256)
          throw Error('Folder assignment drift')
      }
      return {...row,project:mapping.project,unresolvedReason:null}
    } catch { return {...row,unresolvedReason:'Source changed or mapping unavailable'} }
  })
  return {observations}
}

function readWithin(root,name) {
  const path=resolve(root,name)
  if (!path.startsWith(root+sep)||realpathSync(path)!==path||!statSync(path).isFile()) throw Error('Invalid evidence path')
  return readFileSync(path)
}

function verifySource(root,{locator,sha256}) {
  const name=locator.split('#/')[0].replace(/:\d+$/,'')
  if (digest(readWithin(root,name))!==sha256) throw Error('Source changed')
}

function jobs(root,unit) {
  const folder=join(root,'units',unit)
  if (realpathSync(folder)!==folder) throw Error('Invalid unit directory')
  return readdirSync(folder).filter(f=>f.endsWith('.job.json')).map(f=>{
    const locator=join('units',unit,f)
    const raw=readWithin(root,locator)
    const {cwd,mark,label,compose_attempt}=JSON.parse(raw)
    return {cwd,mark,label:compose_attempt || label || f.slice(0,-9),proof:{locator,sha256:digest(raw)}}
  })
}
