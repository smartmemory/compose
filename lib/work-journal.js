// One private workspace journal. One line commits a command, state, receipt and
// pending delivery atomically with respect to cooperating writers. A partial
// final line or damaged chain blocks new decisions.
import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { acquireDirLockSync } from './dir-lock.js'
import { commandKind, fingerprint, validReceipt } from './work-contracts.js'

export function workJournal(root) {
  const dir = join(root,'.compose','data','work-control')
  const journal = join(dir,'events.jsonl')
  const read = () => readEvents(journal)
  return {
    journal,read,
    locked(fn) {
      mkdirSync(dir,{recursive:true,mode:0o700})
      const release = acquireDirLockSync(join(dir,'writer.lock'))
      try { return fn(read()) } finally { release() }
    },
    append(events, body) {
      const record = {...body,previous:events.at(-1)?.checksum ?? null}
      const checksum = fingerprint(record)
      appendFileSync(journal,JSON.stringify({...record,checksum})+'\n',{mode:0o600,flush:true})
      return checksum
    },
    savePreview(command,detail) {
      const path = previewPath(dir,detail.previewDigest)
      const value = {command,detail}
      if (existsSync(path)) {
        if (fingerprint(this.readPreview(detail.previewDigest).detail)!==fingerprint(detail)) throw Error('Preview collision')
        return
      }
      writeFileSync(path,JSON.stringify({...value,checksum:fingerprint(value)}),{flag:'wx',mode:0o600,flush:true})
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

function previewPath(dir,key) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid preview digest')
  return join(dir,'preview-'+key+'.json')
}

function readEvents(file) {
  let text
  try { text=readFileSync(file,'utf8') }
  catch (err) { if (err.code==='ENOENT') return []; throw err }
  if (!text.endsWith('\n')) throw Error('Corrupt work journal: unfinished record')
  const events=[], versions=new Map()
  for (const line of text.slice(0,-1).split('\n')) {
    try {
      const entry=JSON.parse(line)
      const {checksum,...record}=entry
      const {command,receipt}=record
      commandKind(command)
      const key=fingerprint(command.context.subject)
      const version=(versions.get(key) || 0)+1
      if (!validReceipt(receipt) || checksum!==fingerprint(record) ||
          receipt.operationDigest!==fingerprint(command) || fingerprint(receipt.subject)!==key ||
          record.previous!==(events.at(-1)?.checksum ?? null) || receipt.version!==version ||
          command.context.baseVersion!==version-1) throw Error('invalid event')
      versions.set(key,version)
      events.push(entry)
    } catch (err) {
      throw Error('Corrupt work journal at record '+(events.length+1),{cause:err})
    }
  }
  return events
}
