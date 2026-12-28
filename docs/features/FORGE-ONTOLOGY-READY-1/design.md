# Project identity across apps

[Roadmap record](feature.json) · [Combined roadmap](../COMP-ROADMAP-COMPOSE/design.md)

This migration note records the intended boundary. The ontology pack supplies the type contract. Compose owns project and feature identity, Stratum owns workflows and runs, Cadence owns dispatch context, and Wiki owns document identity. A mapping pairs the issuing project, type and stable source key. Two repositories may use the same short code. A name or a folder is insufficient to merge their records.

Check each exported shape against the selected pack version and retain the source location, failed property and record key on a mismatch. Reconcile shared identities through explicit mappings. Preserve unmapped records as visible gaps. Run validation against a copy before changing an active project. The historical feature count in the record describes the original scope and must be measured again for each run. This note makes no claim that a producer has adopted the contract.
