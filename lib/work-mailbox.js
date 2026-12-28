// Local review transport. The operator provisions a separate private directory
// per recipient and route. Only data crosses this boundary, never a shell command.
import { closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, openSync, readFileSync,
  readdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fingerprint } from './work-contracts.js'

export function mailbox(path) {
  if (!isAbsolute(path) || realpathSync.native(path)!==path || !lstatSync(path).isDirectory())
    throw Error('Review mailbox must be a canonical directory')
  return path
}

export function readPacket(dir,name,privateKey=false) {
  const fd=openSync(join(dir,name),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try {
    const file=fstatSync(fd)
    if (!file.isFile() || file.size>4194304) throw Error('Invalid review packet')
    if (privateKey && ((file.mode&0o077) || file.uid!==process.getuid() || file.nlink!==1))
      throw Error('Reviewer key requires private access')
    const text=readFileSync(fd,'utf8')
    return privateKey?text:JSON.parse(text)
  } finally {closeSync(fd)}
}

// Never replace an existing receipt or expose partially written JSON.
export function publish(dir,name,value) {
  const path=join(dir,name)
  if (!lstatSync(path,{throwIfNoEntry:false})) {
    const temp=join(dir,'.pending-'+randomUUID())
    const text=JSON.stringify(value)
    if (Buffer.byteLength(text)>4194304) throw Error('Review packet too large')
    try {
      writeFileSync(temp,text,{flag:'wx',mode:0o600,flush:true})
      try { linkSync(temp,path) } catch (error) { if (error.code!=='EEXIST') throw error }
      const fd=openSync(dir,'r')
      try {fsyncSync(fd)} finally {closeSync(fd)}
    } finally {try {unlinkSync(temp)} catch (error) {if (error.code!=='ENOENT') throw error}}
  }
  if (fingerprint(readPacket(dir,name))!==fingerprint(value)) throw Error('Conflicting review packet')
}

export function deliveryId({subject,attempt,request,participant,routeRevision}) {
  return fingerprint({subject,attempt,request,participant,routeRevision})
}

export function packets(dir,kind) {
  const pattern=new RegExp('^'+kind+'-([a-f0-9]{64})\\.json$')
  return readdirSync(dir).flatMap(name=>name.match(pattern)?.slice(1)??[])
}
