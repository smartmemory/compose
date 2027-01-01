// Finding 6: a saved mark alone is insufficient. Require verified execution before the stop.
// The worker is a process this test starts itself. The launcher's stop is a disposable script that checks the mark.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { localHost, reviewedProject } from './helpers/reviewed-start.js'
import { client } from './helpers/reviewed-http.js'
import { preview } from './helpers/reviewed-execution.js'
import { privateLaunchReceipt } from '../lib/roadmap-launch-receipts.js'
import { startReviewed } from '../lib/reviewed-start.js'

const stopper = `import json, os, runpy, signal, sys, time
from pathlib import Path
here = Path(__file__).resolve().parent
root = here.parent
assert root.parent.name.startswith("test_launch_executor_")
if sys.argv[1] != "stop":
    runpy.run_path(str(here / "detach_job_original.py"), run_name="__main__")
else:
    label = sys.argv[2]
    record = next((root / "units").glob("*/" + label + ".job.json"))
    job = json.loads(record.read_text())
    assert sys.argv[3] == "--expect-mark=" + job["mark"]
    (root / "stop-asked").write_text(label)
    os.kill(job["pid"], signal.SIGKILL)
    record.with_name(label + ".exit").write_text("stopped " + str(int(time.time()) + 1) + chr(10))
`

async function running(t, { readerDown }) {
  const p = await reviewedProject(t), host = localHost(p)
  const script = join(p.cfg.scriptsDir, 'detach_job.py')
  renameSync(script, join(p.cfg.scriptsDir, 'detach_job_original.py'))
  writeFileSync(script, stopper)
  if (readerDown) host.evidence = () => { throw Error('evidence reader offline') }
  const routes = await client(t, p, host)
  const started = await startReviewed(p.root, preview(p, host), host)
  assert.equal(started.state, readerDown ? 'pending' : 'accepted', JSON.stringify(started))
  const row = privateLaunchReceipt(p.root, p.summary.request)
  const mark = row.mark ?? row.observation?.mark
  assert.ok(mark, 'fixture: the launcher mark is saved')
  const worker = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore' })
  const exited = once(worker, 'exit')
  t.after(async () => { if (worker.exitCode === null && worker.signalCode === null) { worker.kill('SIGKILL'); await exited } })
  await once(worker, 'spawn')
  const label = mark.split(':')[0]
  p.put('units/' + p.entry.id + '/' + label + '.job.json', { label, mark, pid: worker.pid, started_ts: Date.now() / 1000 })
  const stop = async () => {
    const answer = await fetch(new URL('/api/launch/stop', routes.url), { method: 'POST',
      body: JSON.stringify({ request: p.summary.request }),
      headers: { 'content-type': 'application/json', 'X-Compose-Workspace-Id': p.w.name, 'X-Test-Caller': 'worker' } })
    return { status: answer.status, body: await answer.json() }
  }
  return { p, stop, worker, exited }
}

for (const readerDown of [false, true]) {
  test(readerDown ? 'a pending mark cannot authorize termination while evidence is offline' : 'stop reaches the exact verified worker', async t => {
    const w = await running(t, { readerDown })
    const answer = await w.stop()
    t.diagnostic('stop answered ' + answer.status + ' ' + JSON.stringify(answer.body))
    if (readerDown) {
      assert.equal(answer.status, 409)
      assert.match(answer.body.error, /original executor/)
      assert.equal(existsSync(join(w.p.root, 'stop-asked')), false)
      assert.equal(w.worker.signalCode, null)
      assert.equal(privateLaunchReceipt(w.p.root, w.p.summary.request).state, 'pending')
      return
    }
    assert.equal(answer.status, 200, answer.body.error)
    assert.equal(existsSync(join(w.p.root, 'stop-asked')), true, 'the launcher stop was asked')
    assert.equal(answer.body.state, 'stopped')
    await w.exited
    assert.equal(w.worker.signalCode, 'SIGKILL')
  })
}
