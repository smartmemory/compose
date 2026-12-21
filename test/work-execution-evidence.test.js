// COMP-WORK-CONTROL-1 Phase 1 slice 1.2: outcomes, evidence and human stops.
// Disposable workspace with two projects, real Git repositories, the real host policy
// file and separate processes for restart. Never reads a user's data or a live service.
import test from 'node:test'
import assert from 'node:assert/strict'
import { workspace, author, refusal } from './helpers/work-execution-fixture.js'

// ---------------------------------------------------------------- 1. first failing test
for (const reversed of [false, true]) {
  test(`a second project cannot defeat a workspace stop; clearing the narrower stop leaves the broader one holding (${reversed ? 'reversed' : 'given'} order)`, t => {
    const w = workspace(t)
    w.seed('ship-1')
    const first = w.request('ship-1', 'merge', 'req-1', { targets: { core: w.repos.head, web: w.repos.webHead } })
    const refused = w.follow('observer', 'ship-1', first, 'tool-refusal', refusal(w, first))
    const authored = w.follow('observer', 'ship-1', first, 'authors',
      { op: 'record_authorship', authored: { core: w.repos.head }, author: author(w, 'J1') })
    const order = reversed ? ['web', 'core'] : ['core', 'web']
    const broadScope = { workspace: w.name, repositories: ['core'] }
    const narrowScope = reversed ? { repositories: order, lane: 'example', workspace: w.name } : { workspace: w.name, lane: 'example', repositories: order }
    const issue = [['broad', broadScope], ['narrow', narrowScope]]
    if (reversed) issue.reverse()
    const made = Object.fromEntries(issue.map(([label, scope]) => [label, w.stop('lead', scope, 'stop-' + label)]))

    // The second project, opened independently: its authorized lead and owner of its own work cannot clear either stop.
    const otherLead = w.as('lead', { project: 'other' })
    // Workspace stops cover every project of the workspace, read from the full journal.
    assert.equal(otherLead.status('ship-1').controls.stops.length, 2)
    for (const label of ['broad', 'narrow'])
      assert.throws(() => w.clear('lead', made[label], 'steal-' + label, { project: 'other' }), /issuer or an authenticated owner/)
    // The workspace owner there clears only the narrower stop, naming its scope in another set order.
    const cleared = w.clear('keeper', made.narrow, 'clear-narrow', { project: 'other',
      scope: { ...narrowScope, repositories: [...order].reverse() } })
    assert.equal(cleared.entry.change.stopEvent, made.narrow.receipt.event)

    // Back in the first project: both earlier facts are still visible and unchanged.
    const status = w.as('lead').status('ship-1')
    assert.deepEqual(status.controls.refusals.map(r => [r.event, r.cleared]), [[refused.receipt.event, null]])
    assert.deepEqual(status.controls.authorship.map(a => a.event), [authored.receipt.event])
    assert.deepEqual(status.controls.stops.map(s => s.event), [made.broad.receipt.event])
    // The broader stop still holds every attempt touching core, including a new one; a web-only attempt is free.
    const second = w.request('ship-1', 'merge', 'req-2')
    const webOnly = w.request('ship-1', 'merge', 'req-3', { targets: { web: w.repos.webHead } })
    const holds = Object.fromEntries(w.as('lead').status('ship-1').controls.holds.map(h => [h.requestEvent, h.stops]))
    assert.deepEqual(holds[first.receipt.event], [made.broad.receipt.event])
    assert.deepEqual(holds[second.receipt.event], [made.broad.receipt.event])
    assert.deepEqual(holds[webOnly.receipt.event], [])
    const check = w.as('lead').stopCheck({ subject: w.subject('ship-1'), step: 'merge', lane: 'example', class: 'ordinary', repositories: ['core'] })
    assert.deepEqual(check.map(s => s.event), [made.broad.receipt.event])
    assert.equal(check[0].issuer.session, undefined, 'only relevant stop metadata is projected')
    // Every prior event is retained.
    assert.ok([made.broad, made.narrow, cleared, refused, authored].every(r => w.rows().some(row => row.receipt.event === r.receipt.event)))
  })
}
