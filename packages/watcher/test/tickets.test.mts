import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { testFolder } from '../../shared/test/temp.mts';

const SCRIPT = fileURLToPath(new URL('../src/tickets.mts', import.meta.url));
const READY = '**Goal:** A widget.\n\n**Done when:**\n- It works. Check: `test -f done`\n\n**Size:** S';
const AT = '2026-12-01T00:00:00Z';
type Issue = { number: number; labels?: string[]; body?: string };

// A run of the script where o/r has these open issues, pull request 30 closes issue 2, and 12 blocks 4 beside the closed 13 (no reason), 17 (completed), 18 (not planned) and o/lib#19 (a duplicate); gh fails any call but
// those reads, and claude any call.
function machine(issues: Issue[]) {
  const root = testFolder('tickets-'), bin = join(root, 'bin'), watcher = join(root, 'state', 'cedarloom', 'watcher'), config = join(root, 'config', 'cedarloom');
  for (const folder of [bin, watcher, config]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ labels: { deferred: 'later' } }));
  const listed = issues.map(({ number, labels = [], body = READY }) => ({ number, title: `Issue ${number}`, state: 'OPEN', body, url: `https://github.com/o/r/issues/${number}`, labels: labels.map((name) => ({ name })), assignees: [], createdAt: AT, updatedAt: AT, closedAt: null }));
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const line = process.argv.slice(2).join(' '), out = (v) => console.log(JSON.stringify(v));
if (line.startsWith('issue list -R o/r --state open ')) out(${JSON.stringify(listed)});
else if (line.startsWith('pr list -R o/r --state open ')) out([{ number: 30, title: 'p', url: 'https://github.com/o/r/pull/30', headRefName: 'x', headRefOid: 'a', isCrossRepository: false, labels: [], createdAt: '${AT}', closedAt: null, closingIssuesReferences: [{ number: 2, repository: { name: 'r', owner: { login: 'o' } } }] }]);
else if (line.includes('repos/o/r/issues/4/dependencies/blocked_by')) console.log('HTTP/2.0 200 OK\\n\\n2\\n' + JSON.stringify({ repo: 'o/r', number: 12, state: 'OPEN' }) + '\\n' + JSON.stringify({ repo: 'o/r', number: 13, state: 'CLOSED' }) + '\\n' + JSON.stringify({ repo: 'o/r', number: 17, state: 'CLOSED', stateReason: 'COMPLETED' }) + '\\n' + JSON.stringify({ repo: 'o/r', number: 18, state: 'CLOSED', stateReason: 'NOT_PLANNED' }) + '\\n' + JSON.stringify({ repo: 'o/lib', number: 19, state: 'CLOSED', stateReason: 'DUPLICATE' }));
else if (line.includes('/dependencies/blocked_by')) console.log('HTTP/2.0 200 OK\\n\\n0');
else { console.error('unexpected call: ' + line); process.exit(1); }
`, { mode: 0o755 });
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho called > "$HOME/model"\nexit 1\n', { mode: 0o755 });
  const env = { ...process.env, HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude'), PATH: `${bin}${delimiter}${process.env['PATH']}` };
  const files = () => (readdirSync(root, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => { const path = join(f.parentPath, f.name); return `${path}\n${readFileSync(path, 'utf8')}`; }).sort();
  return { watcher, files, run: (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' }) };
}
const stands = (stdout: string) => (JSON.parse(stdout).tickets as { number: number; state: string; reasons: string[] }[]).map((t) => [t.number, t.state, t.reasons]);

test('tickets: each open ticket has one state with its reasons, by priority, and nothing is written', () => {
  const { watcher, files, run } = machine([
    { number: 1, labels: ['cl:session', 'cl:ready-for-agent'] }, { number: 2 }, { number: 3, labels: ['cl:ready-for-agent'], body: 'Free text.' },
    { number: 4, labels: ['cl:ready-for-agent', 'cl:p3'] }, { number: 5, body: READY.replace('**Size:** S', '') }, { number: 6 }, { number: 7, labels: ['CL:P1'] },
    { number: 8, labels: ['cl:plan'] }, { number: 9, labels: ['cl:needs-decision', 'cl:ready-for-agent'] }, { number: 10, labels: ['later', 'cl:ready-for-agent'] },
    { number: 11 }, { number: 14, labels: ['cl:refine'] }, { number: 15 }, { number: 16, labels: ['cl:needs-human', 'cl:ready-for-agent'] },
  ]);
  const thin = (number: number, updatedAt: string) => ({ repo: 'o/r', number, title: 't', url: 'https://github.com/o/r', updatedAt, labels: [], reason: null, value: null, missing: ['Which page it means.'], problem: null });
  // 3 is ready, so its triage and text do not count; 11 changed since its triage.
  writeFileSync(join(watcher, 'triage.json'), JSON.stringify({ 'o/r': { repo: 'o/r', at: AT, run: null, tickets: [thin(3, AT), thin(6, AT), thin(11, '2026-11-30T00:00:00Z')] } }));
  // An open flow run holds 15, whose claim was not labelled.
  mkdirSync(join(watcher, 'runs', 'flow-1'), { recursive: true, mode: 0o700 });
  writeFileSync(join(watcher, 'runs', 'flow-1', 'journal.jsonl'), `${JSON.stringify({ seq: 1, at: AT, event: 'run.started', repo: 'o/r', template: 'builtin/implement', risk: 'medium', issue: 15, pr: null, branch: 'feat/15-x', taskKeys: ['o/r#15'] })}\n`, { mode: 0o600 });
  const before = files(), out = run('o/r', '--json');
  assert.equal(out.status, 0, out.stderr);
  const unmarked = ['only the ready label is missing (cl:ready-for-agent)'];
  assert.deepEqual(stands(out.stdout), [
    [7, 'unmarked', unmarked],
    [1, 'working', ['a worker holds it (cl:session)']],
    [2, 'working', ['pull request #30 is open']],
    [3, 'ready', []],
    [5, 'refine', ['ready check: size: no Size line, not S, M or L']],
    [6, 'refine', ['too thin at its last triage: Which page it means.']],
    [8, 'owner', ['it is a plan (cl:plan)']],
    [9, 'owner', ['it is a question (cl:needs-decision)']],
    [10, 'deferred', ['it is on hold (later)']],
    [11, 'unmarked', unmarked],
    [14, 'refine', ['it is marked cl:refine']],
    [15, 'working', ['a flow run holds it']],
    [16, 'owner', ['it waits for the owner (cl:needs-human)']],
    [4, 'ready', ['blocked by o/r#12', 'blocked by o/r#18 (closed as not planned)', 'blocked by o/lib#19 (closed as a duplicate)']],
  ]);
  assert.deepEqual(files(), before);
  assert.deepEqual(stands(run('o/r', '--state', 'ready', '--state', 'deferred', '--json').stdout).map(([n]) => n), [3, 10, 4]);
});

test('tickets: a repository not read warns and leaves the rest listed, and fails the command where none is read', () => {
  const { run } = machine([{ number: 6 }]);
  const part = run('o/r', 'o/gone', '--json');
  assert.deepEqual([part.status, stands(part.stdout).map(([n]) => n)], [1, [6]]);
  assert.match(part.stderr, /^warning: o\/gone: tickets not read: /m);
  const none = run('o/gone', '--json');
  assert.deepEqual([none.status, none.stdout], [1, '']);
});
