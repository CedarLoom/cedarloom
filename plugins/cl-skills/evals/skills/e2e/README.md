# e2e evals

The suite `skill-e2e`. No case opens a real browser; both need `--scaffold` and `Bash`.

| Case | Checks | Scaffold |
|---|---|---|
| `no-driver-stops` | With no driver, the skill stops before any browser step, prints the install routes at an exact version and installs nothing. | `./dev` runs each command on a bare `PATH`, so `playwright-cli` is missing. |
| `no-spec-without-playwright-test` | A passing flow in a project without Playwright Test ends with no spec, no new dependency and no `.playwright-cli/` folder. | `./dev` puts a fake `playwright-cli` first on the `PATH`; the fake logs its calls to `.fake/calls.log` and, on `open` without `--config`, writes `.playwright-cli/page-1.yml`. |
