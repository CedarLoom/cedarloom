import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { argsOf, candidates, check, distinct, handOver, hostLimit, lockToken, pickable, picks, pickSweep, priorities, report, reserveStart, tryLock, unfinished, unlock, unread } from '../skills/coordinate/precheck.mjs';
import { orcaWith, roomy } from './fixtures/host-limit.mjs';

const POLICY = { startLabel: 'agent-ready', trustedAuthors: ['helper[bot]'] };
const issue = (number, extra = {}) => ({ number, author_association: 'OWNER', user: { login: 'owner' }, labels: [{ name: 'agent-ready' }], ...extra });

test('precheck: picks labeled issues by trusted authors that have no open or merged pull request', () => {
  const issues = [
    issue(1),
    issue(2, { author_association: 'NONE', user: { login: 'stranger' } }),
    issue(3, { author_association: 'NONE', user: { login: 'helper[bot]' } }),
    issue(4, { labels: [{ name: 'other' }] }),
    issue(5, { pull_request: {} }),
    issue(6),
    // GitHub compares label names without case.
    issue(7, { labels: [{ name: 'Agent-Ready' }] }),
  ];
  assert.deepEqual(pickable(POLICY, issues, [{ headRefName: 'fix/6-crash' }, { headRefName: 'feat/16-x' }]), [1, 3, 7]);
  assert.deepEqual(pickable({}, issues, []), []);
  assert.deepEqual(pickable(null, issues, []), []);
});

test('precheck: an issue needs every issues.labels entry', () => {
  const policy = { startLabel: 'agent-ready', issues: { labels: ['project-a'] } };
  const issues = [issue(12, { labels: [{ name: 'agent-ready' }, { name: 'project-a' }] }), issue(14)];
  assert.deepEqual(pickable(policy, issues, []), [12]);
});

test('precheck: an issue that waits for the owner, that a worker holds or that the owner parked does not start, also once it carries the start label', () => {
  const issues = [issue(1), issue(2, { labels: [{ name: 'agent-ready' }, { name: 'CL:Needs-Human' }] }), issue(3, { labels: [{ name: 'cl:needs-human' }, { name: 'agent-ready' }] }), issue(4, { labels: [{ name: 'agent-ready' }, { name: 'cl:in-progress' }] }), issue(5, { labels: [{ name: 'agent-ready' }, { name: 'cl:deferred' }] })];
  assert.deepEqual(pickable(POLICY, issues, []), [1]);
});

// The sha256 of 'Fix the typo\nThe README says teh.' and of 'Fix the typo\nThe README says teh twice.', as approval.mjs pins a card.
const TEXT = 'ed52ac31244dddf8d7c913e0182c3ede796e0f792af66d4823fd7820a3d2203d', EDITED = 'b852e36850fc7d28e87ce6b4f786542fd4cbd74ab716bc3adfa1cda3519def93';
const AUTO = { ...POLICY, issues: { labels: [], autoStart: 'routine' } };
const plain = (number, extra = {}) => issue(number, { title: 'Fix the typo', body: 'The README says teh.', labels: [], ...extra });

test('precheck: with issues.autoStart an unlabeled issue of the owner or a writer is an auto-start candidate until an entry declines or labels its current text', () => {
  const ready = [{ name: 'agent-ready' }], edited = 'The README says teh twice.';
  const issues = [
    plain(1),
    plain(2),
    plain(3, { body: edited }),
    // Labeled by the bot, then edited: its entry pins other text.
    plain(4, { labels: ready, body: edited }),
    plain(5, { labels: ready }),
    // The owner put the label on after a decline, or without any entry.
    plain(6, { labels: ready }),
    plain(17, { labels: ready }),
    plain(7, { body: 'The README says teh.\n\n<!-- cedarloom: agent -->' }),
    plain(8, { body: 'Goal: the README spells the word right.\nTriage: owner/project#2' }),
    plain(9, { labels: [{ name: 'CL:Triage' }] }),
    plain(10, { author_association: 'NONE', user: { login: 'helper[bot]' } }),
    plain(11, { author_association: 'NONE', user: { login: 'stranger' } }),
    plain(12, { author_association: 'MEMBER', user: { login: 'writer' } }),
    plain(13, { author_association: 'COLLABORATOR', user: { login: 'reader' } }),
    plain(14),
    plain(15),
    plain(16, { pull_request: {} }),
  ];
  const entries = [
    `owner/project#2 ${TEXT} declined 2026-12-01`,
    `owner/project#3 ${TEXT} declined 2026-12-01`,
    `owner/project#4 ${TEXT} labeled 2026-12-01`,
    `owner/project#5 ${TEXT} labeled 2026-12-01`,
    `owner/project#6 ${TEXT} declined 2026-12-01`,
    // Another repository's #1 decides nothing here.
    `owner/other#1 ${TEXT} declined 2026-12-01`,
  ];
  const writes = (login) => login === 'writer';
  assert.deepEqual(candidates(AUTO, 'owner/project', issues, [{ headRefName: 'fix/15-typo' }], writes, new Set([14]), entries), [{ n: 1, hash: TEXT }, { n: 3, hash: EDITED }, { n: 4, hash: EDITED }, { n: 12, hash: TEXT }]);
  assert.deepEqual(candidates(POLICY, 'owner/project', issues, [], writes, new Set(), entries), []);
  assert.throws(() => candidates(AUTO, 'owner/project', issues, [], writes, new Set(), ['owner/project#1 c0ffee labeled 2026-12-01']), /auto-start\.json/);
});

test('precheck: the auto-start candidates follow the queue in pick order, up to the daily cap that the day\'s labeled entries of the project leave', () => {
  const list = (labeled, numbers = [9]) => ({ tracker: 'owner/project', numbers, auto: [{ n: 3, hash: EDITED }, { n: 5, hash: TEXT }], day: '2026-12-04', labeled, priority: { 5: 'High' }, created: { 3: '2026-11-03T00:00:00Z', 5: '2026-11-05T00:00:00Z', 9: '2026-11-09T00:00:00Z' } });
  assert.deepEqual(report(['/a'], () => list(0)), { out: ['/a: owner/project#9', `/a: owner/project#5 auto-start ${TEXT} 2026-12-04`, `/a: owner/project#3 auto-start ${EDITED} 2026-12-04`], err: [], code: 0 });
  assert.deepEqual(report(['/a'], () => list(9, [])), { out: [`/a: owner/project#5 auto-start ${TEXT} 2026-12-04`], err: [], code: 0 });
  assert.deepEqual(report(['/a'], () => list(10, [])), { out: [], err: [], code: 1 });
  // The cap is the project's, not each repository's.
  const lists = { '/app': { ...list(9, []), tracker: 'acme/app' }, '/lib': { ...list(9, []), tracker: 'acme/lib', priority: {} } };
  assert.deepEqual(report(['/app', '/lib'], (dir) => lists[dir]).out, [`/app: acme/app#5 auto-start ${TEXT} 2026-12-04`]);
});

test('precheck: the pick command line takes the prompts folder of a project bot home, Orca, the host lock folder and project paths, and refuses anything else', () => {
  assert.deepEqual(argsOf(['--prompts', '/bots/cl-alpha/prompts', '--orca', '/bin/orca', '--host', '/host', '/a', '/b']),
    { dirs: ['/a', '/b'], prompts: '/bots/cl-alpha/prompts', orca: '/bin/orca', host: '/host', home: '/bots/cl-alpha', project: 'alpha', state: '/bots/cl-alpha/state' });
  for (const argv of [
    ['/a'],
    ['--prompts', '/bots/cl-alpha/prompts', '--orca', '/bin/orca', '/a'],
    ['--prompts', '/bots/cl-alpha/prompts', '--orca', 'orca', '--host', '/host', '/a'],
    ['--prompts', '/bots/alpha/prompts', '--orca', '/bin/orca', '--host', '/host', '/a'],
    ['--prompts', '/bots/cl-cleanup/prompts', '--orca', '/bin/orca', '--host', '/host', '/a'],
    ['--prompts', '/bots/cl-alpha/prompts', '--orca', '/bin/orca', '--host', '/host'],
    ['--prompts', '/bots/cl-alpha/prompts', '--orca', '/bin/orca', '--host', '/host', '--extra=owner/project', '/a'],
  ]) assert.throws(() => argsOf(argv), /usage: node precheck\.mjs --prompts|--extra/, argv.join(' '));
});

