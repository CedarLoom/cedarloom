import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startTime } from '../../shared/src/lock.mts';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { gone } from '../../shared/test/leftovers.mts';
import { SPEC } from '../../shared/test/spec.mts';
import { memory, pollOf } from './poll-memory.mts';
import { UNEDITED } from './unedited.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-limit-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
// A home that does not exist: the host check cannot read the machine or any agent's usage and allows 2.
Object.assign(process.env, { HOME: join(root, 'home'), XDG_DATA_HOME: join(root, 'data') });
// gh lists pull request #7 as open and gives a green default branch without a cedarloom.json; no repository is watched.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in "label list"*) echo '[]' ;; *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}'; exit ;; esac\necho '[{"number":7,"headRefName":"feat/7-x","isCrossRepository":false}]'\n`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
// A session provider: the old job stopped at the claude usage limit, which resets at 14:00; continue starts the new job.
const runs = join(root, 'provider.log');
const provider = installSessionProvider(`import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
appendFileSync(${JSON.stringify(runs)}, args.join(' ') + '\\n');
const [cmd, id] = args;
console.log(JSON.stringify(cmd === 'continue' ? { job: 'new', worktree: '/w/new', branch: 'feat/7-x' }
  : cmd === 'status' && id === 'old' ? { job: id, status: 'failed', worktree: '/w/old', branch: 'feat/7-x', result: null, reason: 'the worker stopped at the claude usage limit', limit: { agent: 'claude', resetsAt: '2099-12-03T14:00:00.000Z' } }
  : cmd === 'status' ? { job: id, status: 'running', result: null } : { job: id, stopped: false, reason: 'the worker is not running' }));
`);
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, session: provider, workerPermissionMode: 'bypassPermissions', watch: { repos: {} } }));
const { cycle } = await import('../src/poll/cycle.mts');
const { logAt } = await import('../src/common.mts');
const { scopeHeld, scopesNow } = await import('../src/starts.mts');

test('watcher usage limit: a follow-up that stopped at the claude limit pauses claude until its 14:00 reset and continues on the antigravity candidate', async () => {
  const role = { build: { candidates: [{ agent: 'claude', model: 'opus' }, { agent: 'antigravity', model: 'gemini-3-pro-high' }] } };
  const started = new Date().toISOString();
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'old', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started, agent: 'claude', role }]));
  const log = console.log;
  console.log = () => {};
  const before = Date.now();
  try { await cycle(memory()); } finally { console.log = log; }
  const after = Date.now();

  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'limits.json'), 'utf8')), { claude: '2099-12-03T14:00:00.000Z' });
  assert.ok(readFileSync(runs, 'utf8').split('\n').includes('continue old --agent antigravity --permission-mode bypassPermissions --model gemini-3-pro-high'));
  const [job, ...more] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  // The new run names the CedarLoom version of the watcher that started it.
  const { version } = JSON.parse(readFileSync(new URL('../../../plugins/cedarloom/package.json', import.meta.url), 'utf8'));
  const { begun, launched, waited, ...rest } = job;
  assert.deepEqual([rest, more], [{ job: 'new', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started, agent: 'antigravity', model: 'gemini-3-pro-high', role, first: 'old', sandbox: 'none', worktree: '/w/new', version }, []]);
  // Its limit wait began and ended in this poll, at its continue, where the new run's time starts.
  const during = (time: string) => Date.parse(time) >= before && Date.parse(time) <= after;
  assert.deepEqual(waited.map((w: { cause: string; from: string; to: string }) => [w.cause, during(w.from), during(w.to)]), [['limit', true, true]]);
  assert.ok(during(launched) && launched <= begun && during(begun), `${launched} ${begun}`);
  const [{ at: _at, tokens: _tokens, sessions: _sessions, ...event }] = readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(event, { event: 'ended', repo: 'o/r', issue: null, pr: 7, job: 'old', kind: 'follow-up', start: started, exitAt: null, active: 0, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: 'limit', sessionProvider: provider, agent: 'claude', model: null, effort: null, calls: 'unreadable' });
});

