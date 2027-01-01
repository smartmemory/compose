// Register the shared revision schema once. Named validators constrain each service boundary.
// Shape checks never supply approval, permission, freshness or proof of a completed action.
import { readFileSync } from 'node:fs'
import { compileInternal } from './work-contracts.js'

const schema = JSON.parse(readFileSync(
  new URL('../docs/features/COMP-V21-REPLAN/replan-contract.json', import.meta.url), 'utf8'))
export const checkReplan = compileInternal(schema)
export const checkPreview = definition('preview')
export const checkApproval = definition('approve')
export const checkRevision = definition('revision')
export const checkBinding = definition('binding')

function definition(name) {
  return compileInternal({ $id: schema.$id + ':' + name, $ref: schema.$id + '#/definitions/' + name })
}