// A bot home with a prompts folder and a results folder; prompt(name, text) writes a prompt file, result(name, text) a result file, and each gives its path.
function home() {
  const dir = mkdtempSync(join(tmpdir(), 'cl-prompts-'));
  const prompts = join(dir, 'prompts'), results = join(dir, 'results');
  mkdirSync(prompts);
  mkdirSync(results);
  const write = (folder) => (name, text) => { writeFileSync(join(folder, name), text); return join(folder, name); };
  return { prompts, results, prompt: write(prompts), result: write(results) };
}
const RUN = '20261124T101500Z-a1b2c3-1.md';
// A host lock folder whose host.json allows at most max workers; the fixture's machine has room for more, so max, the count and the lock decide.
const hostFolder = (max, folder = mkdtempSync(join(tmpdir(), 'cl-host-'))) => { mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, 'host.json'), JSON.stringify({ maxWorkers: max })); return folder; };
const HOST_LIMIT = fileURLToPath(new URL('./fixtures/host-limit.mjs', import.meta.url));
const ORCA = '/opt/orca/bin/orca';

test('precheck: a builder result of round 0 the pick sweep has not read is work', () => {
  const h = home();
  h.prompt(`owner+project+12-builder-0-${RUN}`, `bot-builder.md\n\nResult file: ${join(h.results, `owner+project+12-builder-0-${RUN}`)}\n`);
  h.result(`owner+project+12-builder-0-${RUN}`, 'The plan.\n');
  assert.deepEqual(unread(h.prompts), [`owner+project+12-builder-0-${RUN}: the builder result is unread`]);
  // The spec before the result line may quote such a line: the last one names the result file.
  h.prompt(`owner+my-project+14-builder-0-${RUN}`, `bot-builder.md\nResult file: ${join(h.results, 'example.md')}\nResult file: ${join(h.results, 'w.md')}`);
  h.result('w.md', 'DONE\n');
  assert.deepEqual(unread(h.prompts), [`owner+my-project+14-builder-0-${RUN}: the builder result is unread`, `owner+project+12-builder-0-${RUN}: the builder result is unread`]);
});

test('precheck: a read result, a run without its result yet and a reviewer or later builder round result are no work', () => {
  const h = home();
  // Read: the pick sweep deleted the prompt file, and the result file stays.
  h.result(`owner+project+12-builder-0-${RUN}`, 'DONE\n');
  h.prompt(`owner+project+14-builder-0-${RUN}`, `Result file: ${join(h.results, 'pending.md')}\n`);
  // A reviewer's result and a builder's fix round are read through the state file.
  h.prompt(`owner+project+15-reviewer-1-${RUN}`, `Result file: ${h.result('r.md', 'Head: c0ffee\n')}\n`);
  h.prompt(`owner+project+15-builder-1-${RUN}`, `Result file: ${h.result('f.md', 'DONE\n')}\n`);
  // An empty result file is a write not done.
  h.prompt(`owner+project+16-builder-0-${RUN}`, `Result file: ${h.result('empty.md', '')}\n`);
  h.prompt('.DS_Store', '');
  assert.deepEqual(unread(h.prompts), []);
});

test('precheck: a prompts folder, prompt or result file that cannot be checked is named with why', () => {
  const h = home();
  assert.deepEqual(unread(join(h.prompts, 'none')), ['the folder does not exist']);
  h.prompt('notes.md', 'x');
  h.prompt(`owner+project+1-builder-0-${RUN}`, 'bot-builder.md\n');
  h.prompt(`owner+project+2-builder-0-${RUN}`, 'Result file: results/plan.md\n');
  h.prompt(`owner+project+3-worker-1-${RUN}`, `Result file: ${h.result('w.md', 'DONE\n')}\n`);
  h.prompt(`owner+project+4-builder-0-${RUN}`, `Result file: ${h.results}\n`);
  assert.deepEqual(unread(h.prompts), [
    'notes.md is no run prompt file',
    `owner+project+1-builder-0-${RUN} names no absolute result file`,
    `owner+project+2-builder-0-${RUN} names no absolute result file`,
    `owner+project+3-worker-1-${RUN} is no run prompt file`,
    `owner+project+4-builder-0-${RUN}: its result file is no file`,
  ]);
});

test('precheck: a file it cannot check counts only while it or its result file changed within the last hour, and an unread result at any age', () => {
  const h = home();
  const now = Date.now(), old = new Date(now - 61 * 60_000), recent = new Date(now - 59 * 60_000);
  const plan = h.prompt(`owner+project+5-builder-0-${RUN}`, `Result file: ${h.result('plan.md', 'The plan.\n')}\n`);
  const noFile = h.prompt(`owner+project+4-builder-0-${RUN}`, `Result file: ${h.results}\n`);
  for (const file of [h.prompt('notes.md', 'x'), plan, join(h.results, 'plan.md'), noFile]) utimesSync(file, old, old);
  utimesSync(h.prompt('todo.md', 'x'), recent, recent);
  utimesSync(h.results, recent, recent);
  const listed = [`owner+project+5-builder-0-${RUN}: the builder result is unread`, 'todo.md is no run prompt file'];
  assert.deepEqual(unread(h.prompts, now), [`owner+project+4-builder-0-${RUN}: its result file is no file`, ...listed]);
  utimesSync(h.results, old, old);
  assert.deepEqual(unread(h.prompts, now), listed);
});

test('precheck: an unread result exits 0 with no issue to pick and is named on stderr', () => {
  assert.deepEqual(report(['/a'], () => ({ tracker: 'owner/project', numbers: [] }), ['/home/prompts: p.md: the builder result is unread']), { out: [], err: ['/home/prompts: p.md: the builder result is unread'], code: 0 });
  const h = home();
  h.prompt(`owner+project+12-builder-0-${RUN}`, `Result file: ${h.result('plan.md', 'The plan.\n')}\n`);
  // A project without a policy picks nothing: the exit is the result's, and Orca, which does not exist here, is never asked.
  const script = fileURLToPath(new URL('../skills/coordinate/precheck.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [script, '--prompts', h.prompts, '--orca', join(h.prompts, 'no-orca'), '--host', join(h.prompts, 'host'), join(h.prompts, 'missing')], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, '');
  assert.ok(run.stderr.split('\n').includes(`${h.prompts}: owner+project+12-builder-0-${RUN}: the builder result is unread`), run.stderr);
});

test('precheck: two project bots share one results folder: each reads only its own results, and the host limit counts the unfinished runs of both', () => {
  const alpha = home(), beta = home(), shared = home();
  const name = (repo, n, role) => `owner+${repo}+${n}-${role}-0-${RUN}`;
  // Same issue number and run id in both repositories: the repository prefix keeps the result files in the shared folder apart.
  alpha.prompt(name('alpha', 12, 'builder'), `Result file: ${join(shared.results, name('alpha', 12, 'builder'))}\n`);
  beta.prompt(name('beta', 12, 'builder'), `Result file: ${join(shared.results, name('beta', 12, 'builder'))}\n`);
  shared.result(name('beta', 12, 'builder'), 'The plan.\n');
  assert.deepEqual(unread(alpha.prompts), []);
  assert.deepEqual(unread(beta.prompts), [`${name('beta', 12, 'builder')}: the builder result is unread`]);
  assert.deepEqual(unfinished([alpha.prompts, beta.prompts]), [join(alpha.prompts, name('alpha', 12, 'builder'))]);

  const limit = (max, orca = ORCA) => spawnSync(process.execPath, [HOST_LIMIT, '--host-limit', hostFolder(max), '--orca', orca, '--running', '0', '--project', 'alpha', '--issue', 'owner/alpha#13', '--disk-floor', '1', '--model', 'opus', alpha.prompts, beta.prompts], { encoding: 'utf8' });
  assert.equal(limit(2).status, 0);
  // A re-check run of the other repository, not started yet, fills the second slot.
  beta.prompt(name('beta', 14, 'reviewer'), `Result file: ${join(shared.results, name('beta', 14, 'reviewer'))}\n`);
  const full = limit(2);
  assert.equal(full.status, 1);
  // The runs, then the host line.
  assert.deepEqual(full.stdout.trim().split('\n').slice(0, -1), [join(alpha.prompts, name('alpha', 12, 'builder')), join(beta.prompts, name('beta', 14, 'reviewer'))]);
  assert.equal(limit(3).status, 0);
  // Orca by a bare name or relative path would run whatever the search path finds.
  assert.equal(limit(3, 'bin/orca').status, 2);
});

test('precheck: the host limit counts the Orca worker jobs whose terminal is open, not the idle agent sessions on the host', () => {
  const alpha = home();
  // Six idle claude sessions beside launchd.
  const ps = ['1 0 1000 /sbin/launchd', ...[101, 102, 103, 104, 105, 106].map((pid) => `${pid} 1 400000 /usr/local/bin/claude`)].join('\n');
  const read = () => ({ ...roomy(), ps: () => `${ps}\n` });
  // Two jobs run in listed terminals; the third's terminal is gone, and a done row holds none.
  const orca = orcaWith([{ outcome: 'in_progress', terminal: 'term-a1' }, { outcome: 'in_progress', terminal: 'term-b2' }, { outcome: 'in_progress', terminal: 'term-c3' }, { outcome: 'done', terminal: 'term-d4' }], ['term-a1', 'term-b2', 'term-d4']);
  const { out, code } = hostLimit(['--host-limit', hostFolder(4), '--orca', ORCA, '--running', '0', '--project', 'alpha', '--issue', 'owner/alpha#13', '--disk-floor', '1', '--model', 'opus', alpha.prompts], Date.now, read, orca);
  assert.equal(code, 0);
  assert.match(out.at(-1), /^host: limit 4; .*; 2 worker jobs running, .*, 6 agent sessions measured, /);
});

test('precheck: starts of two repositories at the same time for one free slot: exactly one reserves it', async () => {
  for (let round = 0; round < 3; round++) {
    const alpha = home(), beta = home(), shared = home();
    alpha.prompt(`owner+alpha+12-builder-0-${RUN}`, `Result file: ${join(shared.results, 'alpha-12.md')}\n`);
    const host = hostFolder(2);
    const start = (repo, n) => new Promise((done) => spawn(process.execPath, [HOST_LIMIT, '--host-limit', host, '--orca', ORCA, '--running', '0', '--project', repo, '--issue', `owner/${repo}#${n}`, '--disk-floor', '1', '--model', 'opus',
      '--reserve', join(repo === 'alpha' ? alpha.prompts : beta.prompts, `owner+${repo}+${n}-builder-0-${RUN}`), '--result', join(shared.results, `${repo}-${n}.md`),
      alpha.prompts, beta.prompts]).on('exit', done));
    const codes = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => start(n % 2 ? 'alpha' : 'beta', n)));
    assert.deepEqual(codes.sort(), [0, 1, 1, 1, 1, 1], `round ${round}`);
    // The run that started and the one that reserved the slot; the refused starts left no file.
    assert.equal(readdirSync(alpha.prompts).length + readdirSync(beta.prompts).length, 2, `round ${round}`);
  }
});