test('watcher usage limit: a worker that `cedarloom stop` found ended at its limit ends as stopped and does not continue', async () => {
  writeFileSync(runs, '');
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'old', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started: new Date().toISOString(), agent: 'claude', ended: true }]));
  const log = console.log;
  console.log = () => {};
  try { await cycle(memory()); } finally { console.log = log; }

  assert.ok(!readFileSync(runs, 'utf8').includes('continue'));
  const [job] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  assert.deepEqual([job.job, job.stopped, job.limited], ['old', true, undefined]);
});

// One poll with kaizen.auto as given, the judge switched on, and its lines about Kaizen's own run.
const state = join(dir, 'kaizen-auto.json');
async function kaizenPoll(auto?: object): Promise<string[]> {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, session: provider, watch: { repos: {} }, features: { judge: true }, models: { judge: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] }, ...(auto ? { kaizen: { auto } } : {}) }));
  const lines: string[] = [], log = console.log;
  console.log = (line: string) => { lines.push(line); };
  try { await cycle(memory()); } finally { console.log = log; }
  return lines.filter((l) => l.includes('kaizen run'));
}
// A process group that goes on, recorded as Kaizen's own run.
function going() {
  // It ends by itself, so a failed test leaves none behind.
  const { pid } = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20_000)'], { detached: true, stdio: 'ignore' });
  writeFileSync(state, JSON.stringify({ at: new Date().toISOString(), run: { pid, started: startTime(pid!) } }));
  return pid!;
}

test('watcher kaizen by itself: off it starts nothing; on it starts one run an hour, within its hours', async () => {
  for (const f of ['limits.json', 'jobs.json']) rmSync(join(dir, f), { force: true });
  assert.deepEqual(await kaizenPoll(), []);
  const hour = (h: number) => `${String((new Date().getHours() + h + 24) % 24).padStart(2, '0')}:00`;
  assert.deepEqual(await kaizenPoll({ tokensPerWeek: 1000, hours: `${hour(2)}-${hour(4)}` }), []);
  assert.throws(() => readFileSync(state), { code: 'ENOENT' });
  assert.match((await kaizenPoll({ tokensPerWeek: 1000 })).join('\n'), /started \d+ on claude/);
  const { run } = JSON.parse(readFileSync(state, 'utf8'));
  assert.ok(await gone(run.pid));
  assert.match((await kaizenPoll({ tokensPerWeek: 1000 })).join('\n'), /ended with exit status 0/);
  assert.deepEqual(await kaizenPoll({ tokensPerWeek: 1000 }), []);
  writeFileSync(state, JSON.stringify({ at: new Date(Date.now() - 3_700_000).toISOString() }));
  assert.match((await kaizenPoll({ tokensPerWeek: 1000 })).join('\n'), /started \d+ on claude/);
  assert.ok(await gone(JSON.parse(readFileSync(state, 'utf8')).run.pid));
});

test('watcher kaizen by itself: its hours end at their end, also where a clock change repeats it', async () => {
  const { windowEnd } = await import('../src/runs.mts');
  const zone = process.env['TZ'];
  process.env['TZ'] = 'America/New_York';
  try {
    const end = (hours: string, now: string) => new Date(windowEnd(hours, new Date(now))).toISOString();
    assert.equal(end('01:00-01:30', '2026-11-01T06:10:20Z'), '2026-11-01T06:30:00.000Z');
    assert.equal(end('22:00-06:00', '2026-12-10T04:00:00Z'), '2026-12-10T11:00:00.000Z');
  } finally { if (zone === undefined) delete process.env['TZ']; else process.env['TZ'] = zone; }
});

test('watcher kaizen by itself: a run stops once it is switched off, and once a start waits, which holds the next one too', async () => {
  const off = going();
  assert.match((await kaizenPoll()).join('\n'), /stopped: kaizen\.auto is off/);
  assert.ok(await gone(off));
  const { pollKaizen } = await import('../src/runs.mts');
  const poll = () => ({ seen: new Map(), hostWaits: new Set(['no room']), readyWaits: new Map(), cfg: { kaizen: { auto: { tokensPerWeek: 1000, actions: ['score'], repos: null, hours: null } } } }) as unknown as Parameters<typeof pollKaizen>[0];
  const lines: string[] = [], log = console.log;
  console.log = (line: string) => { lines.push(line); };
  const waiting = going();
  try { pollKaizen(poll(), []); assert.ok(await gone(waiting)); writeFileSync(state, '{}'); pollKaizen(poll(), []); } finally { console.log = log; }
  assert.match(lines[0]!, /stopped: a start waits \(no room\)/);
  assert.match(lines[1]!, /held: a start waits \(no room\)/);
});

