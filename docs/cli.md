# CLI Reference

Reference for every top-level `compose` command and its subcommands. Source of truth: `bin/compose.js`, indexed from `lib/cli-commands.js`.

The Command Index below is generated from the command table and lists every shipped command. Deep-dives for the primary verbs follow.

## Command Index

<!-- Generated from lib/cli-commands.js (COMP-AUDIT-13). Every shipped command appears here. -->

### Getting started

| Command | Summary |
|---|---|
| `compose init` | Initialize Compose in the current project |
| `compose setup` (alias: `sync`) | Install/sync global Compose skills |
| `compose install` | Legacy bootstrap — runs init + setup |
| `compose import` | Scan an existing project and generate a structured analysis |
| `compose doctor` | Check external skill dependencies |
| `compose preflight` | Cheap setup checks (engine, project checks), --gate wraps a test run |
| `compose update` (alias: `upgrade`) | Pull latest compose, reinstall deps, refresh global skill |

### Features & roadmap

| Command | Summary |
|---|---|
| `compose new` | Kickoff a product (research, brainstorm, roadmap, scaffold) |
| `compose feature` | Add a single feature (folder, design seed, ROADMAP entry) |
| `compose roadmap` | Show roadmap status; generate/migrate/check ROADMAP.md |
| `compose triage` | Alias for `pipeline triage`: analyze a feature and recommend a build profile |
| `compose initiative-paths` | Print the initiative reading (lanes, longest remaining chains, blockers) as JSON |
| `compose qa-scope` | Show affected routes from a feature's changed files |

### Build & implement

| Command | Summary |
|---|---|
| `compose work-control` | Inspect scoped work, file requests and respond to review handoffs |
| `compose build` | Run a feature through the headless lifecycle (--preset fix\|plan for bugs and planning) |
| `compose builds` | List the build folders that were kept, inspect one, merge it again or discard it |
| `compose fix` | Alias for `build --preset fix`: run a bug through the bug-fix lifecycle |
| `compose plan` | Alias for `build --preset plan`: plan work into a roadmap from a prompt |
| `compose gsd` | Alias for `pipeline gsd`: per-task dispatch from a blueprint + Boundary Map |
| `compose pipeline` | View and edit the build pipeline; runners: pipeline gsd \| experiment \| triage |
| `compose experiment` | Alias for `pipeline experiment`: run an A/B model experiment from a spec |

### Lifecycle, gates & review

| Command | Summary |
|---|---|
| `compose gates` (alias: `gate`) | List and resolve pending gates |
| `compose loops` | Manage iteration loops for a feature |
| `compose guard` | Manage the canon guard and drift detection |
| `compose validate` | Validate feature/project artifacts against contracts |
| `compose record-completion` | Record a completion bound to a commit SHA (flips status to COMPLETE) |
| `compose verify` | Run the project's declared user flows (verify.flows), or --show what a completion proved |
| `compose release` | What happened to one exact version: packed \| add \| check \| list |
| `compose lineage` | PROV-O artifact lineage: stamp \| stale \| show |
| `compose context` | Show the build decision log |

### Vision, ideas & tracking

| Command | Summary |
|---|---|
| `compose items` | List vision items from local state (no server) |
| `compose ideabox` | Capture, review, and promote product ideas |
| `compose judgment` | Judgment records: trace a position's causal ancestry |
| `compose metrics` | Report dispatch, settlement, and triage metrics |
| `compose lesson-history` | Read local Stratum guidance, decisions and observed outcomes as JSON |
| `compose process` | Write the Process view pointer page (publish) |
| `compose tracker` | Tracker provider status and op-log sync |

### App, integrations & runtime

| Command | Summary |
|---|---|
| `compose start` | Start the compose app (UI + API) for this project |
| `compose remote` | Manage remote access: pair, list, revoke, status |
| `compose smartmemory` | Sync feature-events/journal/artifacts into SmartMemory |

### Maintenance & info

| Command | Summary |
|---|---|
| `compose migrate-state` | Run pending feature.json state migrations |
| `compose migrate-anon` | Promote anonymous ROADMAP rows to typed features (interactive) |
| `compose hooks` | Manage Claude Code hooks (install \| uninstall \| status) |
| `compose version` (alias: `--version`, `-V`) | Print compose version, git SHA, and install root |

## Subcommands

