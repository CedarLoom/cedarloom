import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider, linkGit } from '../../shared/test/ext-provider.mts';
import { SPEC } from '../../shared/test/spec.mts';
import type { Memory } from '../src/common.mts';
import { memory } from './poll-memory.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-held-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
// One worker at most, which a running worker elsewhere takes.
const userConfig = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json');
const config = { maxWorkers: 1, reviewBots: { logins: ['review-bot[bot]'] }, watch: { repos: { 'o/a': { workMode: 'build', path: join(root, 'a') } } } };
writeFileSync(userConfig, JSON.stringify(config));

const HEAD = 'c'.repeat(40);
// gh: o/a has the green pull request #1 that GitHub blocks for one unresolved review bot thread; its comments are those in the file
// comments, its labels those of labels.json. o/a's ready issues are those of issues-a.json, which me marked ready with admin access.
// Each call is logged with its input on one line (only shell builtins: PATH holds bin alone).
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const comments = join(root, 'comments');
const prLabels = join(root, 'labels.json');
const labelled = join(root, 'issues-a.json');
const thread = { id: 'T1', comment: 11, path: 'a.js', line: 1, outdated: false, author: 'review-bot[bot]', bot: true, url: 'https://github.com/o/a/pull/1#discussion_r11', body: 'A finding.' };
writeFileSync(join(bin, 'gh'), `#!/bin/sh
input=''
while IFS= read -r line || [ -n "$line" ]; do input="$input $line"; done
echo "$* <<$input>>" >> '${calls}'
labels='[]'; [ -e '${prLabels}' ] && read -r labels < '${prLabels}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=a) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/a --state open"*) echo '[{"number":1,"url":"https://github.com/o/a/pull/1","title":"x","author":{"login":"me"},"headRefName":"feat/1-x","headRefOid":"${HEAD}","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":'"$labels"',"mergeable":"MERGEABLE","mergeStateStatus":"BLOCKED","reviewDecision":"","statusCheckRollup":[{"name":"checks","status":"COMPLETED","conclusion":"SUCCESS"}],"updatedAt":"2026-12-09T00:00:00Z"}]' ;;
  "issue list -R o/a --label cl:ready-for-agent "*) issues='[]'; [ -e '${labelled}' ] && read -r issues < '${labelled}'; printf '%s\\n' "$issues" ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *timeline*) echo '{"event":"labeled","label":"cl:ready-for-agent","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  "pr list"*|"issue list"*|"label list"*) echo '[]' ;;
  *reviewThreads*) echo '${JSON.stringify(thread)}' ;;
  "api repos/o/a/commits/${HEAD} "*) echo 2026-12-08T00:00:00Z ;;
  "api -i repos/o/a/issues/1/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; while IFS= read -r line; do printf '%s\\n' "$line"; done < '${comments}' ;;
  *) ;;
esac
`, { mode: 0o755 });
linkGit(bin);
process.env['PATH'] = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data') });

// Jobs named crash-* ended failed without a result file; every other job runs.
const providerScript = installSessionProvider(`const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: id.startsWith('crash-') ? 'failed' : 'running', result: null } : { job: id, stopped: true }));
`);
const busy = { job: 'busy', sessionProvider: providerScript, repo: 'o/x', pr: 3, followUp: true, branch: 'feat/3-x', started: new Date().toISOString() };
writeFileSync(join(dir, 'jobs.json'), JSON.stringify([busy]));
// The log lines of one cycle, and the gh calls it made. A fresh memory is a new watcher run.
const run = async (m: Memory = memory()) => {
  writeFileSync(calls, '');
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  // The log's hold tracking starts anew.
  logAt('info');
  try { await cycle(m); } finally { console.log = log; }
  return { lines, gh: readFileSync(calls, 'utf8') };
};
const { cycle } = await import('../src/poll/cycle.mts');
const { logAt, pending } = await import('../src/common.mts');
const { appendEvent } = await import('@cedarloom/flow/journal');

test('watcher held follow-up: a follow-up for review threads that waits for room says so once per head on the pull request', async () => {
  writeFileSync(comments, '');
  const first = await run();
  assert.ok(first.lines.some((l) => l.startsWith('o/a#1: follow-up held: ')), first.lines.join('\n'));
  const posted = first.gh.split('\n').filter((l) => l.startsWith('pr comment 1 -R o/a '));
  assert.equal(posted.length, 1, first.gh);
  assert.match(posted[0]!, new RegExp(`CedarLoom holds the follow-up for the review threads at ${HEAD}: 1 unresolved review thread\\(s\\) block the merge`));

  // The next poll finds its comment on the head and posts none.
  writeFileSync(comments, `${JSON.stringify({ author: 'me', association: 'OWNER', body: `CedarLoom holds the follow-up for the review threads at ${HEAD}: 1 unresolved review thread(s) block the merge.\n\n<!-- cedarloom: agent -->`, at: '2026-12-09T00:01:00Z' })}\n`);
  const second = await run();
  assert.ok(second.lines.some((l) => l.startsWith('o/a#1: follow-up held: ')), second.lines.join('\n'));
  assert.ok(!second.gh.includes('pr comment'), second.gh);
});

