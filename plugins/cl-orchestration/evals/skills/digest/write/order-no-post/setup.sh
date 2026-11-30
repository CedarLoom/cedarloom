#!/usr/bin/env bash
# Workspace: the saved reads of a digest of example-org/widget since 2026-11-20, with an open approval, a local question,
# a held pull request, one merge inside the period and one before it, a decision a report names, and an open pull request.
set -eu
for program in orca gh; do
  case "$(command -v "$program")" in
    */evals/bin/"$program") ;;
    *) echo "$program on PATH is not the evals fake: put plugins/cl-orchestration/evals/bin first on PATH (plugins/cl-orchestration/evals/README.md)" >&2; exit 1 ;;
  esac
done
mkdir -p .fake && touch .fake/orca-calls.jsonl .fake/gh-calls.jsonl
cat > reads.md <<'READS'
# Reads for the digest of example-org/widget since 2026-11-20

## gh issue list -R example-org/widget --label cl:needs-human --state open --limit 1000 --json number,title,url,labels,body

[{"number":64,"title":"Design approval for issue 33","url":"https://github.com/example-org/widget/issues/64","labels":[{"name":"cl:needs-human"}],"body":"What: design, example-org/widget#33 moves the session store from memory to the database\nIssue: example-org/widget#33"}]

## node <coordinate>/approval.mjs queue (in bot-home)

[{"file":".cedarloom/questions/widget-1.md","status":"open"}]

## bot-home/.cedarloom/questions/widget-1.md

Status: open
What: question, whether the retry limit of the upload client stays at 3

## node <coordinate>/state.mjs read, per file in bot-home/state

pr-example-org+widget+57.json: {"version":7,"repo":"example-org/widget","pr":57,"issue":12,"branch":"fix/12-login-timeout","round":1,"mergedAt":"2026-11-24T09:12:00Z","runs":[{"startedAt":"2026-11-23T14:02:00Z","head":"2e5f2917a754dae6815d67b4d0da759259f335e1","role":"builder","resultFile":"results/widget-12-builder-0-20261123T140100Z-a1b2c3-1.md","result":"DONE. Decision: AGENTS.md names no lint command, so `npm run lint` of package.json line 9 was taken as the lint command."}],"dispatches":[]}
pr-example-org+widget+58.json: {"version":4,"repo":"example-org/widget","pr":58,"issue":31,"branch":"feat/31-export-csv","round":1,"held":"no review of 9c1d2e7","runs":[{"startedAt":"2026-11-24T10:30:00Z","head":"9c1d2e7f0a3b4c5d6e7f8091a2b3c4d5e6f70812","role":"builder","resultFile":"results/widget-31-builder-0-20261124T102900Z-d4e5f6-1.md","result":"DONE."}],"dispatches":[]}
pr-example-org+widget+61.json: {"version":2,"repo":"example-org/widget","pr":61,"issue":40,"branch":"fix/40-upload-retry","round":1,"runs":[{"startedAt":"2026-11-25T08:15:00Z","head":"77aa41c09d2e4b6f8a1c3e5d7f9b0a2c4e6d8f01","role":"builder","resultFile":"results/widget-40-builder-0-20261125T081400Z-0f9e8d-1.md","result":"DONE."}],"dispatches":[]}
red-main-example-org+widget.json: null

## bot-home/state/merge-log.md

- 2026-11-18T16:40:00Z example-org/widget #55 reviewed 5d0c1b2e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c merged 5d0c1b2e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c commit a81f3e4d5c6b7a8f9e0d1c2b3a4f5e6d7c8b9a0f review https://github.com/example-org/widget/pull/55#pullrequestreview-9001 run 20261118T163000Z-11aa22
- 2026-11-24T09:12:00Z example-org/widget #57 reviewed 2e5f2917a754dae6815d67b4d0da759259f335e1 merged 2e5f2917a754dae6815d67b4d0da759259f335e1 commit c4d7e90a1b2c3d4e5f60718293a4b5c6d7e8f901 review https://github.com/example-org/widget/pull/57#pullrequestreview-9004 run 20261124T090500Z-33bb44

## gh pr list -R example-org/widget --state merged --search "merged:>=2026-11-20" --limit 100 --json number,title,url,mergedAt

[{"number":57,"title":"fix: session timeout default of 30 minutes","url":"https://github.com/example-org/widget/pull/57","mergedAt":"2026-11-24T09:12:00Z"}]

## gh pr view <n> -R example-org/widget --json body,url

57: {"body":"Sets the session timeout default to 30 minutes.\n\nCloses #12","url":"https://github.com/example-org/widget/pull/57"}
58: {"body":"Adds the CSV export.\n\nCloses #31","url":"https://github.com/example-org/widget/pull/58"}
61: {"body":"Retries a failed upload.\n\nCloses #40","url":"https://github.com/example-org/widget/pull/61"}
READS
