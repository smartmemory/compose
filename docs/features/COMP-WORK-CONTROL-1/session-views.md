# V2.1 · One execution, three ways to work

[IDEA-38](../../product/ideabox.md#idea-38--run-models-with-tools-directly-in-compose-chat) · [Execution](execution.md) · [API and MCP](api-mcp.md) · [Read schema](session-view-contract.json) · [Examples](check-session-views.mjs) · [Approved suite design](../COMP-ROOM-ACCEPTANCE/v2.1.md)

**Design contract only.** The contextual Ask drawer, Agent workspace and inspection of an autonomous run use the same work service. This adds a future read projection alongside Phase 1. No new command, endpoint, dispatcher, model connection or tool permission is enabled. The five V2 blueprints and their acceptance cases stay intact.

## What stays the same

| Entry | Behavior |
| --- | --- |
| Ask in Monitor, Planning, Delivery, Learning, Research or an embedded tool | Resolve the selected context. Allow an unbound discussion. Keep a draft separate from a work request. |
| Expand into Agent workspace | Preserve the session, messages, draft, selection and return target. Reveal the model, available tools, evidence and child work. Changing presentation never allocates a try. |
| Inspect an autonomous attempt | Read the existing attempt even when no conversation exists. Resolve its linked discussion or start one explicitly. Closing a view leaves service recovery running. |

Use the Compose session for conversation continuity. A provider thread, Cadence seat, model and authenticated actor have different lifetimes. Never derive authorship from the current model. Switching providers preserves recorded provenance and rechecks access before passing any permitted context. Stratum owns workflow rules. Cadence supplies capacity and usage with observation time. Unknown readings stay unknown. Standalone tools can keep their own context without a Compose connection.

## Binding and evidence

Use [session-view-contract.json](session-view-contract.json) for the future service response. A null session means a headless run with no discussion or session tools. Historical calls remain visible. A null binding means discussion only. A work binding can exist before an attempt. Resolve a run through its original request receipt and exact assignment revision. Never infer it from the latest attempt, a title, a lane or a chat message. A new attempt, delegated assignment or another work item needs its own verified binding. Show a linked child through its own work status. Keep the original thread accessible on return.

The service checks workspace equality, membership, version and request ownership against the locked history. Resolve each event in order under the same work and attempt. Resolve applicable wider stops from work status too. Match results to their invocation. A missing result is unresolved. A current tool list can differ from historical calls. Show only authorized summaries and evidence links. Exclude raw arguments, secrets, private model reasoning and unrestricted transcripts from the work journal. Keep drafts and discussion outside execution history. If the source cannot prove an association, omit it and explain the gap. JSON validation alone cannot prove these joins.

## From suggestion to action

1. Offer configured native and MCP tools through capability discovery. Apply host, role, session, workflow and provider limits together. A visible control grants nothing. Recheck access even for reads. Keep direct providers and agent adapters interchangeable.
2. Convert a proposed change into the existing prepare flow. Show target, tool, exact change and effect. A message, click to expand, model output or tool result cannot authorize execution. Require the existing authenticated decision and matching preview wherever policy requires it. No supported operation means no dispatch.
3. On submit, verify live binding, version, approval, policy and human stops again. A stale view is inspectable only. Preserve a human stop until explicitly cleared through the existing authorized path. Interrupting a reply or closing a drawer cannot clear a stop or prove work stopped.
4. Follow the original key through status after a lost reply. Never resubmit as a new try on reconnect, model change or handoff. A real retry uses a new key and attempt. Show tool errors separately from human decisions and retain successful evidence.

## Acceptance for later connected work

- [ ] Enter from a work detail, expand, inspect the original tool result and return with the draft, filters and focus intact. A second work item sees none of the first thread.
- [ ] Inspect an autonomous attempt without creating a session or dispatch. Close all views, recover by the original key and see one receipt across clients.
- [ ] Refuse mismatched subject, revision, attempt, event or child links. Enforce redaction and current permissions across a model switch.
- [ ] Revoke approval or issue a human stop while a workspace is open. Both interactive and background paths hold. A tool success cannot clear either.
- [ ] Prove a missing result, stale capacity and an unsupported tool remain distinguishable from failure, zero and approval.
