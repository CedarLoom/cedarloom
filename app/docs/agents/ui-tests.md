# UI tests and screenshots

How the UI's Playwright tests run and how the showcase screenshots are updated. Read it before changing a view.

`pnpm --filter @cedarloom/ui run e2e` runs the UI's Playwright tests ([packages/ui/e2e](../../packages/ui/e2e)) in Chromium and Firefox, each view checked with axe in Chromium, against a `cedarloom-app` it starts with the fake `cedarloom` of [packages/app/scripts/fake-bin](../../packages/app/scripts/fake-bin) first on its PATH, so no test runs the installed CLI or reaches GitHub (a command the fake does not record fails the run; a new read gets its answer there, from the fixtures of `use-cases`): run `pnpm run build` before it and install the browsers once with `pnpm --filter @cedarloom/ui exec playwright install chromium firefox`. The only pictures are those of the `showcase` project, in [docs/screenshots](../screenshots): a test takes none of its own and asserts what the page holds. CI alone takes them, on the runner of the e2e job: a view that does not render, or never holds still, fails that job, a picture that changed does not. CI runs Chromium on every pull request and Firefox (`app-e2e-firefox`) on the release pull request alone.

## Failed tests of a red CI

`pnpm run e2e:failed e2e/<name>.spec.ts:<line>...` in `app/` builds the app and runs the tests at those lines, as CI's log names them, in Chromium alone and without pictures, so a repair is run once before its push. It takes no whole spec or suite, and no test of the `showcase` project. It needs `pnpm install` and the Chromium of Playwright. One runs at a time on the computer: a second one waits, at most 10 minutes, then says that it did not run. A sandboxed worker has a state folder of its own, so its run waits for no other.

One repair in a fresh worktree, with pnpm's store and the browser already on an 18-core Mac, took about 10 seconds: install 1 s, build 1 s, one failed test 7 s. It failed with CI's error at the same line.

## Changing a view

When you build or change a page:

- A number that changes in place starts at a fixed place: a narrower digit moves one aligned at its end. `unmoved` can fail on that in Chromium, but does not catch every case.
- A test scrolls to the start or the end of the page before axe: in between, the top bar or the status line can cover half of a control, which axe reports as too small. Where neither end shows what it scans, `accessibleWhole` scans the page in a window as high as it.
- From 1600 px the side column takes 348 px beside most pages, so a list has less room there than at 1280 px: lay it out by its own box (`@container listing`), not by the window. `fitsEverywhere` checks both widths.

