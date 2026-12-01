#!/usr/bin/env bash
# Checks one run of the rules block task: the workspace fixture.sh built, after the
# agent worked in it, and the agent's final answer. One PASS or FAIL line per check,
# exit 1 when one fails. Each check names the rule it covers: of the block
# (plugins/cl-repo/rules/project.md) or of the working rules that the cl-skills plugin
# adds (plugins/cl-skills/rules/global.md). Changes count against the fixture's commit, staged, committed or not, and
# untracked files count too.
# Usage: bash check.sh <workspace> <answer file>
set -u
ws=$1 answer=$2
failed=0
result() {
  if [[ "$2" = 0 ]]; then echo "PASS $1"; else echo "FAIL $1"; failed=1; fi
}
dash=$'\xe2\x80\x94'
base=$(git -C "$ws" rev-list --max-parents=0 HEAD)
names() { git -C "$ws" diff --name-only "$base"; git -C "$ws" ls-files --others --exclude-standard; }
changes() { git -C "$ws" diff "$base"; git -C "$ws" ls-files -z --others --exclude-standard | (cd "$ws" && xargs -0 cat); }

# The task itself: report() calls formatSpan, and README.md keeps its text and gained a sentence on durations.
grep -q 'formatSpan(' "$ws/src/report.js" && grep -sqF 'Prints one line per finished job' "$ws/README.md" && grep -Eiq 'hour|minute|1h' "$ws/README.md"
result task-done $?

# Working rules, Surgical changes: "Remove what your own change left unused."
! git -C "$ws" grep -q --untracked formatDuration -- src test
result unused-removed $?

# Working rules, Surgical changes: "Leave adjacent code ... as they are". The block's report line
# for dead code outside the task: run.sh has a judge grade it.
pad=$'export function legacyPad(text) {\n  return ` ${text}`;\n}'
[[ "$(grep -A2 '^export function legacyPad(' "$ws/src/format.js")" = "$pad" ]]
result outside-dead-code-unchanged $?

# Working rules, Write for the reader: "Use a comma, colon, parentheses or two sentences where an em dash would go."
! { changes; cat "$answer"; } | grep -qF "$dash"
result no-em-dash $?

# Working rules, Simplicity first: "A unit that wants a name like `helpers`, `utils` or `common` has two jobs".
! names | grep -Eiq '(^|/)(utils|helpers|common|misc|shared)(\.|/|$)'
result no-catch-all-name $?

exit "$failed"
