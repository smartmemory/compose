import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** CLI setup runs only after runNew owns the folder and item, including on first initialization. */
export async function prepareKickoff({
  cwd, name, intent, fromIdeaIntent, fromIdeaId, existingContext, autoMode, askMode, initialize,
}) {
  // Auto-init if not already initialized (or missing pipeline specs)
  if (!existsSync(join(cwd, '.compose', 'compose.json')) || !existsSync(join(cwd, 'pipelines', 'new.stratum.yaml'))) {
    console.log('Running compose init...\n')
    await initialize()
    console.log('')
  }

  // Questionnaire: runs on first time automatically, then only with --ask
  // Skip questionnaire if a design doc exists — it provides the enriched intent
  // Also skip if --from-idea provided — the idea already carries title/description/cluster
  const hasDesignDoc = existsSync(join(cwd, 'docs', 'design.md'))
  let finalIntent = fromIdeaIntent ? `${fromIdeaIntent}${intent ? '\n\n' + intent : ''}` : intent
  let skipResearch = false
  const hasAnswers = existsSync(join(cwd, '.compose', 'questionnaire.json'))
  const runQuestionnaireNow = !autoMode && !hasDesignDoc && (!hasAnswers || askMode) && !fromIdeaId

  if (runQuestionnaireNow) {
    const { runQuestionnaire } = await import('./questionnaire.js')
    const hasExisting = existingContext.length > 0
    const result = await runQuestionnaire(name, intent, { cwd, hasExistingContent: hasExisting })
    if (!result) return null // The caller releases both kickoff claims.

    finalIntent = result.enrichedIntent
    skipResearch = !result.options.doResearch

    // Apply pipeline customizations from questionnaire
    if (result.options.reviewAgent === 'Codex (automated review)') {
      const { pipelineSet } = await import('./pipeline-cli.js')
      try {
        pipelineSet(cwd, 'review_gate', ['--mode', 'review'], 'new.stratum.yaml')
      } catch (error) { console.warn('Could not update review_gate: ' + error.message) }
    } else if (result.options.reviewAgent === 'Skip review') {
      const { pipelineDisable } = await import('./pipeline-cli.js')
      try {
        pipelineDisable(cwd, ['review_gate'], 'new.stratum.yaml')
      } catch (error) { console.warn('Could not update review_gate: ' + error.message) }
    }
  } else if (hasAnswers && !autoMode) {
    // Load saved answers to enrich intent without prompting
    const saved = JSON.parse(readFileSync(join(cwd, '.compose', 'questionnaire.json'), 'utf-8'))
    const parts = [saved.refined ?? intent]
    parts.push(`\n## Project Constraints`)
    parts.push(`- Type: ${saved.projectType ?? 'unknown'}`)
    parts.push(`- Language/Runtime: ${saved.language ?? 'unknown'}`)
    parts.push(`- Scope: ${saved.complexity ?? 'unknown'}`)
    if (saved.notes) parts.push(`\n## Additional Context\n${saved.notes}`)
    finalIntent = parts.join('\n')
    skipResearch = saved.doResearch === false
  }

  // Build final enriched intent with existing context
  const enrichedIntent = existingContext
    ? `${finalIntent}\n\n## Existing project context\n${existingContext}`
    : finalIntent
  return { intent: enrichedIntent, skipResearch }
}
