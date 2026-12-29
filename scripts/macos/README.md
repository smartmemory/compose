# Compose for macOS

[Run the cockpit](../../README.md#run-the-cockpit) · [Shared navigation](../../docs/features/COMP-V21-1/plan.md)

Open the local Compose checkout in a Mac window without leaving a terminal open. The window uses the same API, project and agent server as the browser. Its website storage is local to the Mac app. A browser tab keeps its own navigation history, drafts and display choices. External website links open in the default browser. For tools that generate a new tab, such as map export, first use **View → Open in Browser**.

## Install from a checkout

Use macOS 13 or later with the Xcode command line tools, an initialized project and the dependencies of the source checkout installed. From the Compose source directory, run the following with your project’s actual path.

```sh
python3 -B scripts/macos/build.py --project /path/to/project
open "$HOME/Applications/Compose.app"
```

Choose **Options → Keep in Dock** on the Compose icon. The installer builds a local, ad hoc signed app for this Mac. It leaves your login items alone. It will not overwrite another app. To rebuild, quit the window and move the existing app aside first. Updating the checkout does not require rebuilding the window unless the launcher changes.

The app uses the Node executable selected at installation and a small search path. To add a directory for local commands, repeat `--tool-path /absolute/bin/folder`. Use `--node /absolute/path/to/node` for a particular Node installation. To move the local API, agent and interface together, use `--ports 4001 4002 5195` with the three desired port numbers. The source directory, project, ports and tool paths are stored in the app. The launcher does not copy shell credentials. A Dock start may leave optional integrations such as Wiki, Recall or agent-backed Git access unavailable. To use your configured service, start it as usual and then open the Dock window.

## Open, check or stop

Opening the app reuses the running project. When it is offline, the launcher starts the ordinary Compose CLI in the background after checking the project and ports. The interface can open while Fleet is still reading. Closing the window leaves the service running. Use **View → Reload** after an update or **View → Open in Browser** for the current page.

```sh
service="$HOME/Applications/Compose.app/Contents/Resources/compose-service"
"$service" status
"$service" start
"$service" stop
```

Status gives the address, project and log. The launcher keeps its own process record and log in `~/.compose/run/desktop.pid` and `~/.compose/run/desktop.log`. It leaves normal project file permissions unchanged. Use the command that started the service to stop it. The separate `scripts/cockpit.sh` command manages only its own starts. Stop requests a graceful shutdown only after checking that the recorded CLI process is the parent of this checkout’s supervisor for the selected project. Finish any active work first. A different project, a conflicting listener or an unconfirmed process needs separate attention.

An updater may create `~/.compose/run/updating` before stopping the service. The Dock window waits while this marker is less than 15 minutes old. The updater can run `start --finish-update`, check readiness and then remove its own marker. Do not share a checkout between two supervisors.

## Remove the app

Finish active work and quit the window. If the Dock started the service, run the app’s `stop` command above before removing the app. Check that `status` reads **Stopped**. If you opened an existing service, leave it running or use its original command to stop it. In Finder move `~/Applications/Compose.app` to the Trash, then choose **Options → Remove from Dock** if the icon remains. Keep the project, its history and the source checkout.

## Verify

Run `npm run test:macos` from a disposable copy of the source checkout on macOS. This suite runs separately from `npm test` because the supervisor records its process in the source checkout. The test starts real Compose services with a private home, project and nondefault ports. It checks concurrent opens, restart coordination, the update marker, project permissions, a mismatched process record, coexistence with the terminal launcher and an unrelated project. Confirm the window separately with the project name, grouped navigation, reopening from the Dock and keyboard commands. Neither step requires answering a live question.