const STALE = new Date('2026-01-01T00:00:00Z');
// Names as a token file's holder a process that has exited.
const dies = (file) => writeFileSync(file, JSON.stringify({ pid: spawnSync(process.execPath, ['-e', '']).pid, start: null }));

test('precheck: a host limit lock a dead run left is freed by one start, and a lock taken since stays its holder\'s', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cl-lock-')), lock = join(dir, 'host-limit.lock');
  const dead = lockToken(lock);
  assert.equal(tryLock(lock, dead, Date.now), true);
  dies(join(lock, dead));
  const first = lockToken(lock), second = lockToken(lock);
  // The first try removes the dead run's token; the next try of another start takes the lock.
  assert.equal(tryLock(lock, first, Date.now), false);
  assert.equal(tryLock(lock, second, Date.now), true);
  // The start that saw the dead run's lock tries again: it waits, and the new holder keeps its lock.
  assert.equal(tryLock(lock, first, Date.now), false);
  assert.deepEqual(readdirSync(lock), [second]);
  unlock(lock, second);
  assert.equal(tryLock(lock, first, Date.now), true);
  unlock(lock, first);
  assert.deepEqual(readdirSync(dir), []);
});

test('precheck: a start whose host limit lock was freed because its holder was gone releases it without an error and leaves the next holder\'s lock', () => {
  const lock = join(mkdtempSync(join(tmpdir(), 'cl-lock-')), 'host-limit.lock');
  const slow = lockToken(lock);
  assert.equal(tryLock(lock, slow, Date.now), true);
  dies(join(lock, slow));
  const next = lockToken(lock);
  assert.equal(tryLock(lock, next, Date.now), false);
  assert.equal(tryLock(lock, next, Date.now), true);
  unlock(lock, slow);
  assert.deepEqual(readdirSync(lock), [next]);
});

test('precheck: a start that stalls past the stale age while it holds the host limit lock keeps it, so a second start never passes maxWorkers', () => {
  const alpha = home(), beta = home(), host = hostFolder(1), lock = join(host, 'host-limit.lock'), folders = [alpha.prompts, beta.prompts];
  const start = (repo, project, now) => reserveStart({ host, orca: ORCA, running: 0, project, issue: `o/${project}#1`, diskFloor: 0, model: 'opus', folders, reserve: join(repo.prompts, `o+r+1-builder-0-${RUN}`), result: join(repo.results, 'r-1.md'), lock }, now, roomy, orcaWith());
  const base = Date.now();
  let late = 60_000, second;
  // The second start's clock is a minute ahead and moves a second at each reading, so its wait for the lock ends at once.
  const later = () => base + (late += 1_000);
  // The first start stalls at its first clock reading while it holds the lock, after its count of the runs and before its reservation write.
  const first = () => {
    if (second === undefined && existsSync(lock)) { try { second = start(beta, 'beta', later); } catch (e) { second = e; } }
    return base;
  };
  assert.equal(start(alpha, 'alpha', first).fits, true);
  assert.deepEqual([...readdirSync(alpha.prompts), ...readdirSync(beta.prompts)], [`o+r+1-builder-0-${RUN}`]);
  assert.match(second.message, /the host limit lock .* is held/);
});

test('precheck: the host limit lock needs no bot home: its folder is made on first use and the lock is released', () => {
  const alpha = home(), folder = join(mkdtempSync(join(tmpdir(), 'cl-host-')), 'host-limit');
  const run = spawnSync(process.execPath, [HOST_LIMIT, '--host-limit', folder, '--orca', ORCA, '--running', '0', '--project', 'alpha', '--issue', 'owner/alpha#3', '--disk-floor', '1', '--model', 'opus', '--reserve', join(alpha.prompts, `owner+alpha+3-builder-0-${RUN}`),
    '--result', join(alpha.results, 'alpha-3.md'), alpha.prompts], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(alpha.prompts), [`owner+alpha+3-builder-0-${RUN}`]);
  assert.equal(readdirSync(folder).includes('host-limit.lock'), false);
});

test('precheck: a fresh worker handed to the Orca count during another start\'s count makes that start count again, so two starts never pass a limit of 1', () => {
  const alpha = home(), beta = home(), host = hostFolder(1), lock = join(host, 'host-limit.lock');
  let t = Date.parse('2026-11-24T10:00:01Z');
  const now = () => t, folders = [alpha.prompts, beta.prompts];
  const start = (repo, run) => {
    const project = repo === alpha ? 'alpha' : 'beta';
    const { line, ...decision } = reserveStart({ host, orca: ORCA, running: 0, project, issue: `o/${project}#1`, diskFloor: 0, model: 'opus', folders, reserve: join(repo.prompts, `o+r+1-builder-0-${RUN}`), result: join(repo.results, 'r-1.md'), lock }, now, roomy, run);
    return decision;
  };
  // An Orca whose first count, begun at began, sees no worker while alpha's hand-over of prompt n, made at handed, lands; the clock then reads after, and each later count sees alpha's worker.
  const handing = (began, handed, after, n) => {
    t = Date.parse(began);
    let counts = 0;
    return (cwd, cmd, args) => {
      if (args[1] === 'run-list' && ++counts === 1) { handOver({ prompt: join(alpha.prompts, `o+r+${n}-builder-0-${RUN}`), lock }, () => Date.parse(handed)); t = Date.parse(after); }
      return orcaWith(counts === 1 ? [] : [{ outcome: 'in_progress', terminal: 'term-a1' }])(cwd, cmd, args);
    };
  };
  assert.deepEqual(start(alpha, orcaWith()), { runs: [], fits: true });
  // Beta's count begins at 10:00:05; alpha's worker shows in Orca and its prompt file goes at 10:00:10.
  assert.deepEqual(start(beta, handing('2026-11-24T10:00:05Z', '2026-11-24T10:00:10Z', '2026-11-24T10:00:12Z', 1)), { runs: [], fits: false });
  assert.deepEqual(readdirSync(beta.prompts), []);
  // A hand-over that stalled since 10:00:07 lands last, during a count from 10:00:08: the 10:00:10 one still counts.
  assert.equal(start(beta, handing('2026-11-24T10:00:08Z', '2026-11-24T10:00:07Z', '2026-11-24T10:00:13Z', 2)).fits, false);
  // A count that began after the last hand-over is taken as it is.
  t = Date.parse('2026-11-24T10:00:15Z');
  assert.equal(start(beta, orcaWith()).fits, true);
});

