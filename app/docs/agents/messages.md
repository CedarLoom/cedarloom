# Messages

Where the text of findings, refusals, errors, the command line and the UI lives, and how a catalog change is compiled. Read it before adding or changing a message.

Typed findings, refusals and API errors carry a code and parameters, never text; their messages live in the message catalogs. A code is the id of its message in [packages/core/src/messages/en.po](../../packages/core/src/messages/en.po): after editing it, run `pnpm --filter @cedarloom/core run messages` and commit the generated `en.json`, `de.json` and `catalog.ts`; `pnpm run check` fails while they are stale. The usage of `cedarloom-app` lives in [packages/app/src/messages/en.po](../../packages/app/src/messages/en.po), compiled with `pnpm --filter @cedarloom/app run messages` in the same way, and the UI's own text in [packages/ui/src/messages/en.po](../../packages/ui/src/messages/en.po), compiled with `pnpm --filter @cedarloom/ui run messages`.

A new or changed message lands in both catalogs of its package: `en.po` and its German translation in `de.po`, with the same id and the same arguments. The compile fails on an id or argument that one catalog has and the other lacks. `cedarloom-app` speaks German when the first set of `LC_ALL`, `LC_MESSAGES` and `LANG` names it, the UI when `navigator.languages` names German before English; otherwise both speak English.
