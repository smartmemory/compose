// Trusted host inputs only. A Cadence forecast, a green command or an unverified
// status is insufficient to admit a consumer of an earlier result.
import { z } from 'zod'
import { digest, fingerprint } from './work-contracts.js'
import { same } from './replan-record.js'

const text = z.string().regex(/\S/)
const count = z.number().int().safe().nonnegative()
const points = z.number().min(0).max(100)
const date = z.string().datetime({offset:true})
const seatSchema = z.object({
  state:z.literal('reserved'), online:z.literal(true), machine:text, account:text, providerAccount:text, worker:text,
  subject:z.object({workspace:text,project:text,work:text}).strict(),
  attempt:z.object({assignment:text,revision:count.positive(),attempt:text}).strict(),
  unit:text, lane:text, model:text, reservation:text,
  evaluatedAt:date, nextEvaluationAt:date, expiresAt:date, slots:count.positive(), used:count, requested:count.positive(),
  quota:z.object({remaining:points,manualReserve:points,nextCharge:points}).strict(),
}).strict()

// The host supplies the actual seat under its own lock. "used" excludes this reservation
// and includes other starts already granted in this same reading.
export function checkSeat(record,host,grant,entry) {
  const result = seatSchema.safeParse(record)
  if (!result.success) throw Error('No confirmed capacity reservation or quota reading')
  const seat = result.data
  const {reservation,machine,evaluatedAt,quota,requested,slots,used} = seat
  const now = Date.now()
  const expires = Math.min(Date.parse(seat.expiresAt),Date.parse(seat.nextEvaluationAt))
  if (Date.parse(evaluatedAt)>now || now>=expires) throw Error('Reservation expired or reading not current')
  if (machine!==host.machine || seat.account!==host.account || seat.providerAccount!==host.providerAccount ||
      requested!==host.requested || used+requested>slots || seat.unit!==entry.id || seat.model!==entry.model ||
      seat.lane!==entry.lane || seat.lane!==grant.lane || seat.worker!==grant.participant ||
      !same(seat.subject,grant.subject) || !same(seat.attempt,grant.attempt))
    throw Error('Capacity reservation no longer matches this assignment')
  const {remaining,nextCharge,manualReserve} = quota
  const afterNext = remaining-nextCharge
  if (remaining<=manualReserve || afterNext<manualReserve)
    throw Error('Quota reserve limits new starts before the next reading')
  const proof = {locator:'cadence/'+reservation,sha256:fingerprint(seat)}
  const admission = {reservation,machine,evaluatedAt,expiresAt:new Date(expires).toISOString(),proof}
  return {admission,estimate:{evaluatedAt,slots,used,requested,nextCharge,afterNext,manualReserve,overshootPossible:true}}
}

function checkedBytes(p,ref) {
  const bytes = p.readEvidence(ref)
  if (digest(bytes)!==ref.sha256) throw Error('Changed result')
  return bytes
}

function verifyExamples(p,output) {
  checkedBytes(p,output.output)
  const kinds = new Set(), names = new Set()
  for (const example of output.examples) {
    const {kind,example:name,expected,observed} = example
    if (!['positive','negative'].includes(kind) || !text.safeParse(name).success || names.has(name) ||
        expected==null || observed==null || !same(expected,observed)) throw Error('Example mismatch')
    names.add(name)
    kinds.add(kind)
  }
  if (kinds.size!==2) throw Error('Missing example')
}

// The approved reviewer and digest come from the active work policy. The checked
// file binds the producer's frozen inputs, consumer and all named outputs.
export function acceptedOutputs(requires,p) {
  return requires.map(required=>{
    try {
      const {producer,consumer,outputs,...facts} = required
      const approvals = (p.execution.acceptedOutputs??[]).filter(r=>same(r.producer,producer) && same(r.consumer,consumer))
      const [{reviewer,evidence}] = approvals
      if (approvals.length!==1 || !p.participants[reviewer]?.roles?.includes('verify')) throw Error('Missing approval')
      const {outputs:observed,...proof} = JSON.parse(checkedBytes(p,evidence))
      const expected = outputs.length ? outputs : [{name:producer.work,check:'dependency'}]
      if (!same(proof,{producer,consumer,...facts}) || !Array.isArray(observed) || observed.length!==expected.length)
        throw Error('Changed inputs')
      const used = new Set()
      for (const {name,check} of expected) {
        const found = observed.filter(r=>r.name===name && r.check===check)
        if (found.length!==1 || used.has(found[0])) throw Error('Missing output')
        verifyExamples(p,found[0])
        used.add(found[0])
      }
      return evidence
    } catch {
      throw Error('Check the approved prerequisite evidence for '+required.producer.project+':'+required.producer.work)
    }
  })
}
