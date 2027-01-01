# COMP-V21-3 · Reproducible learning

[Plan](plan.md#3b--learning-and-lessons) · [Design](../COMP-ROOM-ACCEPTANCE/measurable-learning.md) · [Learning loop](../../../README.md)

## Baseline

In **Learning loop**, load the project’s lesson history on the computer running Compose. Choose **Save a baseline**. Select one workflow, step and guidance revision. Inspect the result before excluding a run. Give each exclusion a reason. **Save comparison** preserves the membership, results and exclusions as a new record. A change to a saved selection needs another baseline. Earlier records remain intact.

Each row represents one run of that step, regardless of the number of attempts. A step reporting use names the attempt that reported it. An offer alone says nothing about use. Each bar compares known results in its own group. **Excluded** takes precedence over **Unknown** so that every row is accounted for once. For example, of five results with one excluded and one other outcome unknown, three count toward recurrence rates. Attempt counts and numbers of independent tasks are different measures.

Stratum judges an offer by the last thing its step did. When the guidance changed, came back or was withdrawn between the offer and that result, the result may belong to another text, so Compose counts it as **Unknown**. Stratum does not report the time of each attempt, so this also applies when the step had only one. It does not store when a text was merely taken out, so that case cannot be seen. The rule is in [learning-credit.js](../../../lib/learning-credit.js). The lesson pages use it too. The command line, MCP and the raw reading keep Stratum’s own judgement.

**Saved baselines** preserves the original observation times, revision, step, outcome, membership and reasons after refresh. Open **Inspect run** for the original run ID and step in Stratum. A missing source cannot be reconstructed from the stored counts. A different or incomplete reading is labeled. A baseline is descriptive. Controlled experiments, approvals, live routing and process changes are separate.

## Trials

A trial counts all runs offered its text from its last approval until the next decision or until another text replaced it. A build of a feature that was built before is listed as a repeat, not as new work, and so is a build whose earlier record has no valid start. A build already running at the approval is outside the trial. With an incomplete history the trial has no numbers. The [trial checks](../../../test/trial-measurement.test.js) use the real Stratum engine and the real build history. The agent answers, the cost of a build and the wording of the second text are simulated.

## Service and verification

The [lesson reader](../../../lib/lesson-evidence.js) joins [one project’s records](../../../lib/learning-record.js) with [validated groups](../../../lib/learning-samples.js). Read with GET /api/process/lessons, compose lesson-history or MCP get_lesson_history. The existing local desktop action POST /api/process/lessons accepts action freeze with a request UUID in mark, revisionId, stepId, source and exclusions containing runId and reason. Only the reader supplies the outcome and membership. The writer rechecks the selected project, revision and evidence. A matching retry returns the original mark and source, a conflicting reuse is refused. A stale source requires a new comparison.

Use [service checks](../../../test/learning-samples.test.js) and the [browser journey](../../../e2e/learning-baseline.spec.js) with isolated Stratum data. These verify record continuity. Measuring the effect of later work requires additional evidence of a reviewed change, a comparable population and actual use.
