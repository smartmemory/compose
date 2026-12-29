# Publish a verified release

[Manual workflow](../workflows/publish-suite.yml) · [Release manifest](manifest.json) · [Installation](../../docs/install.md)

This workflow publishes the packages that the reviewed manifest names, from the exact files that were tested. That can be one package or all of Stratum, Stratum UI, Wiki components, Compose and Compose MCP. It never builds a package. It does not submit anything to the MCP catalog.

## The manifest

| Entry | Meaning |
|---|---|
| `version` | The version of every package in this release. The draft release is `v` and this version. |
| `tag` | The temporary npm tag, `release-` or `suite-` and the version with hyphens, for example `release-2-0-1`. |
| `sources` | Full commits. `compose` is required and is the commit in the stamp of the Compose archive and the target of the draft. |
| `packages` | Each package to publish, with the SHA-256 of its archive and the version that is `latest` before the release. |
| `alongside` | Only for Compose without Compose MCP: the public Compose MCP version to test it with. |

Compose alone looks like this:

```json
{
  "version": "2.0.1",
  "tag": "release-2-0-1",
  "sources": { "compose": "<full commit>" },
  "packages": {
    "@smartmemory/compose": { "latest": "2.0.0", "sha256": "<SHA-256 of the archive>" }
  },
  "alongside": { "@smartmemory/compose-mcp": "2.0.0" }
}
```

Compose pins exact versions of Stratum, Stratum UI and Wiki components. A pinned package is either in the release with that version or already public on npm. The workflow downloads the public ones and compares them with their registry digest.

## Prepare the draft

1. Finish the review and the tests of the release commit. It may be on a release branch and does not have to be on main. Push it to `smartmemory/compose`.
2. Pack the archives from clean checkouts of the named commits. The Compose archive carries its commit in `.compose-release.json`. Test these files, and record their SHA-256.
3. Put the manifest for this release on main through review. Never replace a reviewed digest with the hash of an unexpected download.
4. Create a draft release for the version. Set its target to the full Compose commit in the manifest, not to a branch. Do not create the Git tag yourself. If the tag already exists, the workflow stops unless it points at that commit, because GitHub then ignores the target. Attach only the archives that the manifest names.
5. Make sure that nobody else publishes these packages until the release is complete ([one publisher at a time](#one-publisher-at-a-time)).

## Run on main

1. Take the SHA-256 of the reviewed manifest from the acceptance report. Compare it with `shasum -a 256 .github/release/manifest.json` on main.
2. Run **Publish verified Compose suite** with **check**, the draft release ID and that SHA-256. This verifies the draft, the archives, the pins, the registry state, npm dry runs, clean installations and the npm account membership. Only an actual upload proves the key can publish.
3. Run it again with **publish** and the same inputs. It repeats the checks and uploads in dependency order. Each upload is immediately public under the temporary tag. `latest` stays in place until every download matches and installations from npm pass in empty projects.
4. The last job installs by package name, as a user does. A Compose MCP that stays as it is must bring the new Compose along.
5. When the run is green, publish the draft release. Keep it a draft until then, because the workflow accepts nothing else.

The run is green only when every job of the chosen operation succeeded. A start from another branch than main ends red. After **check**, the jobs that only **publish** needs are shown as skipped.

## One publisher at a time

npm cannot move `latest` under the condition that nobody else changed it. The workflow therefore reads all published versions and the tags directly before each move, past npm's cache. It stops when a higher stable version exists under any tag, or when `latest` is neither the version that the manifest expects nor the new one. After the move it reads both again and ends red when a higher stable version has appeared.

All workflows in this repository that can publish these packages share one concurrency group. A second one waits until the first is done. GitHub keeps only one waiting run, so a third start cancels the one that waits.

This remains open: somebody who publishes with their own npm login or from another repository in the same second, between the last read and the move. Such a change can be overwritten. The check after the move finds a higher version, but not every other change of `latest`. Let one person release at a time, and do not publish by hand meanwhile.

## Waiting for npm

npm can take several minutes to show an uploaded version or a moved tag. The workflow waits up to 15 minutes for each change and only reads while it waits. If npm needs longer, the run ends red with the line `Run the same workflow again with the same inputs to resume.` Do that. Nothing has to be repaired first.

## Temporary tag

The key may not be allowed to remove the temporary tag. When `latest` is right, the tag that stays is a warning and the run ends green. The tag is harmless. A maintainer can remove it later with `npm dist-tag rm <package> <tag>`.

## Resume

npm handles packages and tags one at a time. An interruption can leave some versions visible or some default tags moved. Keep the same draft and manifest, read the job log, correct the underlying issue and start a fresh run with the same inputs. The workflow keeps an uploaded archive with equal bytes and skips completed tag moves.

It stops for different bytes, an unknown `latest`, a higher stable version, a release tag on another commit, an occupied temporary tag and a deprecated version. These need a decision. Never unpublish or overwrite a version to repair an interrupted release.

## Separation of access

Start the workflow only with accepted public files. Even a check run makes the archives available as a public repository Actions artifact for one day. The operator must verify acceptance before dispatch. The workflow does not enforce separate approval through a protected GitHub environment.

The installation jobs run on separate machines with read-only repository access and no npm key. The jobs that read the draft need write access to the repository, because GitHub shows drafts only to those who may push. They write nothing there. Staging and promotion each fetch the draft directly and verify every file against the reviewed manifest. Both reject additional files, run npm in a fresh empty folder and never run package code.

## Tests

They use small archives and stand-ins for npm, GitHub and the registry. They need no network and no key.

```sh
node --test .github/release/suite.test.mjs
node --test .github/release/release.test.mjs
```
