// COMP-WORK-CONTROL-1 1.4. One evaluator call in its own thread, so a policy that never
// answers can be stopped. Gets plain data only: no journal, environment or credentials.
import { pathToFileURL } from 'node:url'
import { parentPort, workerData } from 'node:worker_threads'

const { path, op, input } = workerData
try {
  const evaluator = await import(pathToFileURL(path).href)
  if (typeof evaluator[op] !== 'function') throw Object.assign(Error('The package has no ' + op), { code: 'evaluator_missing' })
  parentPort.postMessage({ value: await evaluator[op](input) })
} catch (error) {
  parentPort.postMessage({ failure: { code: typeof error?.code === 'string' ? error.code : 'evaluator_failed', message: String(error?.message ?? error) } })
}