test('watcher timed run: with no watcher running, its process group, a grandchild too, ends at its time and the log ends with its exit status', async () => {
  // The script starts a grandchild that runs on, names it and runs on itself.
  const script = join(root, 'timed-script.mjs'), out = join(root, 'timed-run.log');
  writeFileSync(script, `import { spawn } from 'node:child_process';
console.log('grandchild ' + spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).pid);
setInterval(() => {}, 1000);
`);
  const until = Date.now() + 5000;
  // Read back through the same descriptor, never by path again.
  const fd = openSync(out, 'w+');
  const run = spawn(process.execPath, [fileURLToPath(new URL('../src/timed-run.mts', import.meta.url)), String(until), script], { detached: true, stdio: ['ignore', fd, fd] });
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 300 && alive(-run.pid!); i++) await new Promise((done) => setTimeout(done, 100));
  assert.ok(Date.now() >= until);
  assert.equal(alive(-run.pid!), false);
  const text = Buffer.alloc(fstatSync(fd).size);
  readSync(fd, text, 0, text.length, 0);
  closeSync(fd);
  const [first, ...rest] = text.toString('utf8').trim().split('\n');
  assert.ok(await gone(Number(first!.split(' ')[1])), 'the grandchild still runs');
  assert.deepEqual(rest, ['run exit 1']);
});