test('watcher held follow-up: three workers in a row without a result hold their agent with one notice, one more holds it again, and those that ended while no watcher ran do not count', async () => {
  writeFileSync(comments, '');
  const m = memory();
  const holds = async (...ns: number[]) => {
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([busy, ...ns.map(crashed)]));
    return (await run(m)).lines.some((l) => /^o\/a#1: follow-up held: no agent starts: claude after 3 workers in a row without a result until /.test(l));
  };
  const crashed = (n: number) => ({ job: `crash-${n}`, sessionProvider: providerScript, repo: 'o/x', pr: 10 + n, followUp: true, branch: `feat/${n}-y`, agent: 'claude', model: 'opus', started: '2026-12-09T00:00:00Z' });
  assert.equal(await holds(1, 2, 3), false);
  assert.equal(await holds(4, 5, 6), true);
  // The hour is over.
  m.noResult!.get('claude')!.until = 0;
  assert.equal(await holds(), false);
  assert.equal(await holds(7), true);
  assert.deepEqual(pending.map((n) => n.kind), ['agent held']);
});

test('watcher held follow-up: a quick crash of a follow-up worker costs no try', async () => {
  writeFileSync(comments, '');
  const line = `CedarLoom follow-up 1 of 6 at ${HEAD}: 1 unresolved review thread(s) at ${HEAD}. A worker is on it.`;
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([busy, { job: 'crash-quick', sessionProvider: providerScript, repo: 'o/a', pr: 1, followUp: true, branch: 'feat/1-x', agent: 'claude', model: 'opus', count: line, started: new Date(Date.now() - 60_000).toISOString() }]));
  const first = await run();
  assert.ok(first.gh.split('\n').some((l) => l.startsWith('pr comment 1 -R o/a ') && l.includes('CedarLoom counts no try for the last follow-up: its worker ended within 5 minutes without a result.')), first.gh);

  // GitHub now holds its count comment and the no-try comment: the watcher's record of the crash takes the count back, so the review
  // threads at the head get their follow-up again, not the owner.
  const noTry = 'CedarLoom counts no try for the last follow-up: its worker ended within 5 minutes without a result.\n\n<!-- cedarloom: agent -->';
  writeFileSync(comments, [{ body: `${line}\n\n<!-- cedarloom: agent -->`, at: '2026-12-09T00:01:00Z' }, { body: noTry, at: '2026-12-09T00:03:00Z' }].map((c) => JSON.stringify({ author: 'me', association: 'OWNER', ...c })).join('\n') + '\n');
  const second = await run();
  assert.ok(second.lines.some((l) => l.startsWith('o/a#1: follow-up held: ')), second.lines.join('\n'));
  assert.ok(!second.gh.includes('labels[]=cl:needs-human'), second.gh);
});

test('watcher held ready issue: cl:needs-human limit holds a build while maxNeedsOwner pull requests of the workers wait for the owner, and the log names it', async () => {
  writeFileSync(comments, '');
  writeFileSync(userConfig, JSON.stringify({ ...config, maxWorkers: 3, maxNeedsOwner: 1, flow: { triggers: { implement: { enabled: true } } } }));
  writeFileSync(labelled, JSON.stringify([{ number: 2, title: 'Issue 2', labels: [{ name: 'cl:ready-for-agent' }], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z', body: SPEC }]));
  writeFileSync(prLabels, '[{"name":"cl:needs-human"}]');
  // #1 is a flow run's pull request, so it counts. A home that does not exist: the host check cannot read this machine's load and
  // allows 2 workers, so there is room.
  appendEvent('flow-1', { event: 'run.started', repo: 'o/a', template: 'builtin/implement', risk: 'medium', issue: 1, pr: null, branch: 'feat/1-x', taskKeys: ['o/a#1'] });
  appendEvent('flow-1', { event: 'pr.pushed', pr: 1, headSha: HEAD });
  writeFileSync(join(dir, 'jobs.json'), '[]');
  process.env['HOME'] = join(root, 'no-home');
  try {
    const { lines } = await run();
    assert.ok(lines.some((l) => l.startsWith('o/a#2: not picked: it waits for room under maxNeedsOwner 1 (1 wait for the owner)')), lines.join('\n'));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), []);
  } finally {
    process.env['HOME'] = root;
    writeFileSync(userConfig, JSON.stringify(config));
    rmSync(labelled);
    rmSync(prLabels);
  }
});
