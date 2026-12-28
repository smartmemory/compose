# Compose 2.0.0 suite release

[Manual workflow](../workflows/publish-suite.yml) · [Candidate manifest](manifest.json) · [Installation](../../docs/install.md)

Use this workflow for the coordinated release of Stratum, Stratum UI, Wiki components, Compose and Compose MCP. It uses the exact files tested by acceptance. The private Cadence UI ships within Compose. Standalone Wiki activation, Choir, private packages and MCP catalog submissions are separate.

## Prepare the draft

1. Finish independent review, the release suites, packaged combination checks and the real agent exercise. Record the accepted manifest digest and the four source revisions.
2. Confirm the reviewed source commits have reached their repositories. Keep the release automation changes separate from the packaged code.
3. Create a draft release in `smartmemory/compose` for `v2.0.0`. Set its target to the full Compose commit in the manifest. Attach only the five named archives. Keep the acceptance report and local logs out of the assets.
4. Review any change to `manifest.json` against acceptance. Never replace a reviewed digest with the hash of an unexpected download.
5. Coordinate the release window. Leave the older Compose and Stratum publish workflows idle until all five packages have been verified. Do not create an MCP catalog tag.

## Run on main

1. Run **Publish verified Compose suite** with **check**, the draft release ID and the SHA-256 from the acceptance report. This verifies the draft identity, all five files, dependency pins, public registry state, npm dry runs, clean installations and npm account membership. Only an actual upload proves the key can publish.
2. After a successful check, use **publish** on the same revision with the same inputs. The workflow repeats the checks, then uploads the dependencies before Compose and the wrapper. Each upload is immediately public under `suite-2-0-0`. The default versions stay in place until all five downloads match and fresh installations from npm pass.
3. Verify the final registry files and tags in the job. Independently install Compose, check its browser, CLI and MCP behavior, and finalize the release notes and draft for the accepted source.

## Separation of access

Start the workflow only with accepted public files. Even a check run makes the five files available as a public repository Actions artifact for one day. The operator must verify acceptance before dispatch. The workflow does not enforce separate approval through a protected GitHub environment.

The installation jobs run on separate machines with read-only repository access and no npm key. Staging and promotion each fetch the draft directly and verify every file against the reviewed manifest. Both reject additional files, run npm in a fresh empty folder and never run package code.

## Recovery

npm handles packages and tags one at a time. An interruption can leave some versions visible or some default tags moved. Keep the same draft and manifest. Verify the job log and current registry state, correct the underlying issue and rerun the workflow. If the one-day artifact has expired, start a fresh run with the same inputs.

Registry reads retry temporary network errors. The workflow reuses matching uploads and skips completed tag moves. It refuses mismatched files, unknown default versions and an occupied staging tag. Never unpublish or overwrite a version to repair an interrupted release.
