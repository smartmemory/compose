// One private workspace journal. One line commits a command, state, receipt and
// pending delivery atomically with respect to cooperating writers. A partial
// final line or damaged chain blocks new decisions.
import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { hostname } from 'node:os'
import { randomUUID } from 'node:crypto'
import { acquireDirLockSync } from './dir-lock.js'
import { fingerprint } from './work-contracts.js'
import { checkOperation, replayState } from './work-execution-records.js'

export function workJournal(root) {
  const dir = join(root,'.compose','data','work-control')
  const journal = join(dir,'events.jsonl')
  const lock = join(dir,'writer.lock')
  const read = () => readEvents(journal)
  let held = null
  return {
    journal,read,
    locked(fn) {
      mkdirSync(dir,{recursive:true,mode:0o700})
      const token = JSON.stringify({host:hostname(),pid:process.pid,id:randomUUID()})
      const release = acquireDirLockSync(lock,{owner:token,isStale:owner=>staleOwner(lock,owner)})
      held = token
      try { return fn(read()) } finally { held = null; release() }
    },
    append(events, body) {
      const record = {...body,previous:events.at(-1)?.checksum ?? null}
      const checksum = fingerprint(record)
      // A writer that lost the lock, or whose snapshot moved, must not append a stale row.
      confirmWriter(lock,held,journal,events)
      // Validate the new row against the same replay rules before it can reach disk.
      try { verify([...events,{...record,checksum}],{appending:true}) }
      catch (err) { throw Error('Rejected journal row: '+(err.cause?.message ?? err.message),{cause:err}) }
      appendFileSync(journal,JSON.stringify({...record,checksum})+'\n',{mode:0o600,flush:true})
      return checksum
    },
    savePreview(command,detail) {
      const path = previewPath(dir,detail.previewDigest)
      const value = {command,detail}
      // An interrupted write left no usable JSON behind: nothing can cite it, so replace it.
      if (existsSync(path) && !unfinished(path)) {
        if (fingerprint(this.readPreview(detail.previewDigest).detail)!==fingerprint(detail)) throw Error('Preview collision')
        return
      }
      writeWhole(path,JSON.stringify({...value,checksum:fingerprint(value)}))
    },
    readPreview(key) {
      const path = previewPath(dir,key)
      if (!existsSync(path)) throw Error('Missing preview')
      const {checksum,...body} = JSON.parse(readFileSync(path,'utf8'))
      if (checksum!==fingerprint(body) || body.detail.previewDigest!==key) throw Error('Corrupt preview')
      return body
    }
  }
}

// ---------------------------------------------------------------- whole files
/** Under the writer lock: the final name only ever holds complete, flushed bytes. */
export function writeWhole(path,bytes) {
  const temp=path+'.tmp'
  rmSync(temp,{force:true})
  try {
    writeFileSync(temp,bytes,{flag:'wx',mode:0o600,flush:true})
    renameSync(temp,path)
  } finally { rmSync(temp,{force:true}) }
}

function unfinished(path) {
  try { JSON.parse(readFileSync(path,'utf8')); return false }
  catch (err) { if (err instanceof SyntaxError) return true; throw err }
}

// ---------------------------------------------------------------- lock ownership
const LOCK_STALE_MS = 20000

// A holder on this host is stale only when its process is gone, so a paused live
// owner (SIGSTOP, a long GC, a debugger) keeps the lock. A holder on another host,
// or a token this code did not write, keeps the shared lock's mtime rule.
function staleOwner(lock,owner) {
  let parsed
  try { parsed=JSON.parse(owner) } catch { parsed=null }
  if (parsed?.host===hostname() && Number.isInteger(parsed.pid)) return !alive(parsed.pid)
  try { return Date.now()-statSync(lock).mtimeMs>LOCK_STALE_MS } catch { return false }
}

function alive(pid) {
  try { process.kill(pid,0); return true }
  catch (err) { return err.code==='EPERM' }
}

// Right before the append: the lock token is still ours and the file still ends
// at the row this writer validated against.
function confirmWriter(lock,held,journal,events) {
  let owner=null
  try { owner=readFileSync(join(lock,'owner'),'utf8') } catch { /* gone: not ours */ }
  if (!held || owner!==held) throw Error('Lost the work journal lock. Nothing was written. Reconcile by original key.')
  let text=''
  try { text=readFileSync(journal,'utf8') } catch (err) { if (err.code!=='ENOENT') throw err }
  if (text && !text.endsWith('\n')) throw Error('Corrupt work journal: unfinished record')
  const lines=text ? text.slice(0,-1).split('\n') : []
  const tail=lines.length ? JSON.parse(lines.at(-1)).checksum : null
  if (lines.length!==events.length || tail!==(events.at(-1)?.checksum ?? null))
    throw Error('Work journal moved under the writer. Nothing was written. Retry.')
}

function previewPath(dir,key) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid preview digest')
  return join(dir,'preview-'+key+'.json')
}

function readEvents(file) {
  let text
  try { text=readFileSync(file,'utf8') }
  catch (err) { if (err.code==='ENOENT') return []; throw err }
  // A damaged tail is reported, never trimmed: the file is left exactly as found.
  if (!text.endsWith('\n')) throw Error('Corrupt work journal: unfinished record')
  let index=0
  try { return verify(text.slice(0,-1).split('\n').map(line=>(index++,JSON.parse(line)))) }
  catch (err) { throw err.message.startsWith('Corrupt work journal') ? err : Error('Corrupt work journal at record '+index,{cause:err}) }
}

// Legacy rows replay unchanged. Execution and service rows also project and
// validate their wire record and their bindings to issued attempts.
function verify(rows,{appending=false}={}) {
  const versions=new Map(), state=replayState()
  rows.forEach((entry,index)=>{
    try {
      const {checksum,...record}=entry
      const {command,receipt}=record
      checkOperation(record)
      const key=fingerprint(command.context.subject)
      const version=(versions.get(key) || 0)+1
      if (checksum!==fingerprint(record) || fingerprint(receipt.subject)!==key ||
          record.previous!==(rows[index-1]?.checksum ?? null) || receipt.version!==version ||
          command.context.baseVersion!==version-1) throw Error('invalid event')
      state.admit(record,{fresh:appending && index===rows.length-1})
      versions.set(key,version)
    } catch (err) {
      throw Error('Corrupt work journal at record '+(index+1),{cause:err})
    }
  })
  return rows
}
