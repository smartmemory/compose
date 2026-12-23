// COMP-WORK-CONTROL-1 1.5. The private opt-in settings behind execution.
// Everything here comes from the host policy file. A request never chooses a mode, a lane
// owner, a repository path or an executor. Anything missing or contradictory refuses.
import { isAbsolute } from 'node:path'

export const SHADOW = 'shadow'
// The only mode that may start a push, and only to registered local remotes. A production
// mode does not exist: this slice cannot be configured to reach a network remote.
export const TEST_MODE = 'authoritative_test'

const denied = message => Object.assign(Error(message), { code: 'EXECUTION_DISABLED' })
const names = value => Array.isArray(value) && value.length > 0 && value.every(v => typeof v === 'string' && v)

// ---------------------------------------------------------------- 1. opt in
/** Execution commands reach a client only when the host switched them on. */
export function requireEnabled(execution) {
  if (execution?.enabled !== true) throw denied('Execution is not enabled at this host: permission denied')
  if (![SHADOW, TEST_MODE].includes(execution.mode)) throw denied('Unknown execution mode: permission denied')
  if (typeof execution.workflow !== 'string' || !execution.workflow) throw denied('Execution names no workflow: permission denied')
  return execution
}

/** The host session of an authenticated account. No payload can name one. */
export function clientSession(execution, account) {
  const sessions = execution?.clientSessions
  return account && Object.hasOwn(sessions ?? {}, account) ? sessions[account] : null
}

// ---------------------------------------------------------------- 2. dispatch
/** One lane set, one workflow and one executor, bound to registered local repositories. */
export function dispatchSettings(p) {
  const execution = requireEnabled(p.execution), { dispatch, authority = {}, repositories = {} } = execution
  if (dispatch?.enabled !== true) throw denied('Dispatch is not enabled at this host: permission denied')
  if (execution.mode !== TEST_MODE) throw denied('Only the isolated test mode may dispatch: permission denied')
  if (dispatch.workflow !== execution.workflow) throw denied('Dispatch is bound to another workflow: permission denied')
  if (!names(dispatch.lanes) || !names(dispatch.repositories)) throw denied('Dispatch names no lane or repository: permission denied')
  const executors = Object.keys(authority).filter(name => authority[name].roles?.includes('dispatch'))
  if (executors.length !== 1 || executors[0] !== dispatch.executor || !p.participants[dispatch.executor]?.roles.includes('execute'))
    throw denied('Dispatch needs exactly one bound executor: permission denied')
  for (const name of dispatch.repositories) {
    const repo = Object.hasOwn(repositories, name) && repositories[name]
    if (!repo || !isAbsolute(repo.path ?? '') || !isAbsolute(repo.remote ?? '')) throw denied('Dispatch needs a registered local remote for ' + name + ': permission denied')
  }
  return dispatch
}
