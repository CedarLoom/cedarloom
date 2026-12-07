# cl-workflow: the GitHub guard misses an option value or redirection before the subcommand

## Summary

The GitHub guard misses a refused gh call when an option value or a redirection comes before the subcommand words. It reads the first words that do not start with a dash as group and subcommand, and it checks `api` on the raw first word.

## Impact

A session can print the gh token or send a gh api write the guard is meant to refuse. Each form has to be written that way, so the guard's stance (it stops a session that forgets) still holds, but the forms are cheap.

## Steps

1. Run the hook with `gh auth -h github.com token`: it passes, because `github.com` is read as the subcommand.
2. Run the hook with `gh > x api -X DELETE repos/o/r`: it passes, because `>` is the first word, not `api`.

## Expected and actual

- **Expected:** Both calls are refused, like the same calls without the hostname option or the redirection.
- **Actual:** Both calls pass the guard.

## Evidence

- plugins/cl-workflow/hooks/github-guard/github-guard.mts: `positionals` skips only the `-R`/`--repo` value; `category` tests `args[0] === 'api'`.
- In gh 2.106.1, `-h` is the `--hostname` shorthand under the `gh auth` subcommands login, logout, refresh, status, switch and token.
- Found in the review of the pull request that lets help calls through; both forms pass on main too.

## Fix

- Skip the `-h`/`--hostname` value under `gh auth` when reading positional words.
- Judge `api` on the first positional word and give `api()` the arguments without redirections.

