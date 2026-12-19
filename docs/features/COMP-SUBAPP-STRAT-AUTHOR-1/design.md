# Workflow authoring

[Roadmap record](feature.json) · [Host context](../COMP-SUBAPP-HOST-1/design.md)

Reconstructed during record migration. The [builder pane](../../../src/components/cockpit/StratumBuilderPane.jsx) hosts authoring through Stratum. Keep the workflow configurable and show step detail against the definition that ran. Saving a definition requires the Stratum client and never implies permission to execute it. Leave unsaved work visible after a failed save and keep the standalone authoring route usable.