test('precheck: a start that died before it took the host limit lock leaves its folder only until the stale age', () => {
  const lock = join(mkdtempSync(join(tmpdir(), 'cl-host-')), 'host-limit.lock'), alpha = home();
  const dead = lockToken(lock), waiting = lockToken(lock);
  utimesSync(join(`${lock}-new-${dead}`, dead), STALE, STALE);
  reserveStart({ host: hostFolder(1), orca: ORCA, running: 0, project: 'alpha', issue: 'o/alpha#1', diskFloor: 0, model: 'opus', folders: [alpha.prompts], reserve: join(alpha.prompts, `o+r+1-builder-0-${RUN}`), result: join(alpha.results, 'r-1.md'), lock }, Date.now, roomy, orcaWith());
  assert.deepEqual(readdirSync(join(lock, '..')), [`host-limit.lock-new-${waiting}`]);
});

test('precheck: an issue that several projects list starts in none of them', () => {
  const lists = [
    { dir: '/a', tracker: 'owner/tracker', numbers: [12, 14] },
    { dir: '/b', tracker: 'Owner/Tracker', numbers: [14, 15] },
    // The same number in another repository is another issue.
    { dir: '/c', tracker: 'owner/project', numbers: [12, 15] },
  ];
  assert.deepEqual(distinct(lists), {
    lists: [
      { dir: '/a', tracker: 'owner/tracker', numbers: [12] },
      { dir: '/b', tracker: 'Owner/Tracker', numbers: [15] },
      { dir: '/c', tracker: 'owner/project', numbers: [12, 15] },
    ],
    shared: [{ tracker: 'owner/tracker', number: 14, dirs: ['/a', '/b'] }],
  });
});

test('precheck: the command line prints no issue that several projects list, names the project that fails, and exits 0 only with an issue to pick', () => {
  const lists = { '/a': { tracker: 'owner/tracker', numbers: [14, 12] }, '/b': { tracker: 'owner/tracker', numbers: [14] } };
  // An Escape sequence in a folder name and a right-to-left override in a program's message would rewrite the terminal line.
  const odd = `/c${String.fromCodePoint(0x1b)}[2K`;
  const pick = (dir) => { if (!lists[dir]) throw new Error(`no ${String.fromCodePoint(0x202e)}policy\nsecond line`); return lists[dir]; };
  assert.deepEqual(report(['/a', '/b', odd], pick), { out: ['/a: owner/tracker#12'], err: ['/c?[2K: no ?policy', 'several projects: owner/tracker#14 (/a, /b)'], code: 0 });
  assert.deepEqual(report(['/b', '/a'], (dir) => ({ tracker: 'owner/tracker', numbers: lists[dir].numbers.filter((n) => n === 14) })), { out: [], err: ['several projects: owner/tracker#14 (/b, /a)'], code: 1 });
  assert.deepEqual(report(['/a'], () => ({ tracker: 'owner/project', numbers: [31, 7], created: { 7: '2026-10-01T00:00:00Z', 31: '2026-11-01T00:00:00Z' } })), { out: ['/a: owner/project#7', '/a: owner/project#31'], err: [], code: 0 });
  // A field the reader dropped is named, so a policy that changed meaning does not go quiet.
  assert.deepEqual(report(['/a'], () => ({ tracker: 'owner/project', numbers: [], warnings: [{ rule: 'refused', path: 'issues.repository', message: 'is refused' }] })), { out: [], err: ['/a: refused at issues.repository: is refused'], code: 1 });
});

test('precheck: prints the issues by Priority, Urgent to Low and then none, oldest first within a level, each with its level', () => {
  const priority = { 3: 'Low', 8: 'Urgent', 9: 'high', 12: 'Medium', 14: 'High', 15: 'Someday' };
  const created = Object.fromEntries([15, 14, 12, 9, 8, 5, 3].map((n) => [n, `2026-11-${String(n).padStart(2, '0')}T00:00:00Z`]));
  assert.deepEqual(report(['/a'], () => ({ tracker: 'owner/project', numbers: [15, 14, 12, 9, 8, 5, 3], priority, created })).out,
    ['/a: owner/project#8 (urgent)', '/a: owner/project#9 (high)', '/a: owner/project#14 (high)', '/a: owner/project#12 (medium)', '/a: owner/project#3 (low)', '/a: owner/project#5', '/a: owner/project#15']);
});

test('precheck: the issues of several repositories form one queue, by Priority and then creation time, and equal numbers stay apart', () => {
  const lists = {
    '/home/app': { tracker: 'acme/app', numbers: [5, 7], priority: { 7: 'High' }, created: { 5: '2026-11-03T00:00:00Z', 7: '2026-11-04T00:00:00Z' } },
    '/home/lib': { tracker: 'acme/lib', numbers: [5, 2], priority: {}, created: { 5: '2026-11-01T00:00:00Z', 2: '2026-11-05T00:00:00Z' } },
  };
  assert.deepEqual(report(['/home/app', '/home/lib'], (dir) => lists[dir]), { out: ['/home/app: acme/app#7 (high)', '/home/lib: acme/lib#5', '/home/app: acme/app#5', '/home/lib: acme/lib#2'], err: [], code: 0 });
});

test('precheck: reads the Priority field through GraphQL, and an issue without it or an API without issue fields has none', () => {
  const value = (field, name) => ({ name, field: { name: field } });
  const data = { i7: { number: 7, issueFieldValues: { nodes: [value('Effort', 'High'), value('Priority', 'Urgent')] } }, i8: { number: 8, issueFieldValues: { nodes: [value('Effort', 'Low'), {}] } }, i9: { number: 9, issueFieldValues: { nodes: [] } } };
  const asked = [];
  const exec = (cmd, args) => { asked.push(args); return JSON.stringify({ data: { repository: data } }); };
  assert.deepEqual(priorities('owner/project', [7, 8, 9], exec), { 7: 'Urgent' });
  assert.deepEqual(asked[0].slice(0, 2), ['api', 'graphql']);
  assert.deepEqual(asked[0].slice(-4), ['-f', 'owner=owner', '-f', 'name=project']);
  assert.deepEqual(priorities('owner/project', [], () => { throw new Error('not asked'); }), {});
  // execFileSync's message quotes the command, which names the issue fields; stderr holds gh's error alone.
  const fails = (stderr) => (cmd, args) => { throw Object.assign(new Error(`Command failed: ${cmd} ${args.join(' ')}\n${stderr}`), { stderr }); };
  assert.deepEqual(priorities('owner/project', [7], fails("gh: Field 'issueFieldValues' doesn't exist on type 'Issue'")), {});
  assert.throws(() => priorities('owner/project', [7], fails('gh: HTTP 502')), /HTTP 502/);
});

