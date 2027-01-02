# Install

How to install Compose, initialize a project, and register the global skill.

## Package versions

Compose 2.1.2 installs the exact Stratum engine and UI releases it was built for.
The optional MCP wrapper stays at 2.0.0 for this release and accepts Compose 2.1.2. The release build includes the Wiki screens and the private Cadence board.

| Package | Version |
| --- | --- |
| `@smartmemory/compose` | 2.1.2 |
| `@smartmemory/compose-mcp` | 2.0.0 |
| `@smartmemory/stratum` | 2.1.0 |
| `@smartmemory/stratum-ui` | 2.0.0 |
| `@smartmemory/wiki-components` (bundled at build time) | 2.0.0 |
| `@cadence/ui` (private, bundled at build time) | 2.0.0 |

The standalone Wiki and Cadence apps, Choir and Compose Lab also identify themselves as 2.0.0. A Compose install does not start services, enable Wiki access or install the standalone tools.

To check an installation, run `npm ls @smartmemory/compose @smartmemory/stratum @smartmemory/stratum-ui --all` in its folder. Add `-g` for a global installation.

## Prerequisites

- Node.js 24 or newer, which covers both programs. Compose itself asks for 22.15 or newer, `@smartmemory/stratum` for 24 or newer (on an older Node.js `npm` prints an `EBADENGINE` warning for it)
- Stratum. **Nothing to install:** `@smartmemory/stratum` is a declared dependency of
  `@smartmemory/compose`, so `npm install` brings it down and `compose init` registers that
  installed copy's MCP entrypoint. A sibling `stratum/` checkout is a *development* convenience,
  not a prerequisite — and when one is present the installed dependency still wins (compose warns
  when the two versions differ; see "Running a Stratum checkout" below). The python `stratum-mcp`
  PyPI package is retired (2026-07-18) and no longer used. Run `compose doctor` to diagnose
  environment issues.
- For Codex steps: the official OpenAI `codex` CLI (`npm i -g @openai/codex` or `brew install codex`), authenticated via `codex login` (ChatGPT OAuth) or `OPENAI_API_KEY`. Optional: install the Claude Code plugin for interactive slash commands: `/plugin marketplace add openai/codex-plugin-cc` then `/plugin install codex@openai-codex`.

## Install Compose

The package is published to npm as `@smartmemory/compose`.

**Option A — npm (recommended for users):**

```bash
npm install -g @smartmemory/compose
```

**Option B — git clone (for development):**

```bash
git clone https://github.com/smartmemory/compose.git
cd compose
npm install
```

## Project-local setup (`compose init`)

Run from inside your project directory:

```bash
cd /path/to/your/project
compose init
```

If compose is not on `PATH` (e.g. you cloned but didn't symlink to `~/bin`), use the fully-qualified package name with `npx`:

```bash
npx @smartmemory/compose init
```

This:
1. Creates `.compose/` directory with `compose.json` config
2. Creates `.compose/data/` for vision state
3. Detects installed agents (Claude, Codex, Gemini)
4. Registers `compose-mcp` in `.mcp.json`
5. Scaffolds `ROADMAP.md` from template (if absent)
6. Copies default pipeline specs to `pipelines/`
7. Installs the Stratum skill to detected agents

A second `compose init` keeps every setting you saved. What it changes, it names with the old and the new value.

Flags:
- `--no-stratum`: turn Stratum off. It stays off until you run `compose init --stratum`
- `--no-lifecycle`: turn lifecycle tracking off. It stays off until you run `compose init --lifecycle`

## Global setup (`compose setup`, alias `compose sync`)

Installs all compose-owned skills globally and registers the Stratum MCP server:

```bash
compose setup     # or: compose sync
```

This:
1. Copies every bundled skill to `~/.claude/skills/` (`/compose`, `/context-budget`, …)
2. Installs the Stratum skill to all detected agents
2b. Installs the plugins behind any missing **required** external deps (COMP-DEPS-AUTOINSTALL) — today that is
   `superpowers`, registering the `claude-plugins-official` marketplace first if it is not configured yet.
   Optional deps stay printed hints. Opt out with `--no-install-deps` or `COMPOSE_NO_PLUGIN_INSTALL=1`.
3. Registers the Stratum TS MCP server with Claude Code (the installed `@smartmemory/stratum` dependency, or a sibling checkout via `COMPOSE_STRATUM_TS_MCP_BIN`)

It's idempotent — re-run it (or `compose sync`) after adding/editing skills locally to re-sync them. `sync` is just a clearer-named alias; it does **not** fetch a new version (that's `compose update`).