test('weekly token limit: a reached one holds new work of its host, owner or repository only, says until when, and holds no repair; unread records hold new work where a limit is set', () => {
  const DAY = 24 * 3_600_000, now = Date.now(), at = (days: number) => new Date(now + days * DAY).toISOString();
  // An output token weighs 5.
  const ended = (job: string, repo: string, days: number, output: number, over = {}) => ({ event: 'ended', at: at(days), repo, issue: null, pr: null, job, kind: 'build', start: at(days), outcome: 'done', tokens: [{ agent: 'claude', model: 'opus', account: 'a', subagent: false, reviewer: false, input_tokens: 0, output_tokens: output, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }], sessions: [job], ...over });
  const records = [
    ended('past', 'o/busy', -8, 9000), ended('early', 'O/Busy', -6, 100), ended('late', 'o/busy', -2, 20),
    // The running job goes on in this one's session, whose tokens its own read counts again.
    ended('cut', 'o/busy', -1, 60, { outcome: 'limit' }),
    ended('else', 'o/other', -3, 200), ended('far', 'x/y', -4, 40),
  ];
  const running = { job: 'goes', first: 'cut', sessionProvider: provider, repo: 'o/busy', branch: 'feat/1-x', started: at(-1), spent: { tokens: 600, sessions: ['cut', 'goes'] } };
  writeFileSync(join(dir, 'tasks.jsonl'), records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const poll = (host: number | false, owner: number | false, repo: number | false) => pollOf({ maxOpenPullRequests: 20, maxNeedsOwner: 10, maxTokensPerWeek: host, watch: { owners: { o: { maxTokensPerWeek: owner, repos: { 'o/busy': { maxTokensPerWeek: repo } } } }, repos: {} } } as unknown as Parameters<typeof pollOf>[0], { jobs: [running], running: new Set(['o/busy@feat/1-x']) });
  const held = (p: ReturnType<typeof poll>) => ['o/busy', 'o/other', 'x/y'].map((repo) => scopeHeld(p, repo, true));
  const until = (days: number) => `until ${at(days).slice(0, 16)}Z at the earliest`;

  assert.deepEqual(held(poll(false, false, false)), [null, null, null]);
  assert.deepEqual(held(poll(2401, 2201, 1201)), [null, null, null]);
  // 500 + 100 + 600: it has room once the oldest job is 7 days past.
  const busy = poll(false, false, 1200);
  assert.deepEqual(held(busy), [`repo o/busy maxTokensPerWeek 1200 (1200 used in 7 days), ${until(1)}`, null, null]);
  assert.equal(scopeHeld(busy, 'o/busy', false), null);
  assert.deepEqual(scopesNow(busy).map((s) => [s.name, s.week]), [['host', undefined], ['owner o', undefined], ['repo o/busy', { limit: 1200, tokens: 1200, until: at(1) }]]);
  // The oldest two leave 1100 of 2200, the running one's 600 for a week.
  const owner = `owner o maxTokensPerWeek 1200 (2200 used in 7 days), ${until(4)}`;
  assert.deepEqual(held(poll(false, 1200, false)), [owner, owner, null]);
  const host = `host maxTokensPerWeek 600 (2400 used in 7 days), until `;
  assert.ok(held(poll(600, false, false)).every((h) => h?.startsWith(host)));

  rmSync(join(dir, 'tasks.jsonl'));
  mkdirSync(join(dir, 'tasks.jsonl'));
  const log = console.log;
  console.log = () => {};
  try { assert.deepEqual(held(poll(false, false, 1200)), ['repo o/busy maxTokensPerWeek 1200 (its use not read)', null, null]); } finally { console.log = log; rmSync(join(dir, 'tasks.jsonl'), { recursive: true }); }
});

test('watcher whoseWork: mine takes the tickets of its login and the pull requests of its login or App alone, fixes no red default branch, renews its claims and releases none of another login; mine-and-shared also takes the work of nobody', async () => {
  // o/team: ready issues #2 (me), #3 (kim) and #4 (nobody); red pull requests #5 (me), #6 (kim, a code owner) and #10 (the App); a red default
  // branch; claims of long ago on #7 (kim set the label), #8 (me, its worker gone) and #9 (me, its worker runs and takes the one slot).
  const old = '2026-12-01T00:00:00Z', oid = 'e'.repeat(40);
  const issue = (n: number, label: string, ...assignees: string[]) => ({ number: n, title: `Issue ${n}`, labels: [{ name: label }], assignees: assignees.map((login) => ({ login })), createdAt: old, updatedAt: old, body: SPEC });
  const pull = (n: number, login: string) => ({ number: n, url: `https://github.com/o/team/pull/${n}`, title: 'x', author: { login }, headRefName: `feat/${n}-x`, headRefOid: String(n % 10).repeat(40), baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', reviewDecision: '', statusCheckRollup: [{ name: 'ci', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: old, completedAt: old }], createdAt: old, updatedAt: old });
  const branch = `{"name":"main","target":{"oid":"${oid}","statusCheckRollup":{"state":"FAILURE"},"history":{"nodes":[]}}}`;
  const red = JSON.stringify({ name: 'unit', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: old, completedAt: old, detailsUrl: 'https://github.com/o/team/actions/runs/12/job/120', checkSuite: { workflowRun: { databaseId: 12, workflow: { name: 'ci' } } } });
  const calls = join(root, 'team.log'), team = join(root, 'team-bin');
  mkdirSync(team);
  writeFileSync(join(team, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
label() { printf '{"event":"labeled","label":"%s","actor":"%s","at":"${old}"}\\n' "$1" "$2"; }
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${branch}}}}' ;;
  *userContentEdits*) echo '${UNEDITED}' ;;
  *"-f oid=${oid} --jq"*) echo '${red}' ;;
  "api repos/o/team/actions/runs/12 "*) echo o/team ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":${branch},"f0":null,"f1":{"text":"* @kim"},"f2":null,"f3":null}}}' ;;
  "issue list -R o/team --label cl:ready-for-agent "*) printf '%s\\n' '${JSON.stringify([issue(2, 'cl:ready-for-agent', 'kim', 'Me'), issue(3, 'cl:ready-for-agent', 'kim'), issue(4, 'cl:ready-for-agent')])}' ;;
  "issue list -R o/team --label cl:session "*) printf '%s\\n' '${JSON.stringify([issue(7, 'cl:session', 'me'), issue(8, 'cl:session', 'me'), issue(9, 'cl:session', 'me')])}' ;;
  "pr list -R o/team --state open"*) printf '%s\\n' '${JSON.stringify([pull(5, 'me'), pull(6, 'kim'), pull(10, 'app/cedar-app')])}' ;;
  "pr list"*|"issue list"*|"label list"*) echo '[]' ;;
  *issues/7/timeline*) label cl:session kim ;;
  *issues/[89]/timeline*) label cl:session me ;;
  *timeline*) label cl:ready-for-agent me ;;
  *issues/[789]/events*) printf 'HTTP/2 200\\n\\n1\\n'; label cl:session x ;;
  *collaborators/*/permission*) echo '{"permission":"admin"}' ;;
  *) ;;
esac
`, { mode: 0o755 });
  const key = { file: join(root, 'app.pem') };
  writeFileSync(key.file, 'key', { mode: 0o600 });
  // What one poll logs of o/team, by the number it names, and its writes to the issues.
  const poll = async (setting: object) => {
    writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, workers: { tokens: { github: { app: { client: 'Iv23liTEAM', key } } } }, watch: { owners: { o: { workMode: 'off', ...setting, repos: { 'o/team': { workMode: 'build', path: join(root, 'team') } } } } } }));
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'job-9', sessionProvider: provider, repo: 'o/team', branch: 'fix/9-x', issue: 9, started: new Date().toISOString(), flow: { run: 'r9', step: 'build', occurrence: 1, kind: 'build' } }]));
    writeFileSync(calls, '');
    // Each poll is a new watcher run, which logs every hold anew.
    logAt('info');
    const lines: string[] = [], { log } = console, path = process.env['PATH'];
    console.log = (line: string) => { lines.push(String(line).replace(/^\S+ \w+ /, '')); };
    process.env['PATH'] = `${team}:${path}`;
    try { await cycle({ ...memory(), discovered: new Map([['o', { at: Date.now(), listed: [] }]]), appBotCache: { key: `Iv23liTEAM\0github.com\0${JSON.stringify(key)}`, login: 'cedar-app[bot]', at: Date.now() } }); } finally { console.log = log; process.env['PATH'] = path; }
    const gh = readFileSync(calls, 'utf8').split('\n');
    return { lines, gh, of: (at: string) => lines.filter((l) => l.startsWith(`o/team${at}: `)).join('\n'), claims: gh.filter((l) => /^issue comment|^api -X DELETE .*cl%3Asession/.test(l)) };
  };
  const mine = await poll({ whoseWork: 'mine' }), shared = await poll({ whoseWork: 'mine-and-shared' }), all = await poll({});
  const numbers = ({ lines }: typeof mine, what: RegExp) => lines.flatMap((l) => (what.test(l) ? [Number(/^o\/team#(\d+): /.exec(l)?.[1])] : []));
  assert.deepEqual(numbers(mine, /follow-up held: /), [5, 10]);
  assert.match(mine.of('#6'), /^o\/team#6: skip: by kim, whoseWork mine leaves it alone$/);
  assert.deepEqual(numbers(mine, /not picked: /), [2]);
  assert.match(mine.of(' main'), /merges held, no fix: whoseWork mine leaves it to a watcher that does the shared work$/);
  assert.deepEqual(mine.gh.filter((l) => /issues\/[346]\/|dependabot\/alerts/.test(l)), []);
  // #8 is released; #9 gets its heartbeat; #7 stays.
  assert.deepEqual(mine.claims, ['api -X DELETE repos/o/team/issues/8/labels/cl%3Asession', 'issue comment 8 -R o/team --body-file -', 'issue comment 9 -R o/team --body-file -']);
  // The shared work beside: the ticket of nobody, the red default branch, the alerts and every stale claim, but no ticket or pull request of kim.
  assert.deepEqual(numbers(shared, /follow-up held: /), [5, 10]);
  assert.match(shared.of('#6'), /^o\/team#6: skip: by kim, whoseWork mine-and-shared leaves it alone$/);
  assert.deepEqual(numbers(shared, /not picked: /), [2, 4]);
  assert.match(shared.of(' main'), /the fix waits: /);
  assert.ok(shared.gh.some((l) => l.includes('dependabot/alerts')));
  assert.deepEqual(shared.claims, [7, 8].flatMap((n) => [`api -X DELETE repos/o/team/issues/${n}/labels/cl%3Asession`, `issue comment ${n} -R o/team --body-file -`]).concat('issue comment 9 -R o/team --body-file -'));
  // Without the setting the same poll goes for all of them.
  assert.deepEqual(numbers(all, /follow-up held: /), [5, 6, 10]);
  assert.match(all.of('#3') + all.of('#4'), /not picked: .*not picked: /s);
  assert.match(all.of(' main'), /the fix waits: /);
});
