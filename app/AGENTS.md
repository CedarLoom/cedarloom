# AGENTS.md

The rules in the repository's [AGENTS.md](../AGENTS.md) hold here too, its check before every push included.

## Commands

Node.js 26, pnpm and uv. Run these in `app/`.

- `pnpm run <name>`: one gate, such as `typecheck`, `lint`, `test`, `jscpd` or `licenses`. `format` writes. Keep `run`: `pnpm licenses` is built in.
- `pnpm run api`: after a change to server routes or schemas. Commit the two files it writes.
- `pnpm run contract`: after a change to a reader of a promised `cedarloom --json` document. Commit the schemas it writes in `cli/contract` ([JSON contract](../cli/README.md#json-contract)).

Read the area guide before changing its area:

- [Build, CI and releases](docs/agents/build-and-ci.md): the `packed` check, build, CI, versions.
- [Design](docs/design/README.md): the design each page is built to, and the checks each page passes.
- [UI tests and screenshots](docs/agents/ui-tests.md): Playwright e2e, the order in which to take new pictures, showcase images, site app pages.
- [Messages](docs/agents/messages.md): any text a user reads, in `en.po` and `de.po`.
- [Layers](docs/agents/layers.md): a new package dependency, or an import typecheck or Oxlint refuses.
- [Gates and licenses](docs/agents/gates.md): a failing gate or a new dependency.

## Code

- Reuse in this order: repository code, platform or standard library, installed dependency, maintained package under an allowed license, own code. A few own lines beat a new dependency.
- Validate where data enters (user input, files, network, another process) and where a wrong value loses data or breaks security. Inside, trust the types: no guard for impossible cases.
- Never swallow an error or hide it behind a default.
- One job per function, module and file. Never name one `utils`, `helpers`, `common`, `misc` or `shared`.
- Tested code takes time, randomness and I/O as parameters.
- Findings, refusals and API errors carry codes and parameters, never text.
- Comment only why, in one line.