## Global CLI via ~/bin

To use `compose` as a global command (only needed for git-clone installs — `npm install -g` puts `compose` on `PATH` automatically):

```bash
ln -s /path/to/compose/bin/compose.js ~/bin/compose
chmod +x ~/bin/compose
```

## Upgrading

One command — auto-detects npm vs git-clone install:

```bash
compose update
```

- **npm install:** runs `npm install -g @smartmemory/compose@latest`
- **git clone:** runs `git pull --ff-only && npm install` (refuses if the working tree is dirty; pass `--force` to skip that check)

Either way, `compose update` then re-runs `compose setup` to refresh the global skill, and if invoked inside a Compose project, re-runs `compose init` to refresh `.mcp.json` and add pipeline templates that are missing. It does not replace the ones your project already has.

Check the installed version, git SHA, and root path:

```bash
compose --version
```

What changed in 2.1.2, 2.1.1, 2.1.0 and the 2.0 patches: [changelog](../CHANGELOG.md). What is new in 2.0.0 and what to know before you upgrade: [release notes](release-notes-2.0.0.md).

## Back up before you upgrade

Compose keeps a project's data in `.compose/`, `docs/features/`, `ROADMAP.md`, `pipelines/` and `.mcp.json`. They lie inside the project folder unless the settings name another place, so a backup is the project folder plus every folder the settings place outside it.

1. Stop Compose with Ctrl+C in the window where it runs.
2. Look at `paths` in `.compose/compose.json`. `docs`, `roadmap`, `features`, `journal`, `context` and `ideabox` can each name a place outside the project folder, for example `../catalog` or a path that starts with `/`. Write those places down. A link inside the project folder is saved only as a link, so the folder it points to counts as outside too.
3. Copy the whole project folder, hidden files included. The date and time in the name keep an earlier backup from being replaced:

```bash
cd ..
stamp=$(date +%Y-%m-%d-%H%M%S)
tar czf "my-project-$stamp.tgz" my-project && tar tzf "my-project-$stamp.tgz" > /dev/null && echo "Backup is readable: my-project-$stamp.tgz"
```

4. Make one more archive for each outside place, from the folder that holds it:

```bash
tar czf "my-project-catalog-$stamp.tgz" -C /path/to/parent catalog && tar tzf "my-project-catalog-$stamp.tgz" > /dev/null && echo "Backup is readable: my-project-catalog-$stamp.tgz"
```

The backup can hold secrets. The project folder may have some, such as an `.env` file. A `.compose/data/remote-auth.json` written by an older Compose also holds the secret that signed your paired devices. This version does not use that secret any more, but an older Compose that you start with the file does. Keep the backup where only you can read it, do not send or upload it, and delete it when you no longer need it. If it was ever shared and you go back to the older Compose, run `compose remote rotate-secret --yes` there and pair again.

Go on only when each command has printed `Backup is readable`. If one did not, there is no backup yet: read its error, for example a full disk, and repeat it.

A git commit alone is not enough if `.compose/` is ignored or not committed.

`compose roadmap durability backup` is only for enrolled workspaces. In an ordinary project it stops with "Expected an enrolled workspace" and points here. Use the folder copy.

## Restore a backup

1. Stop Compose. Never unpack a backup over a folder that Compose is using.
2. Check that the archive can be read, move the damaged folder aside under a new name, then unpack. Each step runs only when the one before it worked. Put the name of your archive in the first line:

```bash
backup=my-project-2026-12-24-101500.tgz
aside="my-project-aside-$(date +%Y-%m-%d-%H%M%S)"
tar tzf "$backup" > /dev/null && mv my-project "$aside" && tar xzf "$backup" && echo "Restored. The earlier folder is $aside"
```

If `Restored` is not printed, stop and read the error. When the move worked and the unpacking did not, the earlier folder is complete under its new name.

