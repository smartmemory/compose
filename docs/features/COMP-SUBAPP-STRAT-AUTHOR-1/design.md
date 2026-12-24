# Workflow authoring

[Roadmap record](feature.json) · [Host context](../COMP-SUBAPP-HOST-1/design.md)

Reconstructed during record migration. The [builder pane](../../../src/components/cockpit/StratumBuilderPane.jsx) hosts authoring through Stratum. Keep the workflow configurable and show step detail against the definition that ran. Saving a definition requires the Stratum client and never implies permission to execute it. Leave unsaved work visible after a failed save and keep the standalone authoring route usable.

## The list of saved workflows (COMP-V2-GAPS-WAVE-2, B-SV1)

"Saved workflows" in the builder shows each workflow's version, project, time of saving, and who may start or change it. Answer: [`contracts/stratum-specs.schema.json`](../../../contracts/stratum-specs.schema.json).

- The version is the engine's own number for the workflow, the one a run of it stores. The builder names the same number for the open workflow. The mark of the saved file (`x-compose-spec-version`) stays an internal check against saving over somebody else's change.
- "Who may" repeats what the existing checks do: the engine must be there and accept the workflow to start it, and Compose must be able to write in the folder to change it. Nothing asks who the person is, so the rest reads "everyone in this workspace". This is no permission system, and the routes stay out of remote mode.
