# Security alert run

The project bot's run of the `<owner/repo> security alert` rule ([Automations](setup-bots.md#automations)), whose prompt names `<owner/repo>` and the result file; no clone. [SOUL.md](SOUL.md) holds first.

1. `node <skill folder>/security.mjs <owner/repo> > <result file with .json for .md>`: each open alert with `fix` (a Dependabot alert with a patched version in a private repository) or `report`, and each alert kind it could not read.
2. Report in the result file, written with the file tool: per alert its kind, number, link and action, with the package, manifest and version for a `fix`; each unread kind with its error. Dismiss, close or post nothing: the project bot files the fixes, and every alert stays in the owner's view.
3. Memory in `maintain-memory.md` as step 4 of [bot-maintain.md](bot-maintain.md) says, the alert keys for what this run changed.