3. Do the same for each outside folder that needs it, in the folder that holds it. The project and its outside folders belong together: restore them from backups made at the same time.
4. Start Compose in the restored folder and check your features.
5. Bring over what is newer than the backup from the folder you moved aside: uncommitted files, features, statuses, ideas, open reviews, questions and decisions. Some of them exist nowhere else, because `.compose/` is usually not in git. Keep that folder until all of it is brought over and checked, not only the features.

If Compose stops at the start and the window says `vision-state.json cannot be read`, it has left that file unchanged. Repair the file or restore a backup, then start Compose again.

## Go back to an earlier version

1. Stop Compose and make a new backup as above, outside folders included. It is your way back to the newer version, so keep it apart from the backup you made before the upgrade. If `vision-state.json` is damaged, repair it first: an earlier version may start empty and replace it.
2. Install the version you want, by number, and check which one answers:

```bash
npm install -g @smartmemory/compose@0.7.3
command -v compose
compose --version
```

To see which version worked here before, look at the [release record](cli.md#compose-release): `compose release list`, or the Validate screen in the Review room.

Go on only when `compose --version` prints that number and its `root:` line lies in the folder that `npm root -g` prints. If not, another `compose` comes first on your `PATH`, often a link in `~/bin` to a git clone. Remove that link or move it behind npm's folder, open a new terminal and check again. `setup` and `init` would otherwise run the newer version.

3. Set up again with that version:

```bash
compose setup
cd my-project
compose init
```

4. Run `compose roadmap` and `compose start`.

Features, statuses, ideas and open reviews are in files that 0.7.3 reads too. It does not keep everything as the newer version wrote it:

- It writes `vision-state.json` again in its own form. It sorts tracker items into groups by its own rules, and of two entries with the same id it keeps one.
- It does not check `vision-state.json` first. It opens a damaged file as an empty tracker, and the next change replaces the file.
- A status change can list features twice in `ROADMAP.md` (see the next section).
- It does not show question and decision records (`.compose/data/records.json`) and leaves that file alone. They are back when you upgrade again.

Versions before 0.7.3 may keep less. When something is missing after you upgrade again, take it from the backup of step 1.

## Doubled roadmap rows after 0.7.3

In 0.7.3 a status change could list features twice in `ROADMAP.md`. After the upgrade, run this once:

```bash
compose roadmap generate
```

Your own paragraphs stay.

## Checking a clean npm install

`npm run test:npm-install` installs Compose from the npm registry into an empty temp directory with a fresh HOME (no sibling checkouts, no links), then runs `setup`, `init`, `feature`, `build` up to its first step and `start` with a headless load of the cockpit and the Stratum view. It needs network access and takes several minutes on a cold cache. `COMPOSE_NPM_SPEC` picks what to install (default `@smartmemory/compose@latest`, a tarball path works) and `COMPOSE_NPM_EXTRA` adds packages, for example local Stratum tarballs before they are published. Run it before a release: a sibling `stratum/` checkout hides a stale npm Stratum from every other test.

## Backwards compatibility

`compose install` runs both `init` and `setup` in sequence.


## Developing Compose and Stratum together

Execution profiles require Stratum MCP surface 17 or newer (tool restrictions,
reasoning settings, and acknowledged foreground cancellation). Compose checks the
connected server's advertised agent options before dispatch and refuses unsupported
settings with `UNSUPPORTED_AGENT_OPTIONS`.

The production resolver prefers an installed `@smartmemory/stratum` package over
an adjacent checkout. Editing Stratum source alone does not update that installed
runtime. For development, build the sibling and point both entrypoints at it:

```bash
cd ../stratum/ts
npm run build
cd ../../compose
export COMPOSE_STRATUM_TS_MCP_BIN="$(cd ../stratum/ts && pwd)/dist/mcp/main.js"
export COMPOSE_STRATUM_TS_CLI_BIN="$(cd ../stratum/ts && pwd)/dist/cli/stratum.js"
```

Keep both overrides together so the CLI and MCP inspect the same engine contract.
`node --test test/execution-runtime.test.js` exercises the production resolver and
real stdio/process boundaries without calling a model provider. Its SDK/CLI fixtures
replace inference only. Before publishing Compose, publish the matching Stratum
package and update Compose's dependency and lockfile to that release; a local
checkout or link is not a published dependency update.