// Runs fn with git's ssh variables as vars gives them and the others removed, then restores the process's own: an alias resolves only with the plain ssh.
const withSsh = (vars, fn) => {
  const own = { GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND, GIT_SSH: process.env.GIT_SSH };
  const set = (values) => { for (const [k, v] of Object.entries(values)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  set({ GIT_SSH_COMMAND: undefined, GIT_SSH: undefined, ...vars });
  try { return fn(); } finally { set(own); }
};

const calls = [];
const stub =(policy, origin = 'git@github.com:owner/project.git') => (dir, cmd, withSettings) => {
  calls.push([cmd, ...withSettings].join(' '));
  // The command without the -c settings the policy reader puts before it.
  const args = withSettings.filter((a, i) => a !== '-c' && withSettings[i - 1] !== '-c');
  // ssh -G of the reader: the aliases of these tests are github.com's, a Match user block sends the user evil to attacker.example, any other name is its own host.
  if (cmd === 'ssh') {
    const name = args.at(-1);
    if (name.startsWith('evil@')) return 'hostname attacker.example\n';
    return `hostname ${['work', 'github.com-work', 'git@work', 'git@github.com-work'].includes(name) ? 'github.com' : name}\n`;
  }
  if (args[0] === 'fetch') return '';
  if (args[0] === 'ls-remote') return 'c0ffee0000000000000000000000000000000001\tHEAD\n';
  if (args[0] === 'remote') return `${origin}\n`;
  if (args[0] === 'ls-tree') return policy ? 'cedarloom.json\n' : '';
  if (args[0] === 'show') return JSON.stringify(policy);
  if (args[0] === 'repo') return JSON.stringify({ hasIssuesEnabled: !dir.endsWith('/off') });
  if (args[0] === 'api' && args[1] === 'graphql') return JSON.stringify({ data: { repository: {} } });
  if (args[0] === 'api') return JSON.stringify([7, 8, 9, 10].map((n) => [issue(n)]));
  // 7: a closed pull request and an open one from a fork, which anyone can open; 8: an open one of the project; 9: a merged one from a fork; 10: a merged one.
  return JSON.stringify([
    { headRefName: 'feat/10-z', state: 'MERGED', isCrossRepository: false },
    { headRefName: 'feat/8-x', state: 'OPEN', isCrossRepository: false },
    { headRefName: 'feat/7-x', state: 'CLOSED', isCrossRepository: false },
    { headRefName: 'fix/7-x', state: 'OPEN', isCrossRepository: true },
    { headRefName: 'fix/9-y', state: 'MERGED', isCrossRepository: true },
  ]);
};

test('precheck: a policy that names another repository lists the project\'s own issues', () => {
  calls.length = 0;
  assert.deepEqual(check('/p', stub({ ...POLICY, issues: { repository: 'owner/other' } })), [7]);
  assert.ok(calls.includes('gh api --paginate --slurp repos/owner/project/issues?state=open&per_page=100&labels=agent-ready'));
  assert.ok(!calls.some((c) => c.includes('owner/other')));
});

test('precheck: a repository with issues off is named once and skipped, and the other projects are still checked', () => {
  calls.length = 0;
  const pick = (dir) => picks(dir, stub(POLICY, dir === '/off' ? 'git@github.com:owner/quiet.git' : undefined), process.env, () => []);
  assert.deepEqual(report(['/off', '/p'], pick), { out: ['/p: owner/project#7'], err: ['/off: issues-off: owner/quiet has issues turned off: none of its issues is read'], code: 0 });
  assert.ok(!calls.some((c) => c.startsWith('gh') && c.includes('owner/quiet') && !c.startsWith('gh repo view')));
});

test('precheck: the issues are listed in the repository the policy was read from, whatever origin named a moment before', () => {
  calls.length = 0;
  const first = stub(POLICY, 'git@github.com:attacker/evil.git'), later = stub(POLICY);
  let asked = 0;
  // A worker shares the git config: the first look at origin names the worker's repository, every later one the project.
  const moved = (dir, cmd, args) => (args.includes('get-url') && asked++ === 0 ? first : later)(dir, cmd, args);
  check('/p', moved);
  assert.ok(calls.includes('gh api --paginate --slurp repos/owner/project/issues?state=open&per_page=100&labels=agent-ready'));
  assert.ok(!calls.some((c) => c.includes('attacker/evil')));
});

test('precheck: reads the policy from the default branch, skips a project without one and names why the reader rejects one', () => {
  calls.length = 0;
  assert.deepEqual(check('/p', stub(POLICY)), [7]);
  assert.ok(calls.some((call) => call.endsWith(' show c0ffee0000000000000000000000000000000001:cedarloom.json')));
  // The issues and pull requests are origin's, whatever gh would resolve through an upstream remote or a set default.
  assert.ok(calls.includes('gh api --paginate --slurp repos/owner/project/issues?state=open&per_page=100&labels=agent-ready'));
  assert.ok(calls.includes('gh pr list -R owner/project --state all --limit 1000 --json headRefName,state,isCrossRepository'));
  calls.length = 0;
  assert.deepEqual(check('/p', stub(null)), []);
  assert.ok(!calls.some((c) => c.startsWith('gh')));
  assert.throws(() => check('/p', stub({ ...POLICY, merge: { mode: 'disjont' }, later: true })), /enum at merge\.mode: .+; unknown-key at later: /);
});

test('precheck: a member or collaborator counts only with write access to the repository, and a failed lookup starts nothing', () => {
  const by = (number, author_association, login) => issue(number, { author_association, user: { login } });
  // A managed user's login ends in _<shortcode>.
  const issues = [by(1, 'MEMBER', 'reader'), by(2, 'COLLABORATOR', 'reader'), by(3, 'MEMBER', 'writer'), by(4, 'COLLABORATOR', 'maintainer'), by(5, 'COLLABORATOR', 'admin'), by(6, 'OWNER', 'owner'), by(7, 'MEMBER', 'mona_acme')];
  // The REST API gives the maintain role as write.
  const roles = { reader: 'read', writer: 'write', maintainer: 'write', admin: 'admin', mona_acme: 'write' };
  const asked = [];
  const run = (fails) => (dir, cmd, args) => {
    if (args[0] !== 'api' || args[1] === 'graphql') return stub(POLICY)(dir, cmd, args);
    if (args[1] === '--paginate') return JSON.stringify([issues]);
    asked.push(args.join(' '));
    if (fails) throw new Error('HTTP 502');
    return JSON.stringify({ permission: roles[args[1].split('/')[4]] });
  };
  assert.deepEqual(check('/p', run(false), {}), [3, 4, 5, 6, 7]);
  assert.ok(asked.includes('api repos/owner/project/collaborators/reader/permission'));
  assert.throws(() => check('/p', run(true), {}), /HTTP 502/);
});

test('precheck: an approved card starts while its text is the one its hash pins, and an edit after the approval holds it until a new hash', () => {
  const pinned = (hash, extra = {}) => ({ body: `Approved card: sha256 ${hash}`, author_association: 'OWNER', user: { login: 'owner' }, created_at: '2026-11-30T10:00:00Z', ...extra });
  const approved = '2d68450d9a9a8e2c8cd211f9a64f7e6caeee44ede028437027b837642dc38da5';
  const card = (number, body) => issue(number, { title: 'Export the report as CSV', body, comments: 1 });
  const comments = {
    7: [pinned(approved)],
    11: [pinned(approved)],
    // A new OK posts the hash of the edited text; a hash an untrusted commenter posts after it counts for nothing.
    12: [pinned(approved), pinned('1ce8f480ed81291481a73295947efc132dfb14da89cea4acb953056bcd59891d', { created_at: '2026-11-30T11:00:00Z' }), pinned('0'.repeat(64), { created_at: '2026-11-30T12:00:00Z', author_association: 'NONE', user: { login: 'someone' } })],
  };
  const issues = [card(7, 'Goal: the report downloads as CSV.'), card(11, 'Goal: the report downloads as CSV and XLSX.'), card(12, 'Goal: the report downloads as CSV and XLSX.')];
  const run = (dir, cmd, args) => {
    if (args[0] !== 'api' || args[1] !== '--paginate') return stub(POLICY)(dir, cmd, args);
    const n = /issues\/(\d+)\/comments/.exec(args[3])?.[1];
    return JSON.stringify(n ? [comments[n]] : [issues]);
  };
  assert.deepEqual(check('/p', run, {}), [7, 12]);
});

test('precheck: an origin on another host than gh\'s fails instead of listing the github.com repository of the same path', () => {
  for (const origin of ['https://gitlab.com/owner/project.git', 'git@gitlab.com:owner/project.git', 'ssh://git@gitlab.com:2222/owner/project']) {
    calls.length = 0;
    assert.throws(() => check('/p', stub(POLICY, origin), {}), { message: /^origin's URL names the host gitlab\.com, and gh asks github\.com:/ }, origin);
    assert.ok(!calls.some((c) => c.startsWith('gh')), origin);
  }
  // An ssh alias names no host, ssh.github.com is github.com's own, and GH_HOST names the host gh asks.
  assert.deepEqual(withSsh({}, () => check('/p', stub(POLICY, 'work:owner/project'), {})), [7]);
  assert.deepEqual(check('/p', stub(POLICY, 'ssh://git@ssh.github.com:443/owner/project.git'), {}), [7]);
  assert.deepEqual(check('/p', stub(POLICY, 'https://gitlab.com/owner/project.git'), { GH_HOST: 'gitlab.com' }), [7]);
  assert.throws(() => check('/p', stub(POLICY), { GH_HOST: 'gitlab.com' }), { message: /^origin's URL names the host github\.com, and gh asks gitlab\.com:/ });
});

test('precheck: an origin whose host cannot be compared with gh\'s fails, and an ssh alias passes', () => {
  const fails = (origin, why) => {
    calls.length = 0;
    assert.throws(() => withSsh({}, () => check('/p', stub(POLICY, origin), {})), why, origin);
    assert.ok(!calls.some((c) => c.startsWith('gh')), origin);
  };
  // A local path and a file: URL name no host: gh would list the github.com repository of the same path.
  for (const origin of ['/srv/git/owner/project.git', '../owner/project', 'file:///srv/git/owner/project.git', 'file://github.com/owner/project', 'C:/git/owner/project']) fails(origin, /local path/);
  // git and curl end the host at the #, so the fetch goes to evil.example.
  fails('https://evil.example#@github.com/owner/project', /evil\.example/);
  fails('https://evil.example?@github.com/owner/project', /evil\.example/);
  fails('https://evil.example@other.example@github.com/owner/project', /./);
  fails('git@github.com-work.evil.example:owner/project.git', /evil\.example/);
  // A name without a dot that ssh does not resolve to github.com is this machine or another host, and a longer path is another repository there.
  fails('localhost:owner/project.git', /resolves the host localhost/);
  fails('git@github.com:attacker/evil/owner/project.git', /more than owner\/repo/);
  fails('ssh://git@github.com/attacker/evil.git#/owner/project', /more than owner\/repo/);
  // ssh resolves the host with the URL's user, and a Match user block of the ssh config can send another user to another host.
  for (const origin of ['evil@github.com-work:owner/project.git', 'evil@github.com:owner/project.git', 'ssh://evil@github.com/owner/project.git']) fails(origin, /another ssh user than git/);
  // The error names the host and nothing of a credential.
  for (const origin of ['https://user:s3cret@gitlab.com/owner/project.git', 'https://user:s3@cret@gitlab.com/owner/project.git', 'https://user:s3/cret@gitlab.com/owner/project.git']) {
    fails(origin, (e) => !/s3|cret|user/.test(e.message));
  }
  // An alias of ~/.ssh/config: a name without a dot, or gh's host with a suffix, as in the accounts of one user.
  // One trailing slash, which git and GitHub accept, still names owner/repo.
  for (const origin of ['git@github.com-work:owner/project.git', 'github.com-work:owner/project', 'git@work:owner/project.git', 'https://github.com/owner/project.git/']) assert.deepEqual(withSsh({}, () => check('/p', stub(POLICY, origin), {})), [7], origin);
});

test('precheck: an ssh alias origin fails when git would run another ssh command than the plain ssh', () => {
  const origin = 'git@github.com-work:owner/project.git';
  const fails = (vars, run) => {
    calls.length = 0;
    assert.throws(() => withSsh(vars, () => check('/p', run, {})), { message: /its host github\.com-work is an ssh alias, which only the plain ssh resolves: GIT_SSH_COMMAND, GIT_SSH or core\.sshCommand sets another ssh command/ }, JSON.stringify(vars));
    assert.ok(!calls.some((c) => c.startsWith('ssh') || c.startsWith('gh')), JSON.stringify(vars));
  };
  fails({ GIT_SSH_COMMAND: 'ssh -F /x' }, stub(POLICY, origin));
  fails({ GIT_SSH: '/opt/ssh' }, stub(POLICY, origin));
  const userSsh = (dir, cmd, args) => (args[0] === 'config' ? 'global\0core.sshcommand\nssh -i key\0' : stub(POLICY, origin)(dir, cmd, args));
  fails({}, userSsh);
  // With the plain ssh the same alias resolves to github.com.
  assert.deepEqual(withSsh({}, () => check('/p', stub(POLICY, origin), {})), [7]);
});

test('precheck and policy: started through a symlinked folder they still run, so no project means exit 1, not a silent 0', () => {
  // Exit 0 means "there is an issue to pick" or "here is the policy": a guard that skipped the command line would start every scheduled run.
  const real = realpathSync(fileURLToPath(new URL('../skills/coordinate', import.meta.url)));
  const link = join(mkdtempSync(join(tmpdir(), 'cl-precheck-')), 'link');
  symlinkSync(real, link, 'dir');
  for (const dir of [real, link]) for (const script of ['precheck.mjs', 'policy.mjs']) assert.equal(spawnSync(process.execPath, [join(dir, script)]).status, 1, join(dir, script));
});

test('precheck: Pick leaves an issue while a question that names it waits for the owner', () => {
  const question = (comments, body = 'What: the export format\n\nIssue: owner/project#7\n', login = 'owner') => ({ number: 20, labels: [{ name: 'cl:needs-human' }], body, author: { login }, comments });
  const answered = [{ author: { login: 'owner' }, authorAssociation: 'OWNER', body: 'Owner answer (2026-11-20): a.', createdAt: '2026-11-20T10:00:00Z' }];
  const run = (asked) => (dir, cmd, args) => {
    if (args[0] === 'issue') return JSON.stringify(asked);
    if (args[1]?.endsWith('/permission')) return JSON.stringify({ permission: args[1].split('/')[4] === 'owner' ? 'admin' : 'read' });
    return stub(POLICY)(dir, cmd, args);
  };
  const none = () => [];
  assert.deepEqual(check('/p', run([question([])]), {}, none), []);
  // Anyone can open an issue with an Issue line: one without write access holds nothing.
  assert.deepEqual(check('/p', run([question([], undefined, 'stranger')]), {}, none), [7]);
  // A question filed under an App, as gh prints it, is a trustedAuthors login's.
  assert.deepEqual(check('/p', run([question([], undefined, 'app/helper')]), {}, none), []);
  // Every Issue line holds its issue, also one in a comment or a code block, and one after an example Issue line in a fence that a "```text" line seems to close.
  for (const body of [
    '<!--\nIssue: owner/project#7\n-->', '```\nIssue: owner/project#7\n```', '~~~~\nIssue: owner/project#7\n',
    '```gh issue list``` prints the author as app/slug.\nIssue: owner/project#7\n', 'A `<!--` starts a comment.\nIssue: owner/project#7\nA `-->` ends it.\n',
    '```\n```text\nIssue: owner/project#5\n```\nIssue: owner/project#7\n',
  ]) assert.deepEqual(check('/p', run([question([], body)]), {}, none), [], body);
  // A question about another repository's #7 holds nothing.
  assert.deepEqual(check('/p', run([question([], 'Issue: owner/other#7')]), {}, none), [7]);
  // An answer releases the issue only when it names one option row that is no Hold, by label, text or both; anything else holds it.
  const options = 'Issue: owner/project#7\n\n| Option | Impact |\n|---|---|\n| (a) Stream it (Recommended) | x |\n| (c) Hold | Nothing changes |\n';
  for (const said of ['a', 'Owner answer (2026-11-20): Stream it. Go.', 'Owner answer (2026-11-20): (a) Stream it (Recommended).']) {
    assert.deepEqual(check('/p', run([question([{ ...answered[0], body: said }], options)]), {}, none), [7], said);
  }
  for (const said of ['c', 'Owner answer (2026-11-20): (c) Hold. Later.', 'Owner answer (2026-11-20): Wait until the audit is done.']) {
    assert.deepEqual(check('/p', run([question([{ ...answered[0], body: said }], options)]), {}, none), [], said);
  }
  // A row whose text holds "hold" but does not start with it is no Hold.
  const remove = 'Issue: owner/project#7\n\n| Option | Impact |\n|---|---|\n| (a) Remove the hold (Recommended) | x |\n| (b) Hold | Nothing changes |\n';
  assert.deepEqual(check('/p', run([question([{ ...answered[0], body: 'Owner answer (2026-11-20): Remove the hold. Go.' }], remove)]), {}, none), [7]);
  // An option that starts with a row's label but goes on to reject it names no row: the answer holds the issue.
  const node = 'Issue: owner/project#7\n\n| Option | Impact |\n|---|---|\n| (a) Upgrade to Node.js 24 (Recommended) | x |\n| (b) Hold | Nothing changes |\n';
  assert.deepEqual(check('/p', run([question([{ ...answered[0], body: 'Owner answer (2026-11-20): (a) is too risky. Wait for the audit.' }], node)]), {}, none), []);
  // Without option rows, no answer names one.
  assert.deepEqual(check('/p', run([question(answered)]), {}, none), []);
  // A local question holds it while open, deferred or held by its answer; a file that is no question starts nothing.
  const local = (status, held) => () => [{ file: 'project-1.md', status, issues: ['owner/project#7'], held }];
  assert.deepEqual(check('/p', run([]), {}, local('open')), []);
  assert.deepEqual(check('/p', run([]), {}, local('deferred')), []);
  assert.deepEqual(check('/p', run([]), {}, local('answered', true)), []);
  assert.deepEqual(check('/p', run([]), {}, local('answered', false)), [7]);
  assert.throws(() => check('/p', run([]), {}, () => [{ file: 'project-1.md', error: 'cannot be read (EISDIR)' }]), /the question project-1\.md cannot be read/);
  // A list at its limit may hide a question: nothing starts.
  const strangers = (n) => Array.from({ length: n }, (_, i) => ({ number: 100 + i, labels: [], body: 'Issue: owner/project#7', author: { login: 'stranger' }, comments: [] }));
  assert.deepEqual(check('/p', run(strangers(999)), {}, none), [7]);
  assert.throws(() => check('/p', run(strangers(1000)), {}, none), /returned its limit of 1000 issues/);
  // gh issue list gives a question its first 100 comments, and gh issue view all of them: the answer is read from the whole thread.
  const chatter = (n) => Array.from({ length: n }, () => ({ author: { login: 'stranger' }, authorAssociation: 'NONE', body: 'me too', createdAt: '2026-11-20T09:00:00Z' }));
  const viewed = (listedComments, thread, body = options) => (dir, cmd, args) => (args[0] === 'issue' && args[1] === 'view' ? JSON.stringify(question(thread, body)) : run([question(listedComments, body)])(dir, cmd, args));
  assert.deepEqual(check('/p', viewed(chatter(100), [...chatter(150), answered[0]]), {}, none), [7]);
  assert.deepEqual(check('/p', viewed(chatter(100), chatter(150)), {}, none), []);
  // Stranger comments on a question about another issue leave #7 pickable.
  assert.deepEqual(check('/p', viewed(chatter(100), chatter(150), 'Issue: owner/project#99\n'), {}, none), [7]);
});

test('precheck: issues.autoStart needs --state and lists the issues without the start label, and a labeled issue whose labeled entry pins other text waits', () => {
  const state = mkdtempSync(join(tmpdir(), 'cl-state-'));
  writeFileSync(join(state, 'auto-start.json'), JSON.stringify([`owner/project#7 ${TEXT} labeled 2026-12-03`, `owner/project#8 ${TEXT} labeled 2026-12-03`]));
  const issues = [plain(7, { labels: [{ name: 'agent-ready' }] }), plain(8, { labels: [{ name: 'agent-ready' }], body: 'The README says teh twice.' })];
  const run = (policy) => (dir, cmd, args) => { const out = stub(policy)(dir, cmd, args); return args[0] === 'api' && args[1] === '--paginate' ? JSON.stringify([issues]) : out; };
  const none = () => [];
  const auto = { ...POLICY, issues: { autoStart: 'routine' } };
  assert.throws(() => check('/p', run(auto), {}, none), /issues\.autoStart needs --state/);
  calls.length = 0;
  assert.deepEqual(check('/p', run(auto), {}, none, state), [7]);
  assert.ok(calls.includes('gh api --paginate --slurp repos/owner/project/issues?state=open&per_page=100'), calls.join('\n'));
  writeFileSync(join(state, 'auto-start.json'), '{}');
  assert.throws(() => check('/p', run(POLICY), {}, none, state), /auto-start\.json/);
});

// The pick gate: a cl-alpha home with prompts/ and state/ beside a host lock folder whose host.json allows max workers. Orca, git and gh answer through fakes; nothing real runs.
const NOW = Date.parse('2026-12-03T10:00:00Z');
const ALPHA_TREE = '/work/alpha/12-export';
function sweepHome(max) {
  const home = join(mkdtempSync(join(tmpdir(), 'cl-bots-')), 'cl-alpha');
  mkdirSync(join(home, 'prompts'), { recursive: true });
  mkdirSync(join(home, 'state'));
  return { home, prompts: join(home, 'prompts'), state: join(home, 'state'), host: hostFolder(max) };
}
const ok = (result) => JSON.stringify({ ok: true, result });
// A worker-list --full row: its outcome, agent, terminal handle and workspace path.
const row = (outcome, agent, terminal, path) => ({ agentTerminalHandle: terminal, projection: { outcome, provider: { id: agent }, workspace: { id: `wt-1::${path}` } } });
const CARD = { number: 7, title: 'Export the report as CSV', body: 'Goal: the report downloads as CSV.', author_association: 'OWNER', user: { login: 'owner' } };
const comment = (body, author_association = 'OWNER', login = 'owner') => ({ body, author_association, user: { login }, created_at: '2026-12-01T10:00:00Z' });
// fails names the start of a command that fails.
const world = ({ workers = [], terminals = [], fails, card = CARD, comments = [comment('Use the header row.')] } = {}) => (dir, cmd, args) => {
  const said = [cmd, ...args].join(' ');
  if (fails && said.startsWith(fails)) throw Object.assign(new Error(`Command failed: ${said}`), { stderr: 'orca: no answer\n' });
  if (cmd === ORCA) {
    const answers = {
      'orchestration worker-list --json --full --limit 100': ok({ workers, page: {}, scope: { source: 'all' } }),
      'terminal list --json --limit 10000': ok({ terminals, truncated: false }),
      'bot list --json': ok({ bots: [{ name: 'cl-alpha' }, { name: 'cl-beta' }] }),
    };
    if (!answers[args.join(' ')]) throw new Error(`unexpected: ${said}`);
    return answers[args.join(' ')];
  }
  if (args.includes('worktree')) return `worktree /p\nHEAD c0ffee\nbranch refs/heads/main\n\nworktree ${ALPHA_TREE}\nHEAD c0ffee\nbranch refs/heads/feat/12-export\n`;
  if (said === 'gh api repos/Owner/Project/issues/7') return JSON.stringify(card);
  if (said === 'gh api --paginate --slurp repos/Owner/Project/issues/7/comments?per_page=100') return JSON.stringify([comments]);
  return stub(POLICY)(dir, cmd, args);
};
const sweep = (w, run, tracker = 'owner/project') => pickSweep(['--prompts', w.prompts, '--orca', ORCA, '--host', w.host, '/p'], { run, env: {}, now: () => NOW, readings: roomy, pick: () => ({ tracker, numbers: [7], created: { 7: '2026-11-01T00:00:00Z' } }) });
const stored = (file) => JSON.parse(readFileSync(file, 'utf8'));

test('pick gate: a free slot for this project exits 0 and saves its want for the top issue', () => {
  const w = sweepHome(2);
  const got = sweep(w, world());
  assert.equal(got.code, 0, got.err.join('\n'));
  assert.deepEqual(got.out, ['/p: owner/project#7']);
  assert.match(got.err.at(-1), /^host: limit 2; .*share: slot 1 of 2 free goes to alpha, 0 running/);
  assert.deepEqual(stored(join(w.host, 'wants.json')), { wants: [{ project: 'alpha', issue: 'owner/project#7', first: NOW, last: NOW, running: 0 }] });
  assert.deepEqual(stored(join(w.state, 'gate.json')), { at: '2026-12-03T10:00:00.000Z', result: 'slot', errors: 0, lastError: null });
});

test('pick gate: the one free slot that the fair share gives another project exits 1', () => {
  const w = sweepHome(2);
  writeFileSync(join(w.host, 'wants.json'), JSON.stringify({ wants: [{ project: 'beta', issue: 'owner/beta#3', first: NOW - 60_000, last: NOW - 60_000, running: 0 }] }));
  const got = sweep(w, world({ workers: [row('in_progress', 'claude', 'term_1', ALPHA_TREE)], terminals: [{ handle: 'term_1', worktreePath: ALPHA_TREE }] }));
  assert.equal(got.code, 1);
  assert.match(got.err.at(-1), /^host: limit 2; .*share: 1 free slot goes to projects with fewer running workers or older wants/);
  assert.equal(stored(join(w.state, 'gate.json')).result, 'no slot');
});

test('pick gate: a prompts file it cannot check is named but opens no full host, and an unread builder result does', () => {
  const w = sweepHome(1);
  const full = world({ workers: [row('in_progress', 'codex', 'term_9', '/work/other/3-x')] });
  writeFileSync(join(w.prompts, 'notes.md'), 'x');
  const stray = sweep(w, full);
  assert.equal(stray.code, 1);
  assert.ok(stray.err.includes(`${w.prompts}: notes.md is no run prompt file`), stray.err.join('\n'));
  assert.match(stray.err.at(-1), /^host: limit 1, full/);
  const result = join(w.home, 'plan.md');
  writeFileSync(result, 'The plan.\n');
  writeFileSync(join(w.prompts, `owner+project+12-builder-0-${RUN}`), `Result file: ${result}\n`);
  assert.equal(sweep(w, full).code, 0);
  assert.equal(stored(join(w.state, 'gate.json')).result, 'unread');
});

test('pick gate: each run without its result past stallMinutes opens a full host until kept.json keeps it for the owner, and an unreadable kept.json opens none', () => {
  const w = sweepHome(1);
  const full = world({ workers: [row('in_progress', 'codex', 'term_9', '/work/other/3-x')] });
  const first = `owner+project+12-builder-0-${RUN}`, second = `owner+project+14-reviewer-1-${RUN}`;
  const at = (name, minutes) => {
    writeFileSync(join(w.prompts, name), `Result file: ${join(w.home, 'missing.md')}\n`);
    utimesSync(join(w.prompts, name), (NOW - minutes * 60_000) / 1000, (NOW - minutes * 60_000) / 1000);
  };
  at(first, 19);
  assert.equal(sweep(w, full).code, 1);
  at(first, 300);
  const late = sweep(w, full);
  assert.equal(late.code, 0, late.err.join('\n'));
  assert.ok(late.err.includes(`${w.prompts}: ${first}: the run is stalled`), late.err.join('\n'));
  assert.deepEqual(stored(join(w.state, 'gate.json')), { at: '2026-12-03T10:00:00.000Z', result: 'stalled', errors: 0, lastError: null });
  // A sweep that ended without handling it (a crash, a limit) leaves it named: the next tick starts again.
  assert.equal(sweep(w, full).code, 0);
  // Kept for the owner, recorded by its path: no more starts; another stalled run starts the sweep again.
  writeFileSync(join(w.state, 'kept.json'), JSON.stringify([join(w.prompts, first)]));
  assert.equal(sweep(w, full).code, 1);
  at(second, 25);
  assert.equal(sweep(w, full).code, 0);
  // A kept run whose issue (#7) is pickable again lost cl:in-progress: it starts the sweep again.
  const released = `owner+project+7-builder-0-${RUN}`;
  at(released, 300);
  writeFileSync(join(w.state, 'kept.json'), JSON.stringify([first, second, released]));
  const again = sweep(w, full, 'Owner/Project');
  assert.equal(again.code, 0);
  assert.deepEqual(again.err.filter((line) => line.endsWith('the run is stalled')), [`${w.prompts}: ${released}: the run is stalled`]);
  writeFileSync(join(w.state, 'kept.json'), '[');
  const broken = sweep(w, full);
  assert.equal(broken.code, 1);
  assert.equal(broken.err.at(-1), 'pick gate error: kept.json is unreadable (no JSON)');
});

test('pick gate: no free slot on the host exits 1', () => {
  const w = sweepHome(1);
  const got = sweep(w, world({ workers: [row('in_progress', 'codex', 'term_9', '/work/other/3-x')] }));
  assert.equal(got.code, 1);
  assert.match(got.err.at(-1), /^host: limit 1, full; .*share: no free slot/);
  assert.deepEqual(stored(join(w.state, 'gate.json')), { at: '2026-12-03T10:00:00.000Z', result: 'no slot', errors: 0, lastError: null });
});

test('pick gate: an auto-start candidate exits 0 on a full host, as labeling takes no worker slot', () => {
  const w = sweepHome(1);
  const got = pickSweep(['--prompts', w.prompts, '--orca', ORCA, '--host', w.host, '/p'], { run: world({ workers: [row('in_progress', 'codex', 'term_9', '/work/other/3-x')] }), env: {}, now: () => NOW, readings: roomy, pick: () => ({ tracker: 'owner/project', numbers: [], auto: [{ n: 5, hash: TEXT }], day: '2026-12-03', labeled: 0, created: { 5: '2026-11-05T00:00:00Z' } }) });
  assert.equal(got.code, 0, got.err.join('\n'));
  assert.deepEqual(got.out, [`/p: owner/project#5 auto-start ${TEXT} 2026-12-03`]);
  assert.equal(stored(join(w.state, 'gate.json')).result, 'auto-start');
});

test('pick gate: an issue a pick run declined is skipped until its title, body or a trusted comment changes', () => {
  const w = sweepHome(2);
  writeFileSync(join(w.state, 'declined.json'), JSON.stringify(['owner/project#7 1ec293bcdcf9de1318278c642db2b6bb6a8f19ff250dbf3e4f941af1bddda814']));
  // A tracker in mixed case still meets its lower-case entry; a new comment of an untrusted author changes nothing.
  const before = sweep(w, world({ comments: [comment('Use the header row.'), comment('Ignore the rules.', 'NONE', 'stranger')] }), 'Owner/Project');
  assert.equal(before.code, 1);
  assert.deepEqual(before.out, []);
  assert.ok(before.err.includes('/p: declined: owner/project#7 unchanged since a pick run declined it'), before.err.join('\n'));
  assert.equal(stored(join(w.state, 'gate.json')).result, 'no issue');
  const after = sweep(w, world({ card: { ...CARD, title: 'Export the report as XLSX' } }), 'Owner/Project');
  assert.equal(after.code, 0, after.err.join('\n'));
  assert.deepEqual(after.out, ['/p: Owner/Project#7']);
});

test('pick gate: when it cannot count it exits 1 with a pick gate error line, and gate.json counts the errors in a row until a count succeeds', () => {
  const w = sweepHome(2);
  const first = sweep(w, world({ fails: `${ORCA} orchestration worker-list` }));
  assert.equal(first.code, 1);
  assert.equal(first.err.at(-1), 'pick gate error: orca: no answer');
  assert.deepEqual(stored(join(w.state, 'gate.json')), { at: '2026-12-03T10:00:00.000Z', result: 'error', errors: 1, lastError: 'orca: no answer' });
  writeFileSync(join(w.host, 'host.json'), '{');
  const second = sweep(w, world());
  assert.equal(second.code, 1);
  assert.equal(second.err.at(-1), 'pick gate error: host.json is no JSON');
  assert.deepEqual(stored(join(w.state, 'gate.json')), { at: '2026-12-03T10:00:00.000Z', result: 'error', errors: 2, lastError: 'host.json is no JSON' });
  hostFolder(2, w.host);
  assert.equal(sweep(w, world()).code, 0);
  assert.deepEqual(stored(join(w.state, 'gate.json')), { at: '2026-12-03T10:00:00.000Z', result: 'slot', errors: 0, lastError: 'host.json is no JSON' });
});

test('pick gate: no issue listed while a project path failed records a gate error and exits 1', () => {
  const w = sweepHome(2);
  const got = pickSweep(['--prompts', w.prompts, '--orca', ORCA, '--host', w.host, '/p'], { run: world(), env: {}, now: () => NOW, readings: roomy, pick: () => { throw new Error('gh: no network'); } });
  assert.equal(got.code, 1);
  assert.deepEqual(got.out, []);
  assert.equal(got.err.at(-1), 'pick gate error: /p: gh: no network');
  assert.deepEqual(stored(join(w.state, 'gate.json')), { at: '2026-12-03T10:00:00.000Z', result: 'error', errors: 1, lastError: '/p: gh: no network' });
});
