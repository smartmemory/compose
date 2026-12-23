// Register the same scoped command types for every ingress. A valid response or
// observation is never accepted as a command.
import Ajv from 'ajv'
import addFormats from 'ajv-formats'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const ajv = new Ajv({strict:true,ownProperties:true})
addFormats(ajv)
const kinds = [['CONTROL','assignment'],['CONTROL','intake'],['LINKS','relationship'],['RECOVERY','recovery']]
const commands = new Map()
for (const [kind, name] of kinds) {
  const path = '../docs/features/COMP-WORK-'+kind+'-1/'+name+'-contract.json'
  const schema = JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'))
  ajv.addSchema(schema)
  const validate = ajv.getSchema(schema.$id+'#/oneOf/0')
  const branch = schema.oneOf[0].properties.change
  const variants = branch.oneOf || schema.definitions[branch.$ref.split('/').pop()].oneOf
  const pointer=branch.$ref??'#/oneOf/0/properties/change'
  for (const [index,spec] of variants.entries()) {
    const checkChange=ajv.getSchema(schema.$id+pointer+'/oneOf/'+index)
    commands.set(spec.properties.op.enum[0],{name,validate,checkChange})
  }
}

// Execution is validated by named definition, never through the public registry
// above. commandKind only names the kind: the controller's assignment path refuses it and
// work-service.js asks the private host policy before any execution command is read further.
const execution = JSON.parse(readFileSync(new URL('../docs/features/COMP-WORK-CONTROL-1/execution-contract.json',import.meta.url),'utf8'))
ajv.addSchema(execution)
const executionOps = ['execution','stop','clear_stop']
const executionNames = ['command','record','rule','evaluation','decision','comparison','unavailable','start','attempt','reviewPolicy']

export function validateExecution(name, value) {
  if (!executionNames.includes(name)) throw Error('Unknown execution definition '+name)
  const check = ajv.getSchema(execution.$id+'#/definitions/'+name)
  if (!check(value)) throw Error('Invalid execution '+name+': '+ajv.errorsText(check.errors))
  return value
}

/** The fields the contract requires of one operation, without `op` itself. */
export function requiredExecution(op) {
  const find = node => {
    if (!node || typeof node !== 'object') return null
    const kind = node.properties?.op
    if (kind && (kind.const === op || kind.enum?.includes(op))) return node.required
    for (const child of Object.values(node)) {
      const found = find(child)
      if (found) return found
    }
    return null
  }
  const required = find(execution.definitions)
  if (!required) throw Error('Unknown execution operation')
  return required.filter(name => name !== 'op')
}

// Private, implementation-only shapes (service envelopes). Never registered as commands.
export function compileInternal(schema) {
  ajv.addSchema(schema)
  return value => {
    const check = ajv.getSchema(schema.$id)
    if (!check(value)) throw Error('Invalid internal operation: '+ajv.errorsText(check.errors))
    return value
  }
}

export function commandKind(command) {
  const op = command?.change?.op
  if (executionOps.includes(op)) {
    validateExecution('command', command)
    return 'execution'
  }
  const found = commands.get(op)
  if (!found) throw Error('Invalid work command: unknown operation')
  if (!found.validate(command)) {
    // Keep the full union validator authoritative. Only narrow diagnostics.
    const validChange=found.checkChange(command.change)
    const errors=validChange?found.validate.errors:found.checkChange.errors
    const issue=errors[0]
    const message=issue.keyword==='additionalProperties'
      ? 'unexpected field '+issue.params.additionalProperty
      : ajv.errorsText(errors,{dataVar:validChange?'command':'change'})
    throw Error('Invalid work command: '+command.change.op+' '+message)
  }
  return found.name
}

export function validateIntakeDraft(input) {
  const check=ajv.getSchema('urn:compose:intake:1#/definitions/draft')
  if (!check(input)) throw Error('Invalid intake draft: '+ajv.errorsText(check.errors))
}

export function validateObservationBatch(batch) {
  const check = ajv.getSchema('urn:compose:relationship:1#/oneOf/2')
  if (!check(batch)) throw Error('Invalid observations: '+ajv.errorsText(check.errors))
}

export function validReceipt(receipt) {
  return ajv.getSchema('urn:compose:assignment:1#/definitions/receipt')(receipt)
}

export function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

export function fingerprint(value) {
  const canonical = JSON.stringify(value, (_key, item) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item
    return Object.fromEntries(Object.keys(item).sort().map(k => [k,item[k]]))
  })
  return digest(canonical)
}
