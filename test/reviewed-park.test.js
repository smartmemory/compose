// Finding 4: a hold placed on the work list before the handoff must win, also while the start is still reading.
// The hold is placed from inside the disposable fleet reader, which the start runs during admission.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { localHost, reviewedProject } from './helpers/reviewed-start.js'
import { client } from './helpers/reviewed-http.js'

const hooked = `import json, runpy
from pathlib import Path
scripts = Path(__file__).resolve().parent
root = scripts.parent
flag = root / "during-fleet"
if flag.exists():
    action = flag.read_text()
    flag.rename(root / "during-fleet.ran")
    if action == "park":
        queue = next((root / "queues").glob("*-units.json"))
        data = json.loads(queue.read_text())
        for unit in data["units"].values():
            unit["state"] = "parked"
        queue.write_text(json.dumps(data))
    if action == "filed":
        folder = next((root / "units").iterdir())
        (folder / "filed.md").write_text("HELD pending owner review")
runpy.run_path(str(scripts / "launch_gate_original.py"), run_name="__main__")
`

async function shown(t) {
  const p = await reviewedProject(t), host = localHost(p)
  const routes = await client(t, p, host)
  const gate = join(p.cfg.scriptsDir, 'launch_gate.py')
  renameSync(gate, join(p.cfg.scriptsDir, 'launch_gate_original.py'))
  writeFileSync(gate, hooked)
  const preview = await routes.post('preview', routes.target)
  assert.equal(preview.status, 200, JSON.stringify(preview.body))
  const { request, digest, expires } = preview.body.summary
  const start = () => routes.post('start', { ...routes.target, request, digest, expires })
  const during = action => p.put('during-fleet', action)
  const parked = () => Object.values(p.read('queues/' + p.entry.lane + '-units.json').units)[0].state === 'parked'
  const ran = () => existsSync(join(p.root, 'during-fleet.ran'))
  return { p, ...routes, start, during, parked, ran }
}

test('control: the same hooked fleet reading without a hold still starts', async t => {
  const w = await shown(t)
  w.during('nothing')
  const answer = await w.start()
  assert.equal(w.ran(), true, 'fixture: the start ran the fleet reader')
  assert.equal(answer.body.state, 'accepted', JSON.stringify(answer.body))
})

test('control: a unit parked before start is posted is refused', async t => {
  const w = await shown(t)
  w.update('parked')
  const answer = await w.start()
  assert.equal(answer.status, 409, JSON.stringify(answer.body))
  assert.deepEqual(w.p.starts(), [])
})

test('a unit parked while start reads the fleet is refused', async t => {
  const w = await shown(t)
  w.during('park')
  const answer = await w.start()
  assert.equal(w.ran(), true, 'fixture: the start ran the fleet reader')
  assert.equal(w.parked(), true, 'fixture: the unit was parked before the handoff')
  t.diagnostic('start answered ' + answer.status + ' ' + answer.body.state + ', workers started: ' + w.p.starts().length)
  assert.deepEqual(w.p.starts(), [], 'a worker started although the unit was parked before the handoff')
  assert.equal(answer.status, 409)
})

test('a written hold during capacity checks wins before any worker starts', async t => {
  const w = await shown(t)
  w.during('filed')
  const answer = await w.start()
  assert.equal(w.ran(), true)
  assert.equal(answer.status, 409)
  assert.match(answer.body.error, /list changed/i)
  assert.equal(answer.body.notSubmitted, true)
  assert.deepEqual(w.p.starts(), [])
})