The index above lists top-level commands. These take a subcommand as their first argument (read from the dispatch in `bin/compose.js`, `compose <command> --help` or the command's own usage line has the flags).

| Command | Subcommands |
|---|---|
| `compose roadmap` | none (show status), `generate` (alias `gen`), `add`, `migrate`, `check`, `promote-issue`, `xref-sync`, `xref-push`, `graph` |
| `compose guard` | `init`, `verify`, `install`, `uninstall`, `status`, `descriptors`, `sign`, `enrol` |
| `compose hooks` | `install`, `uninstall`, `status` |
| `compose builds` | none or `list`, `inspect`, `merge`, `discard` |
| `compose gates` | `report`, `answer`, `list`, `resolve` |
| `compose loops` | `add`, `list`, `resolve` |
| `compose release` | `packed`, `add`, `check`, `list` |
| `compose lineage` | `stamp`, `stale`, `show` |
| `compose context` | `decisions` |
| `compose items` | `list` (default), `show` |
| `compose ideabox` | `add`, `list`, `promote`, `kill`, `resurrect`, `set-aside`, `reopen`, `duplicate`, `not-duplicate`, `pri`, `discuss`, `triage`, `render`, `adopt-file`, `discard-edits` |
| `compose judgment` | `trace <slug>` |
| `compose process` | `publish` |
| `compose smartmemory` | `sync` |
| `compose tracker` | `status`, `sync` |
| `compose remote` | `pair`, `list`, `revoke`, `revoke-all`, `rotate-secret`, `status` |
| `compose pipeline` | `gsd`, `experiment`, `triage` runners, or no argument to view and edit the build pipeline |

Environment: `PORT` (API server, default 4001), `AGENT_PORT` (agent server, 4002) and `VITE_PORT` (UI, 5195) move the ports `compose start` and `scripts/cockpit.sh` use.

## Workflow

### `compose new`

Kickoff a new product. Runs the full kickoff pipeline (research, brainstorm, roadmap, scaffold).

```bash
compose new "Structured log analyzer CLI for JSON-lines files"
compose new "REST API for managing team todo lists" --auto
compose new "OAuth2 provider library" --ask
compose new "..." --from-idea IDEA-42
```

**Arguments:**
- First argument: product description (quoted string)
- `--auto` — skip the questionnaire entirely
- `--ask` — re-run the questionnaire (uses previous answers as defaults)
- `--from-idea <ID>` — pre-populate intent from a promoted ideabox entry

Auto-initializes the project if `.compose/` doesn't exist. Reads existing context from `README.md`, `package.json`, `pyproject.toml`, `Cargo.toml`, and any prior `project-analysis.md` from `compose import`. Loads `pipelines/new.stratum.yaml` as the kickoff spec.

### `compose import`

Scan an existing project and generate a structured analysis at `docs/discovery/project-analysis.md`.

```bash
cd existing-project
compose import
```

Walks the file tree (max depth 4, ignoring `node_modules`, `.git`, etc.), reads key files (`README.md`, `package.json`, config files, top-level source files), and dispatches Claude to produce:
- Project overview (what it does, language, maturity)
- Architecture map
- Feature inventory with suggested codes
- Patterns and conventions
- Gaps and opportunities
- Suggested roadmap

The generated analysis is automatically consumed by `compose new` as context.

### `compose feature`

Add a single feature with folder structure, seed design doc, and ROADMAP entry.

```bash
compose feature LOG-1 "CLI tool for parsing JSON-lines log files"
compose feature AUTH-2 "Add OAuth2 login flow with PKCE"
```

Creates:
- `docs/features/<CODE>/design.md` — seed design doc
- Appends a row to `ROADMAP.md` with the feature code and PLANNED status
- Updates the project description in ROADMAP if still placeholder

### `compose roadmap`

Manage the roadmap representation across `ROADMAP.md` and per-feature `feature.json` files.

```bash
compose roadmap generate              # regenerate ROADMAP.md from feature.json files (alias: gen)
compose roadmap migrate               # extract ROADMAP.md rows into feature.json files
compose roadmap migrate --dry-run     # preview without writing
compose roadmap migrate --overwrite   # replace existing feature.json files
compose roadmap check                 # verify feature.json ↔ ROADMAP.md consistency
```

### `compose build`

Run a feature through the headless build lifecycle. Main execution command.

```bash
compose build FEAT-1
compose build FEAT-1 --quick            # trimmed lifecycle (design → implement → ship) for small additive work
compose build FEAT-1 FEAT-2 FEAT-3      # batch build, multiple codes
compose build STRAT-COMP                # prefix match — builds all features whose code starts with STRAT-COMP
compose build --all                     # build all PLANNED features in dependency order: the rows of the roadmap's tables, then its "### CODE — Title" headings
compose build --all --dry-run           # print the planned batch order, do not execute
compose build FEAT-1 --skip-triage
compose build FEAT-1 --cwd /path/to/repo
compose build FEAT-1 --team fable-astra   # Fable planning/assessment, Codex waves, fresh Astra review
compose build FEAT-1 --template api
compose build --abort                   # abort the active single build
compose build FEAT-1 --abort            # abort a specific feature's build
```

**Flags:**
- `--quick` — trimmed lifecycle (design → implement → ship, single design gate) for small-but-real additive work; selects the `build-quick` pipeline. Single-feature only; mutually exclusive with `--template` and batch builds. Phase-7 enforcement (review loop, coverage sweep, generated-test review, TDD) is preserved — only phase ceremony shrinks. See COMP-BUILD-QUICK.
- `--abort` — abort the active build (cannot combine with batch flags). Since 0.5.0 this is a real cancel: it asks the stratum engine to cancel the flow first (which kills every flow-tagged agent's process group, including agents dispatched by another process), waits a bounded time for the build driver to write its own terminal record, and only then falls back to local cleanup. It exits 0 only when the build is durably stopped; a refusal (no active build, feature mismatch, already terminal, flow not found, run lock held, engine dispatch active, transport failure, ownership lost) exits 1 and prints the reason. No patch captured after the cancel is merged: an applied merge is reversed and journaled with `rollbackReason: cancelled`. Ctrl+C / SIGTERM on the build process runs the same teardown and exits 130 / 143. Knobs: `COMPOSE_ABORT_RETRIES` (default 2), `COMPOSE_ABORT_LOCK_WAIT_MS` (10000), `COMPOSE_ABORT_DRIVER_WAIT_MS` (20000), `COMPOSE_CANCEL_TIMEOUT_MS` (15000), `COMPOSE_TEARDOWN_DRAIN_MS` (10000); `COMPOSE_FLOW_TAGGING=0` is the kill switch that drops flow tagging (agents then fall back to the pre-0.5 behaviour and cannot be cancelled cross-process).
- `--all` — build every `PLANNED` roadmap entry in dependency order
- `--dry-run` prints the order with `--all`, multiple codes, or a prefix match. The preview runs without initialization.
- `--skip-triage` — skip the triage step (single build only)
- `--cwd <path>` — agent working directory, for cross-repo features
- `--team <name>` — bundled team preset: `feature`, `research`, `review`, or `fable-astra` (single build only; mutually exclusive with batch builds and `--template`). `fable-astra` loops through independent implementation/repair waves and ships one base-parent commit on completion; see [the loop and limits](pipelines.md#fable-astra-wave-loop).
- `--template <name>` — pipeline template name (single build only)
- `--cost-ceiling-usd <amount>` (or `--cost-ceiling-usd=<amount>`) — finite positive USD limit for a single build whose sidecar enables `_costCeiling`; rejected for batch builds. Overrides the configured input/default without changing the profile revision digest. Exceeding it pauses at the configured gate for a human, including under skip/flag policies. Resume interactively with `compose build FEAT-1 --resume --cost-ceiling-usd 200`, then explicitly choose approve/revise/kill; raising the limit alone does not resolve the held token. See [wave accounting and integration status](pipelines.md#cost-ceiling-and-checkpoint-recovery).
- `--resume` — resume the feature's active/resumable flow, preserving its pinned profiles and checkpoint evidence.
- `--fresh` — start a new flow and remove only the previous flow's recorded `compose/wave/<flowId>` ref with an expected-tip check. Mutually exclusive with `--resume`; both are single-build options.

A "prefix" feature code is one without a trailing digit; it matches every feature whose code begins with that string. Single-code build dispatches via `lib/build.js`; batch dispatches via `lib/build-all.js`. Auto-runs `compose init` if the project lacks `.compose/compose.json` or `pipelines/build.stratum.yaml` (or, with `--quick`, `pipelines/build-quick.stratum.yaml` — so a workspace initialized before the quick pipeline existed re-seeds it). Active build state lives in `.compose/data/active-build.json`.

### `compose builds`

A build works in its own private copy, see [Private builds](private-builds.md). When its result could not be merged, the copy stays.

```bash
compose builds                        # kept folders with size, age, reason and what you can do
compose builds --json
compose builds inspect <id> [--json]  # its changes, the destination and a review value for each action
compose builds merge <id>             # merge a finished build again, no agent runs
compose builds merge <id> --review <mergeReview>
compose builds merge <id> --approve <commit>
compose builds discard <id> --yes     # delete the folder with its unmerged work
compose builds discard <id> --review <discardReview> --yes
```

With `--review`, Compose refuses the action when the copy, its receipt or, for a merge, the destination changed since the inspection.

### `compose fix`

Run a bug through the bug-fix pipeline (`pipelines/bug-fix.stratum.yaml`): reproduce → diagnose → bisect → scope_check → fix → test → verify → retro_check → ship. Thin delegation to `runBuild()` with `template='bug-fix'`. The pipeline owns iteration (test step `retries=5` plus `ensure passing==true`; retro_check enforces a hard stop at attempt 2 for visual/CSS bugs and flags fix chains).

```bash
compose fix BUG-12
compose fix BUG-12 --resume
compose fix --abort
compose fix BUG-12 --cwd /path/to/repo
```

The bug description must exist at `docs/bugs/<bug-code>/description.md`. If absent, `compose fix` scaffolds a stub and exits 1 so you can fill it in before retrying. Auto-runs `compose init` if `pipelines/bug-fix.stratum.yaml` is missing.

## Pipeline editing

### `compose pipeline`

View and edit `pipelines/build.stratum.yaml`.

```bash
compose pipeline show
compose pipeline set <step> --agent codex
compose pipeline set <step> --mode gate
compose pipeline set <step> --mode review
compose pipeline set <step> --retries 5
compose pipeline add --id lint --after execute --agent claude --intent "Run linter"
compose pipeline remove <step>
compose pipeline enable <step> [step...]
compose pipeline disable <step> [step...]
```

See [Examples and Pipeline Editing](examples.md) for full details on each subcommand.

## Triage and QA

### `compose triage`

Classify a feature into a complexity tier and persist the profile + tier to `feature.json`.

```bash
compose triage FEAT-1
```

Reports: tier, rationale, profile (per-axis scores), and signals (file paths found, task count, security paths, core paths). Creates `feature.json` if absent; otherwise updates `complexity`, `profile`, and `triageTimestamp`.

### `compose initiative-paths`

```bash
compose initiative-paths --json
```

Prints the reading behind Overview, Dependencies, Initiatives: the same loader, calculation and contract (`contracts/initiative-paths.schema.json`) as `GET /api/initiative-paths`. It reads the workspace's `.compose/initiative-graph.json` and the records, build plans, jobs and briefs it names. It never fetches and never writes. Build plans of every project share one folder, so a plan is used only when the config's `plans` list names it (`{"wave": "<PLAN-ID>", "source": "<source>"}`, where the optional `source` names the record source it builds) or its units folder is this project's own or one of its sources' repository. Any other plan that names one of the same codes is reported as a record problem and not used. Warnings go to stderr. The exit code is 0 for a usable reading (with or without warnings), 1 when the workspace has no usable config, 2 for a usage error.

### `compose qa-scope`

Map a feature's `filesChanged` set to affected routes.

```bash
compose qa-scope FEAT-1
```

Reads `feature.json` and prints the framework, docs-only flag, affected routes, and unmapped files. With affected routes, it checks for parent and sibling pages among the mappings in `.compose/routes.yaml` or `compose.routes.yaml`. The count covers only those configured routes. Without a route inventory it reports the missing check and exits with status 1. If `filesChanged` is empty, it suggests running a build first.

## Tracking

### `compose ideabox`

Idea management CLI. Ideas are stored as git-tracked records under `docs/product/fluid/records/`, and `docs/product/ideabox.md` (default) is a **generated projection** of them. Edit ideas with the subcommands below, never by editing that file: it is rewritten on every change and a hand edit is discarded.

```bash
compose ideabox add "Short title" [--desc "..."] [--cluster <name>]
compose ideabox list
compose ideabox triage
compose ideabox pri <ID> <priority>
compose ideabox discuss <ID> "comment"
compose ideabox promote <ID>
compose ideabox kill <ID> "reason"
compose ideabox set-aside <ID> "reason" [--revision REV]
compose ideabox reopen <ID> [--revision REV]
compose ideabox duplicate <ID> <ORIGINAL-ID> [--revision REV]
compose ideabox not-duplicate <ID> [--revision REV]
compose ideabox render
```

`promote` records a `promoted_to` link on the idea's record and may scaffold a feature folder with `feature.json`. It does not append to `ROADMAP.md` directly; use `compose roadmap generate` afterward if you maintain `ROADMAP.md` from `feature.json` files.

### `compose gates`

Gate audit log report (COMP-OBS-GATELOG).

```bash
compose gates report                                    # last 24h, text format
compose gates report --since 7d
compose gates report --since 1h --feature FEAT-1
compose gates report --format json
compose gates report --rubber-stamp-ms 3000
```

**Flags:**
- `--since <window>` — `24h`, `7d`, `1h`, or an ISO date (default 24h)
- `--feature <code>` — restrict to one feature
- `--format text|json` — output format (default text)
- `--rubber-stamp-ms <N>` — threshold below which a gate decision counts as rubber-stamped (default 3000ms)

Reports per-gate stats: total decisions, approve/deny/interrupt percentages, median decision time, and a rubber-stamp percentage. Gates with rubber-stamp >50% are flagged in the text view as candidates for downgrade to a flag or skip.

### `compose loops`

Open-loop tracker (COMP-OBS-LOOPS). Communicates with the running compose server (default `http://127.0.0.1:4001`, matching `COMPOSE_PORT`/`PORT`; override via `COMPOSE_URL`).

```bash
compose loops add --feature FEAT-1 --kind decision --summary "Pick auth provider" [--ttl-days 14] [--parent-branch <bid>] [--discussion <address>]
compose loops list --feature FEAT-1 [--include-resolved] [--format json]
compose loops resolve <loopId> --feature FEAT-1 --note "Picked Clerk" [--discussion <address>]
```

Each question keeps the version it is about, once when it is opened and once when it is closed: the commit the project was on, whether there were uncommitted changes, and a mark of the feature's plan. `list` prints it. A question from before this was recorded says `version unknown`. `--discussion` is an optional link to where it was talked about, a web address or an address of this Compose (`/?view=...`). Closing a question answers no gate.

`--feature <code>` is required on every subcommand.

## Completion

### `compose record-completion`

Record a typed completion against a commit SHA. Wraps `record_completion` (MCP) for shell use.

```bash
compose record-completion <FEATURE_CODE> --commit-sha=<full-40-hex> [--tests-pass=true|false] [--notes='...'] [--files-changed-from-stdin] [--no-status] [--force] [--idempotency-key=<key>]
```

**Arguments:**
- `<FEATURE_CODE>` (positional, required)
- `--commit-sha=<sha>` (required) — full 40-char hex SHA. Short prefixes are rejected on write (use `git rev-parse HEAD`).
- `--tests-pass=true|false` — default `true`.
- `--notes='...'` — single-line provenance text.
- `--files-changed-from-stdin` — read newline-separated paths from stdin.
- `--no-status` — record only; do not flip feature status to COMPLETE.
- `--force` — replace an existing record on the same `(feature_code, commit_sha)` in place.
- `--idempotency-key=<key>` — caller-supplied retry key.

Writes the record to `feature.json` `completions[]` and (when `--no-status` is omitted) flips status to `COMPLETE` via `set_feature_status`. Stale state on partial-write failures surfaces typed via `STATUS_FLIP_AFTER_COMPLETION_RECORDED` with `Caused by [...]`.

When the project declares a `verify` block (see [configuration](configuration.md#verify-block)), the
flows that cover the changed files run first, with progress lines on stderr (stdout stays the JSON
result). A flow that fails refuses the completion and writes nothing, whatever `--tests-pass` says:
`Refused at verify:` then `FLOW_FAILED <id>: ...`, `FLOW_SETUP_ERROR <id>: setup problem, nothing was
tested (...)`, `FLOW_TIMEOUT <id> after <n> s: ...` or `VERIFY_CONFIG_INVALID: ...`, each with its log
path. Without the block the command behaves exactly as before.

### `compose verify`

Run the declared user flows by hand, or read what a completion proved.

```bash
compose verify                                   # every declared flow
compose verify --flow pipeline-roundtrip         # one flow
git diff --name-only HEAD~1 | compose verify --files-changed-from-stdin   # the flows covering those files
compose verify --feature FEAT-1 --commit-sha=<40 hex>   # bind the receipts to a feature and commit
compose verify --show FEAT-1                     # the latest completion's flows, receipts and logs
```

Prints one line per flow: `PASS <id> (n of n expected lines) ev:<id>`, `FAIL <id>: FLOW_FAILED, ...`,
`SETUP-ERROR <id>: FLOW_SETUP_ERROR, ...` or `TIMEOUT <id>: FLOW_TIMEOUT, ...`, then its log path. Exit 0
when every flow passed, 1 when one did not, 2 on a usage or config error. `--show` lists each flow of the
feature's latest completion (verdict, evidence id, commit, log) and re-checks that the receipt's line is
still in the log, then any later runs not bound to a completion. `--workspace <id>` picks the workspace as
other commands do.

### `compose hooks install|uninstall|status`

Manage the opt-in git post-commit hook that auto-records completions from `Records-completion: <CODE>` trailers.

```bash
compose hooks install [--force]
compose hooks uninstall
compose hooks status
```

**Behavior:**
- `install` reads `bin/git-hooks/post-commit.template`, substitutes `__COMPOSE_NODE__` (current `node` binary, absolute) and `__COMPOSE_BIN__` (absolute path to `bin/compose.js`), and writes the result to `<repo>/.git/hooks/post-commit` with mode 0755. Refuses to overwrite a foreign post-commit without `--force`. Idempotent on re-run if the marker matches.
- `uninstall` removes the file iff its content matches the compose marker.
- `status` reports `installed (current) | installed (stale paths — re-run install) | foreign | absent`.

**Trailer format** (case-insensitive header):

```
Records-completion: COMP-FOO-1
Records-completion: COMP-FOO-1 tests_pass=false
Records-completion: COMP-FOO-1 notes="partial — backfill deferred"
```

Multiple trailers call `record_completion` in order. A bare trailer leaves the test result to the completion gate. Use `tests_pass=true` or `tests_pass=false` to supply an explicit result. Unknown qualifiers produce a warning. A refused completion is reported on stderr and in `.compose/data/post-commit.log`. The hook attempts the remaining trailers and exits nonzero if any recording failed. Git keeps the commit.

**Path independence:** the installed hook calls the absolute `node` and `bin/compose.js` paths baked in at install time. It does not require `compose` or `node` on PATH. Re-run `compose hooks install` after a compose upgrade to refresh the paths.

#### The check before a push

`compose hooks install --pre-push` installs a second hook. It runs the tests that your push touches and stops the push when one is red. `COMPOSE_PREPUSH_FULL=1 git push` asks for every test file instead.

Only the pushed commit is tested. The push is refused, with one sentence and without a test run, when a file here is not as in the commit, or when the pushed commit is not the one checked out. A push that only brings texts for people needs no test: `.md` and `.txt` files under `docs/` or at the top of the repository, and pictures under `docs/`. Data and code under `docs/`, and a text beside code, count as content.

A test that is known green on this content does not run again. Every run of the hook records the result of each test file, on which commit, and with which Node, Stratum engine, installed package versions and checkouts beside this one (Cadence, Stratum and Wiki screens). The next push leaves out a test file when one of these records has it green and nothing that changed since reaches it. The line before the run says how many tests run, how many more are known green and from which commit.

These run again:

- the test files that changed, and the tests that import or name a changed file, also through a helper or a program
- the tests that can read a changed data file: they name it, its folder, or a path that is put together in the code. An `import()` with a computed path reads its whole folder. A file name without its folder counts only when no code names that folder, and a text that product code only compares with is no path
- the tests that use a package whose installed version changed, also through another package, and the tests that load the screens of a checkout beside this one that changed
- every test marked `tree-wide`, and every test of a kind whose setup file or runner configuration changed, as soon as a file other than a text for people differs
- every file that was red or did not end, and every file with a skipped or todo test: a test that did not run has no result

The list of tests says for each file why it was picked and why it is not known green.

A red result takes back every older green one of that file. A result stays with the commit it was measured on, so results of several runs add up. Nothing counts from a run that was broken off, or during which a file, the commit, a package or the engine changed. Such a run is red. Another version of Node, other engine code, and other packages or test scripts in `package.json` make the older results unusable. When no result counts, the hook prints the reason after `none is known green`. If something changes between the choice of the tests and their start, the push stops and asks you to push again.

A full run leaves out what is known green and names it. It can do so when the `test` scripts of `package.json` are the ones of this repository. Any other `npm test` runs as it is, and counts for no later push, because nobody knows which files it ran.

The records are in `~/.compose/prepush-results/<package name>/`, shared by all clones and worktrees on this computer, and are removed after 30 days. Delete the folder to start over. `COMPOSE_PREPUSH_STORE` names another folder. `bin/prepush-select.js --take <results.json>` adds the results of another machine, file by file. The caller has to check that run first.

## Setup

### `compose init`

Project-local initialization. Creates `.compose/`, detects agents, registers the MCP server, scaffolds `ROADMAP.md` and pipeline specs.

```bash
compose init
compose init --no-stratum
compose init --no-lifecycle
```

### `compose setup` (alias: `compose sync`)

Global skill and MCP registration. Installs **all** compose-owned skills (`/compose`, `/context-budget`, the Stratum skill, …) to every detected agent's skill dir, then registers stratum-mcp. At the end, runs an external-dependency check (see `compose doctor`) and prints actionable install hints for any missing required external skill or command.

Idempotent — re-run it after editing or adding skills locally to re-sync them. `sync` is an alias that names that job more clearly; it does **not** fetch a new version (use `compose update` for that).

```bash
compose setup     # or: compose sync
```

### `compose install`

Backwards-compatibility shim: runs `compose init` followed by `compose setup`.

```bash
compose install
```

### `compose doctor`

Verify external skills and commands the lifecycle relies on (e.g. `superpowers:*`, `interface-design:*`, `codex:review`, `refactor`, `update-docs`). Authoritative dep list lives in `.compose-deps.json` at the package root.

```bash
compose doctor              # human-readable report
compose doctor --json       # machine-readable, full dep records
compose doctor --strict     # exit 1 on any missing required dep (use in CI)
compose doctor --verbose    # also list scanned filesystem paths
```

### `compose preflight`

Cheap setup checks, run before anything expensive (COMP-SETUP-PREFLIGHT-1). A failure is a **setup** result with its own wording and exit code, never a test failure, and nothing is retried automatically.

```bash
compose preflight            # one line per check with its result and time
compose preflight --json     # the same, machine-readable
compose preflight --gate --log .compose/data/pre-push.log -- npm test
                             # checks, run lock (if opted in), run the command into the log,
                             # then re-check the engine (what the pre-push hook runs)
```

Checks: the built-in **`stratum-engine`** check (the Stratum engine file Compose runs, from the installed `@smartmemory/stratum` `dist/`, without falling back to the sibling `src/` the way the runtime resolver does. The CLI is probed to be sure it runs), then any project checks from `verify.preflight.checks` (see `docs/configuration.md`). `--gate` skips the engine check in a repository that depends on neither `@smartmemory/stratum` nor `@smartmemory/compose`, because its tests never load it.

| Exit | Meaning |
|------|---------|
| 0 | all checks passed (with `--gate`: the command passed) |
| 78 | `SETUP-FAIL`: a check failed. With `--gate` the command never started |
| 75 | `SETUP-BUSY`: `--gate` only, another verification run holds the repository (`verify.preflight.exclusive_runs`) |
| 79 | `SETUP-INVALID`: `--gate` only, the engine changed during the run and every red named it. The output prints a command that reruns only those files |
| other | `--gate` only, the command's own exit code (a product red). Setup-invalid files, if any, are still listed |

`compose build` runs the same checks (engine existence and fingerprint, plus project checks) after planning and before the first agent dispatch, the Codex worktree probe included. A failure stops the build with `failureReason: setup:<check id>` in build history, starts no fix iteration and charges no iteration budget. At the end of a build the engine is re-checked. A change prints a `SETUP-INVALID` line and emits a `setup_invalid` build-stream event.

`COMPOSE_SKIP_PREFLIGHT=1` skips every check (one WARNING names them). The run lock is not a check and is unaffected.

## Server

### `compose release`

What happened to one exact version: reviewed, checks, merged, packed, published, installed, served, deployed, read back, rolled back. A version is a commit plus the fingerprint of the package made from it, because two builds can carry the same number. The record is shown under Validate in the Review room and by `compose release list`. The command records and shows. It never publishes, deploys or rolls back.

```bash
npm pack && compose release packed smartmemory-compose-0.8.0.tgz
compose release add deployed --commit 1a2b3c4 --environment app.example.com --by deploy-job --receipt '<json>'
compose release check https://app.example.com --package 5f0c9a1b2c3d
compose release list
compose release list --destinations
```

- **Each destination is read on its own.** `--destinations` adds, under each version, what each environment has: failures, claims, a read back that is missing after a deployment, and evidence that names only the commit. Use it with `--json` for the same breakdown as data. Without the option the output is unchanged.

- **Compose records itself:** a package file (`packed`), an installation (`compose init`, `install`, `update`, or the first start that finds it), the first start of a version (`served`), and going back to a version that was in place before (`rolled_back`, on the version that was left). Reviews, checks and merges are read from the work journal, the recorded runs and Git. A source folder is no package and leaves no record.
- **Another tool hands in a step** with `add`. With `--receipt` (or `--ev` for a receipt that is already recorded) it is evidence: the answered line must be in the log and name the commit. A receipt for another commit is refused. Without a receipt the step is kept as a claim and shown as one.
- **`check`** asks a running Compose for its version, commit and package (`GET /api/health`, not answered in remote mode) and records the answer. If it runs another version, that failure stays in the record and the command exits 3.
- **`add read_back --check health|sign-in|workflow`** says what was looked at. A passing check clears only a failure of its own kind.
- **`add rolled_back --to <fingerprint>`** names the restored package. The receipt must name it too. It reads as restored after a later `add read_back --check workflow` in the same place.
- **`add published --package <fingerprint>`** takes the line `Verified publication {...}` of the release workflow as its receipt. Leave `sha` and `repo` out of that receipt.
- A failed step (`--failed`) stays beside a later success. An address on this computer is never called a deployment.
- `npm pack` writes the commit into the package. A package made before this existed says "commit unknown", unless it repeats exactly one folder of a registered repository.

### `compose start`

Launch the Compose supervisor: web UI, terminal, agent, and API server.

```bash
compose start
COMPOSE_TARGET=/path/to/project compose start
```

Resolves the project root from the current working directory upward, or uses `COMPOSE_TARGET` when set. Errors out if the resolved root has no `.compose/compose.json`.

If another program holds one of its ports, Compose leaves that program running, does not start, and says which program holds which port and how to choose another one. It ends only processes it started itself for the same project (left over after a crash, say). `compose start --help` lists the options. An option it does not know is refused and nothing starts.

Ending `compose start` (Ctrl-C, `kill`, or closing its terminal) also ends the servers it started, and no other program. This can take a few seconds.

For npm installs, the API server serves the prebuilt cockpit at `http://localhost:4001`; Vite is not installed or needed. Source checkouts run the Vite development server at `http://localhost:5195` for HMR and require their development dependencies to be installed with `npm install`.

`render` rewrites `docs/product/ideabox.md` from the records without changing any of them. It is
the repair path: every command writes its record before regenerating the file, so if the file is
stale, missing, or was edited by hand, `render` brings it back into line.

On first use in a project that already has a hand-written `docs/product/ideabox.md` and no records
yet, the ideas in that file are imported once, keeping their existing `IDEA-N` numbers. If the file
contains ideas that have no record behind them and records already exist, the command stops and
names them rather than overwriting the file.

The cockpit's ideabox write endpoints return 409 while this migration is in progress. Reads are
unaffected.

Ideas are stored by the **local** fluid provider by default, which is what you want.
Setting `fluid.provider: "smartmemory"` in `.compose/compose.json` is not recommended for
the ideabox yet: that provider does not serialize handle allocation, so two writes at once
can be given the same idea number and one of them is lost, and an import interrupted by a
network error cannot be re-run. Compose prints a warning if you configure it. Tracked as
`COMP-FLUID-SEAM-GUARANTEES`.

## Lesson history

Run `compose lesson-history` in the selected workspace or supply `--workspace=<id>`. The command prints a [local JSON snapshot](features/COMP-ROOM-LEARNING/design.md#workspace-lesson-history). It includes proposals, reviews, reported use and the runs without a lesson when the installed Stratum records them. It requires Stratum with the evidence command. A nonzero exit means the selected history could not be verified.
