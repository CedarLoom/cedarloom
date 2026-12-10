import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-closes-'));
process.env.XDG_STATE_HOME = root;
const dir = join(root, 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(root, 'cedarloom', 'coordinate'), { recursive: true });

// gh, logged one call per line: pull request #1 of o/r by me (the watcher's login) has no closing reference, #2 by me closes o/r#5,
// #3 by someone else has none. An edit's body goes to body.txt, and from then on GitHub links #1 to issue #5. The branch feat/5-x
// has #1; any other call gets an empty list.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const body = join(root, 'body.txt');
const edited = join(root, 'edited');
const opened = new Date().toISOString();
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> '${calls}'
case "$*" in
  "pr view 1 -R o/r --json state,author,body,closingIssuesReferences") echo '{"state":"OPEN","author":{"login":"me"},"body":"Fixes the parser.","closingIssuesReferences":[]}' ;;
  "pr view 2 -R o/r --json state,author,body,closingIssuesReferences") echo '{"state":"OPEN","author":{"login":"me"},"body":"Fixes #5.","closingIssuesReferences":[{"number":5,"repository":{"name":"r","owner":{"login":"o"}}}]}' ;;
  "pr view 3 -R o/r --json state,author,body,closingIssuesReferences") echo '{"state":"OPEN","author":{"login":"owner"},"body":"Mine.","closingIssuesReferences":[]}' ;;
  "pr edit "*) cat > '${body}'; : > '${edited}' ;;
  "pr list -R o/r --head feat/5-x "*) echo '[{"number":1,"headRefName":"feat/5-x","isCrossRepository":false,"createdAt":"${opened}","closedAt":null}]' ;;
  "api user "*) echo me ;;
  *graphql*) if [ -f '${edited}' ]; then nodes='{"state":"OPEN","isCrossRepository":false}'; fi
    echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":['"$nodes"']}}}}}' ;;
  *) cat > /dev/null; echo "[]" ;;
esac
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

const { closeLine, cycle } = await import('../watcher/cedarloom.mts');
const reset = () => { writeFileSync(calls, ''); writeFileSync(body, ''); rmSync(edited, { force: true }); };
const edits = () => readFileSync(calls, 'utf8').split('\n').filter((c) => c.startsWith('pr edit'));

test('watcher closing reference: a body without one gets the Closes line appended', () => {
  reset();
  assert.notEqual(closeLine('o/r', 1, 5, 'me'), null);
  assert.deepEqual(edits(), ['pr edit 1 -R o/r --body-file -']);
  assert.equal(readFileSync(body, 'utf8'), 'Fixes the parser.\n\nCloses o/r#5\n');
});

test('watcher closing reference: a body that already closes the issue is left as it is', () => {
  reset();
  assert.equal(closeLine('o/r', 2, 5, 'me'), null);
  assert.deepEqual(edits(), []);
});

test("watcher closing reference: another author's pull request is left as it is", () => {
  reset();
  assert.equal(closeLine('o/r', 3, 5, 'me'), null);
  assert.deepEqual(edits(), []);
});

test("watcher closing reference: a coordinator's end adds the missing line before its unfinished check, so the issue gets no needs-owner", () => {
  reset();
  // A fake runtime: the coordinator has ended, its worker for #5 is done on feat/5-x.
  const adapter = join(root, 'fake-adapter.mjs');
  writeFileSync(adapter, `const [cmd, id] = process.argv.slice(2);
if (cmd === 'stop') console.log(JSON.stringify({ job: id, stopped: true }));
else if (id === 'worker') console.log(JSON.stringify({ job: id, status: 'done', branch: 'feat/5-x', result: { question: null, reason: null } }));
else console.log(JSON.stringify({ job: id, status: 'done', result: null }));
`);
  const started = new Date(Date.now() - 60_000).toISOString();
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'coord', runtime: adapter, repo: 'o/r', issues: [5], ready: 'cl:ready', branch: 'cedarloom/coordinate-5', started }]));
  writeFileSync(join(root, 'cedarloom', 'coordinate', 'o-r-5.job'), JSON.stringify({ job: 'worker', runtime: adapter }));
  cycle({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), prFiles: new Map() });
  assert.deepEqual(edits(), ['pr edit 1 -R o/r --body-file -']);
  assert.doesNotMatch(readFileSync(calls, 'utf8'), /labels\[\]=needs-owner/);
});
