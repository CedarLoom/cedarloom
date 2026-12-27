import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider, linkGit } from '../../shared/test/ext-provider.mts';
import { SPEC } from '../../shared/test/spec.mts';
import { memory } from './poll-memory.mts';
import { UNEDITED } from './unedited.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-mode-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });

// CedarLoom/cedarloom: pull request #1 has a red check, issue #2 is ready, issue #3 queued,
// the default branch is red, and Dependabot brings no fix of its alert. Each call is logged.
const REPO = 'CedarLoom/cedarloom', oid = 'd'.repeat(40);
const issue = (n: number) => JSON.stringify({ number: n, title: `Issue ${n}`, labels: [], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', body: SPEC });
const branch = `{"name":"main","target":{"oid":"${oid}","statusCheckRollup":{"state":"FAILURE"},"history":{"nodes":[]}}}`;
const pr = JSON.stringify({ number: 1, url: `https://github.com/${REPO}/pull/1`, title: 'x', author: { login: 'me' }, headRefName: 'feat/1-x', headRefOid: 'c'.repeat(40), baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', reviewDecision: '', statusCheckRollup: [{ name: 'ci', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: '2026-12-01T00:00:00Z', completedAt: '2026-12-01T00:05:00Z' }], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' });
const red = JSON.stringify({ name: 'unit', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: '2026-12-01T00:00:00Z', completedAt: '2026-12-01T00:05:00Z', detailsUrl: `https://github.com/${REPO}/actions/runs/12/job/120`, checkSuite: { workflowRun: { databaseId: 12, workflow: { name: 'ci' } } } });
const alert = JSON.stringify({ number: 7, severity: 'high', ecosystem: 'npm', package: 'lodash', manifest: 'package.json', patched: '4.17.21', createdAt: '2026-12-01T00:00:00Z' });
const calls = join(root, 'gh.log');
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${branch}}}}' ;;
  *userContentEdits*) echo '${UNEDITED}' ;;
  *closedByPullRequestsReferences*) printf '%s\\n' '{"data":{"repository":{"issue":{"state":"OPEN","title":"Issue 3","createdAt":"2026-12-01T00:00:00Z","updatedAt":"2026-12-01T00:00:00Z","body":${JSON.stringify(SPEC)},"labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *"-f oid=${oid} --jq"*) echo '${red}' ;;
  "api repos/${REPO}/actions/runs/12 "*) echo '${REPO}' ;;
  *vulnerabilityAlerts*) echo '{"number":7,"dependabotUpdate":null}' ;;
  *timeline*) echo '{"event":"labeled","label":"cl:ready-for-agent","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":${branch},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "issue list -R ${REPO} --label cl:ready-for-agent "*) printf '%s\\n' '[${issue(2)}]' ;;
  "pr list -R ${REPO} --state open"*) printf '%s\\n' '[${pr}]' ;;
  "pr list"*|"issue list"*|"label list"*) echo '[]' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *repos/${REPO}/dependabot/alerts*) printf 'HTTP/2.0 200 OK\\r\\n\\r\\n1\\n%s\\n' '${alert}' ;;
  *repos/${REPO}/automated-security-fixes*) echo '{"enabled":false,"paused":false}' ;;
  *) ;;
esac
`, { mode: 0o755 });
linkGit(bin);
process.env['PATH'] = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data') });
const provider = installSessionProvider(`const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'running', result: null } : { job: id, stopped: true }));
`);
const { cycle } = await import('../src/poll/cycle.mts');
const { logAt } = await import('../src/common.mts');

// What the log says of the repository after one poll in mode, its owner in another one, with every kind of start due and the one worker of maxWorkers running elsewhere.
const poll = async (mode: string, owner: string) => {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({
    maxWorkers: 1, flow: { triggers: { alerts: { enabled: true }, analyze: { enabled: true } } },
    watch: { owners: { CedarLoom: { workMode: owner, repos: { [REPO]: { path: join(root, 'clone'), workMode: mode } } } } },
  }));
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'busy', sessionProvider: provider, repo: 'o/x', pr: 3, followUp: true, branch: 'feat/3-x', started: new Date().toISOString() }]));
  writeFileSync(join(dir, 'queue.json'), JSON.stringify([`${REPO}#3`]));
  writeFileSync(join(dir, 'triggers.json'), JSON.stringify({ repos: { [REPO.toLowerCase()]: { analyze: { cursor: '2026-11-01T00:00:00.000Z', event: 'schedule', seen: {} } } } }));
  writeFileSync(calls, '');
  const lines: string[] = [], { log } = console;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  logAt('info');
  try { await cycle({ ...memory(), discovered: new Map([['cedarloom', { at: Date.now(), listed: [] }]]) }); } finally { console.log = log; }
  return lines.filter((l) => l.startsWith(REPO)).map((l) => l.slice(REPO.length));
};
// What each kind of start does by mode: due waits for room alone, held for the mode; none is not read at all.
const STARTS = [' main: ', '#1: ', ' dependabot alert #7: ', '#3: ', '#2: ', ' trigger analyze: '];
const TABLE = {
  //        red default branch, follow-up, alert fix, queued issue, ready issue, weekly analysis
  build: ['due', 'due', 'due', 'due', 'due', 'due'],
  fix: ['due', 'due', 'due', 'none', 'none', 'none'],
  watch: ['held', 'held', 'held', 'none', 'none', 'none'],
  off: ['none', 'none', 'none', 'none', 'none', 'none'],
};

test('mode: build starts everything, fix only what exists, watch and off nothing, and a repository\'s mode beats its owner\'s', async () => {
  for (const [mode, starts] of Object.entries(TABLE)) {
    const lines = await poll(mode, mode === 'off' ? 'build' : 'off');
    const outcome = (start: string) => {
      const line = lines.find((l) => l.startsWith(start));
      return line === undefined ? 'none' : line.includes(`the repository is in work mode ${mode}`) ? 'held' : /ceiling|worker cap|goes first|a ready issue of the repository waits/.test(line) ? 'due' : line;
    };
    assert.deepEqual(STARTS.map(outcome), starts, `${mode}\n${lines.join('\n')}`);
    // The issues say in one line that they wait for the mode.
    assert.equal(lines.includes(` ready issues: held: the repository is in work mode ${mode}`), mode === 'fix' || mode === 'watch', mode);
    const gh = readFileSync(calls, 'utf8');
    if (mode === 'off') assert.ok(!gh.includes(REPO), gh);
    if (mode === 'watch') assert.deepEqual(gh.split('\n').filter((l) => /^(issue|pr|run) (?!list|view)/.test(l) || /--method|-X |mutation/.test(l)), []);
  }
});
