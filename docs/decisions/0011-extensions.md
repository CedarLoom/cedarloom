# 0011: Extensions, approved packages that run as child processes

## Context

CedarLoom's own code covers what every user needs. Further tools, such as an account switcher or a coding-style plugin, want CLI commands, app views, settings and checks of their own, and need one approved extension model instead of per-feature special cases. [0001](0001-plugin-and-cli-only.md) kept CedarLoom to a plugin and a CLI with no app; the CedarLoom app now shows a project and the watcher's work in the browser, and extensions need a place to show theirs.

## Decision

An extension is an owner-approved, pinned package declared by `cedarloom-extension.json` in its repository. Its code runs only as child processes that print JSON.

- **The manifest.** `cedarloom-extension.json` names the version of its form, the extension's id and version and what it adds: CLI commands, app views, actions, settings with their schema, agent plugins, providers, `checks`, each check naming the [flow points](0010-flow-as-code.md) it runs at, flows, and color themes. The manifest and its limits have a page of their own.
- **Install.** `cedarloom ext add` installs an extension in user scope, pinned to one commit. A project config may request extensions, an outside one by its git URL and full commit id; it never installs, updates or approves one.
- **Approval.** An extension shows a warning and needs its id typed back. The approval shows what the files load and run, as facts without a verdict. Any new commit, an update too, needs approval again, and the approved one stays in use until then. The extensions that ship with CedarLoom need none ([0025](0025-built-in-extensions.md)).
- **Running.** Each call of extension code is a child process with a scrubbed environment, a timeout and an output cap, and its JSON is checked against a schema. No extension code runs in the CLI's process, the watcher's process or the app.
- **The app is the view layer.** It draws an extension's views from the data its process prints, either on the extension's own tab or inside named built-in page slots ([0015](0015-app-extension-slots.md)). It runs no extension HTML or JavaScript.
- **Provider or extension.** A provider is a runtime role of the core: a capability of [0009](0009-providers-by-capability.md) such as an agent, a session or a sandbox, or the accounts capability this decision adds. An extension is how outside code reaches this machine and earns trust. An extension may bring a provider; the provider still keeps its capability's contract.
- **Skills and hooks.** Those every worker loads ship only as agent plugins inside an extension, replacing the separate worker plugin list.
- **Flows.** An extension ships [flow templates](0013-flow-templates-and-run-journal.md) with the skills their steps name. They are read only from the approved commit, or from the shipped files of an extension that comes with CedarLoom, and a run is bound to that commit: it ends once the extension is changed, removed, off or no longer approved. Only the user, owner or local config picks one, as its text steers workers that write code; an extension switches no flow on.
- **Scorers.** An extension's [scorer](../plugins/scorers.md) may only be a rubric. One that names a `command` is refused by name, as in a repository's folder: a command runs with the user's environment and no sandbox, so it counts only in the user's own folder.
- **Accounts.** Reading account usage is a capability of the `accounts` providers, `signed-in` built in and any other from an extension, not an extension special case.

This supersedes the rule of 0001 that no app ships. The rest of 0001 holds: the plugin and the CLI need no server, database or account, and the app is optional.

## Consequences

- A new tool joins through one manifest and one approval, with no CedarLoom code change.
- An extension cannot change a watcher decision: its checks add holds and findings at flow points only.
- The owner reviews code once per commit; an update that changes the code asks again.
- Approved extensions carry outside agent plugins and session, notify, accounts, batch and model-server providers (`<extension id>/<provider>`), each checked against the schemas CedarLoom holds for its capability.

## Rejected options

- **Extension code in-process.** Loading a module into the CLI, the watcher or the app would give it the process's secrets and memory, and a crash would take the host down.
- **HTML or JavaScript views in the app.** An iframe or a script would run outside code in the browser session that holds the owner's view of every repository.
- **Install by URL alone.** Without approval and a pinned commit, a push to the extension's repository would run new code on the next call.
- **Scorer commands after approval.** Script checks could be shared, but the approval would have to print and pin each command. Rubrics alone can be widened later without breaking an extension.
- **More providers instead.** A provider plays a fixed runtime role; commands, views and settings are no runtime role.