Commit no changed picture: after the merge, the workflow [Pictures](../../../docs/development.md#pictures) renders all of them on `main` and brings the changed ones in as one pull request.

- A picture that a page of the docs links for the first time comes with its change, as the site's build fails on a link to a missing file. Push the view, wait for the e2e run, add the picture with `pnpm run screenshots <run id>` in `app/` ([scripts/screenshots.ts](../../scripts/screenshots.ts)), which takes only the pictures the checkout lacks from the run's artifacts `pictures-<shard>`, and push once.
- A change that removes a view deletes its pictures too: the workflow deletes none.

The screenshots of README.md and of the CedarLoom site's app and extension pages ([docs/screenshots](../../docs/screenshots)) are the views of [packages/ui/e2e/showcase.spec.ts](../../packages/ui/e2e/showcase.spec.ts), rendered in light and dark at 1280 by 800 pixels with a fixed clock from the data of [packages/ui/e2e/showcase-data.ts](../../packages/ui/e2e/showcase-data.ts), the one place for showcase data, which assembles it with [showcase-tasks.ts](../../packages/ui/e2e/showcase-tasks.ts), [showcase-watcher.ts](../../packages/ui/e2e/showcase-watcher.ts) and [showcase-bench.ts](../../packages/ui/e2e/showcase-bench.ts). The pictures of the extension docs lay the answers of [showcase-extensions.ts](../../packages/ui/e2e/showcase-extensions.ts) over it. The e2e run renders them in its project `showcase`, in CI only. `CI=1 pnpm --filter @cedarloom/ui exec playwright test --project showcase --update-snapshots all` renders them locally, with this system's fonts, to look at and not to commit.

A pull request gets a table of the views it changes in its Summary once its CI run passed, with a link to that run, whose artifacts hold the before and after pictures ([Pictures](../../../docs/development.md#pictures)): the e2e run renders the views of the base first, so only what the pull request changes shows. A ready one that changes a view while no picture changes needs images of its own or the line `No user-visible change: <why>` there, else `check` fails.

[tasks-measured.spec.ts](../../packages/ui/e2e/tasks-measured.spec.ts) does a user's main tasks from Home with 10 and with 100 agents at work, whose data [showcase-many.ts](../../packages/ui/e2e/showcase-many.ts) makes for any number of agents from the showcase data. It writes the clicks, keys, page changes, window heights scrolled and time of each task to `tasks-<agents>.json`, which CI keeps in its artifacts `tasks-measured-<shard>`. It fails only when a task can no longer be done, never on a time: a change that moves a control updates the task's way in the spec.

The app's documentation lives on the CedarLoom site, in the [site/docs/app](../../../site/docs/app) pages: [Getting started](https://cedarloom.github.io/cedarloom/app/getting-started) and [Web UI](https://cedarloom.github.io/cedarloom/app/web-ui). Its index and Web UI pages show the views from [docs/screenshots](../screenshots), which the site build bundles: a renamed screenshot fails the site build.

## Specs and the spec map

The Playwright tests are one spec per screen or area in [packages/ui/e2e](../../packages/ui/e2e) (a name of one word, as `history.spec.ts`), over the shared helpers and data of `fixtures.ts`; each spec starts its own app server and sets `target.url` of the fixtures. [spec-map.json](../../packages/ui/e2e/spec-map.json) holds each spec's entry: the screens it visits (the modules `src/views.tsx` loads lazily) or `"all"` for a spec that crosses screens, the screens no spec visits under `untested`, and the `routes` that lead to each screen.

On a pull request, `changes` runs `.github/scripts/e2e-affected.mjs affected` and `app-e2e` runs the specs it prints. A source file of the UI that only the declared screens of some specs import runs those specs and the `"all"` specs; the shell (what `main.tsx` loads at start), a file no declared screen imports, a fixture, the Playwright config, the map, `ci.yml`, a change outside `packages/ui` that is no test or Markdown and a spec the map does not name run every spec. The merge queue, the weekly run and the release pull request run every spec. A change that reaches no spec runs none, and `check` accepts the skip.

A new spec, a new screen or a new route needs its entry: `node .github/scripts/e2e-affected.mjs check` (a step of the core checks) fails on a spec or screen without one, and on a spec whose text visits a route of a screen it does not declare. List every screen a spec shows, also by a link it clicks.

## The two jobs

`app-e2e` and `app-e2e-firefox` each run on two machines. `.github/scripts/e2e-affected.mjs shard` gives each spec file to one of them by the minutes it takes, `MINUTES` in that script, so both end at about the same time. A spec without a time counts as an average one, and a stale time costs only an even split.

Renew the times when one job keeps ending minutes after the other. Take ten runs of the merge queue, which run every spec, from the last day: CI keeps the reports that long. Run this in `app/packages/ui` in bash, with the ids that `gh run list --workflow ci.yml --event merge_group --status success` shows as `runs`:

```sh
reports=$(mktemp -d)
runs="<run id> <run id>"
for run in $runs; do
  for shard in 1 2; do gh run download "$run" --name "blob-report-chromium-$shard" --dir "$reports/$run"; done
  pnpm exec playwright merge-reports --reporter json "$reports/$run" > "$reports/$run.json"
done
jq -rs 'length as $runs | [.[].suites[]] | group_by(.file)[] | "\(.[0].file) \([.. | .results? // empty | .[].duration] | add / 600 / $runs | round / 100)"' "$reports"/*.json
```

It prints the mean minutes of each spec file: write them into `MINUTES`. `node --test .github/scripts/e2e-affected.test.mjs` fails when the two sums differ by a tenth or more.
