import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../report.mts', import.meta.url));
const FIXTURES = fileURLToPath(new URL('fixtures', import.meta.url));
// tasks.jsonl lines: a pull request of repo merged or closed at at, and a worker without one that ended at at.
const closed = (repo, pr, at, state = 'merged') => ({ event: 'closed', at, repo, issue: null, pr, state, pushed: at, opened: at, ci: [], reviews: [], questions: 0, owner: [] });
const failed = (repo, issue, at) => ({ event: 'ended', at, repo, issue, pr: null, job: `j${issue}`, kind: 'build', start: at, outcome: 'failed', runtime: 'plain', host: 'claude', tokens: 'unreadable' });
const lines = (events) => events.map((e) => `${JSON.stringify(e)}\n`).join('');

test('report: the page holds the scan and mishap data but none of the prompt text, paths or cause text in their sources', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const mishaps = join(root, 'state', 'cedarloom', 'mishaps');
  mkdirSync(mishaps, { recursive: true });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({}));
  writeFileSync(join(mishaps, 'flaky-test.md'), '# Flaky test\n\n- When: 2026-11-01\n- Who: SECRET-WHO in /home/dev/alpha\n- Kind: failure\n- Cost: SECRET-COST\n- Status: accepted 2026-11-01\n\nSECRET-TEXT\n\n## Seen\n- 2026-11-01 SECRET-WHO: SECRET-COST\n');
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const file = join(root, 'state', 'cedarloom', 'report.html');
  assert.equal(r.stdout, `${file}\n`);
  const page = readFileSync(file, 'utf8');
  assert.match(page, /"project":"-home-dev-alpha"/);
  assert.match(page, /"slug":"flaky-test"/);
  assert.doesNotMatch(page, /MARKER|SECRET|\/home\//);
});

test('report: the page holds each ended task of the watcher with its day, outcome, repository, score and splits', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const watcher = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({}));
  // A task still open (its worker ended done, its pull request open) has no end; one that ended after today, on a clock ahead, is left out.
  writeFileSync(join(watcher, 'tasks.jsonl'), lines([
    failed('acme/widget', 12, '2999-01-01T10:00:00.000Z'),
    closed('Acme/Widget', 7, '2026-11-02T10:00:00.000Z'),
    failed('acme/widget', 8, '2026-11-01T10:00:00.000Z'),
    closed('acme/tool', 9, '2026-11-02T11:00:00.000Z', 'closed'),
    // A red branch's fix worker carries its owner issue, and is a fix.
    { ...failed('acme/tool', 20, '2026-11-01T12:00:00.000Z'), kind: 'fix' },
    { ...failed('acme/tool', 10, '2026-11-02T12:00:00.000Z'), outcome: null, pr: 11 },
  ]));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const page = readFileSync(join(root, 'state', 'cedarloom', 'report.html'), 'utf8');
  const data = JSON.parse(/<script type="application\/json" id="data">(.*?)<\/script>/s.exec(page)[1]);
  // Merged with nothing against it: 70 of the 70 known points. Not merged and without CI, tokens or calls: rounds 10 and owner 10 of 70.
  const row = { before: false, hours: null, lead: null, rounds: 0, shares: { time: {}, tokens: null }, model: null, host: null, tokens: null, pr: null, issue: null };
  assert.deepEqual(data.tasks, [
    { ...row, day: '2026-11-01', outcome: 'failed', repo: 'acme/widget', score: 29, host: 'claude', work: 'issue', issue: 8 },
    { ...row, day: '2026-11-01', outcome: 'failed', repo: 'acme/tool', score: 29, host: 'claude', work: 'fix', issue: 20 },
    { ...row, day: '2026-11-02', outcome: 'merged', repo: 'acme/widget', score: 100, hours: 0, work: 'follow-up', pr: 7 },
    { ...row, day: '2026-11-02', outcome: 'closed', repo: 'acme/tool', score: 29, work: 'follow-up', pr: 9 },
  ]);
});

test('report: --hash-projects hashes the repository of each mishap Seen line as the scan hashes one', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const mishaps = join(root, 'state', 'cedarloom', 'mishaps');
  mkdirSync(mishaps, { recursive: true });
  writeFileSync(join(mishaps, 'flaky-test.md'), '# Flaky test\n\n- Kind: failure\n- Status: new\n\n## Seen\n- 2026-11-01 [Acme/Widget] w: c\n- 2026-11-02 w: c\n');
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all', '--hash-projects', '--json'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).mishaps.causes[0].places, [{ date: '2026-11-01', repo: 'b9d71e86eeaf' }, { date: '2026-11-02', repo: null }]);
});

test('report: --json prints the data of the page, the scan, mishaps, tasks and held starts, and writes no page', () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const watcher = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({}));
  writeFileSync(join(watcher, 'tasks.jsonl'), lines([failed('acme/widget', 8, '2026-11-01T10:00:00.000Z')]));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all', '--json'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(data), ['scan', 'mishaps', 'tasks', 'held']);
  assert.equal(data.scan.since, null);
  assert.ok(data.scan.usage.some((row) => row.project === '-home-dev-alpha'), r.stdout);
  assert.deepEqual(data.tasks.map(({ day, outcome, repo, issue }) => ({ day, outcome, repo, issue })), [{ day: '2026-11-01', outcome: 'failed', repo: 'acme/widget', issue: 8 }]);
  assert.deepEqual(data.held, []);
  assert.equal(existsSync(join(root, 'state', 'cedarloom', 'report.html')), false);
});

// The page of a period with two merged issues: acme/widget#5 with its tokens known and a ready label 12 hours before its merge, and
// acme/tool#6, whose label events gh cannot read and whose tokens are unknown; and a watcher log with held starts.
function throughput() {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  const watcher = join(root, 'state', 'cedarloom', 'watcher');
  const bin = join(root, 'bin');
  mkdirSync(watcher, { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ readyIssues: { label: 'cl:ready-for-agent' } }));
  // gh prints what its --jq keeps of the issue events: the label and time of each labelled event; issue 6 cannot be read.
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const path = process.argv[4];
if (path === 'repos/acme/widget/issues/5/events') process.stdout.write('bug\\t2026-11-01T20:00:00Z\\nCL:Ready-For-Agent\\t2026-11-01T21:00:00Z\\ncl:ready-for-agent\\t2026-11-01T22:00:00Z\\ncl:ready-for-agent\\t2026-11-03T08:00:00Z\\n');
else { process.stderr.write('HTTP 404: Not Found'); process.exit(1); }
`, { mode: 0o755 });
  const tokens = (host, model, account, input) => ({ host, model, account, input_tokens: input, output_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 1000 });
  const job = (repo, issue, pr, at, spent) => ({ event: 'ended', at, repo, issue, pr, job: `j${issue}`, kind: 'build', start: '2026-11-02T08:00:00.000Z', outcome: null, runtime: 'plain', host: 'claude', tokens: spent });
  writeFileSync(join(watcher, 'tasks.jsonl'), lines([
    job('acme/widget', 5, 7, '2026-11-02T09:00:00.000Z', [tokens('claude', 'opus', 'a1', 100), tokens('claude', 'opus', 'b2', 200), tokens('codex', 'gpt-5', null, 50)]),
    { ...closed('acme/widget', 7, '2026-11-02T10:00:00.000Z'), issue: 5 },
    job('acme/tool', 6, 8, '2026-11-02T09:00:00.000Z', null),
    { ...closed('acme/tool', 8, '2026-11-02T11:00:00.000Z'), issue: 6 },
  ]));
  // acme/widget#5 is held twice for a Starts after line with other texts (one start), then again after its worker's start; its repository's
  // ready issues held twice for usage around that start; a start waits behind a paused-looking key and the host is at its ceiling:
  // worker cap both; a follow-up waits for the load: machine.
  writeFileSync(join(watcher, 'watcher.log'), [
    '2026-11-02T09:00:00.000Z info acme/widget#5: not picked: blocked by #4, behind acme/widget#3',
    '2026-11-02T09:05:00.000Z info acme/widget ready issues: held: host: claude opus: limit 2, full; claude usage unknown (x); usage-5h: claude 5-hour room 40 points',
    '2026-11-02T09:10:00.000Z info acme/widget#5: not picked: starts after acme/widget#9 merges',
    '2026-11-02T09:12:00.000Z info acme/widget#5: not picked: starts after acme/widget#9 merges, behind acme/widget#4',
    '2026-11-02T09:20:00.000Z info acme/widget ready issues: picked #5',
    '2026-11-02T09:20:00.000Z info acme/widget#5: build worker 1234 started on feat/5-x',
    '2026-11-02T09:30:00.000Z info acme/widget ready issues: held: host: claude opus: limit 2; usage-7d: claude 7-day room 1 points',
    '2026-11-02T09:40:00.000Z info acme/widget#5: not picked: starts after acme/widget#9 merges',
    '2026-11-02T09:50:00.000Z info acme/paused-tools#2: not picked: it waits for room under the worker cap, behind acme/paused-tools#1',
    '2026-11-02T09:55:00.000Z info acme/tool ready issues: held: ceiling: ceiling 2; 2 worker jobs running',
    '2026-11-02T09:56:00.000Z info acme/tool#8: follow-up held: load: load 27.0 at or above 18 cores; 1 worker jobs running',
    '2026-11-03T09:10:00.000Z info acme/tool#6: not picked: blocked by #4',
    'not a log line',
  ].join('\n'));
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { root, bin, env, file: join(root, 'state', 'cedarloom', 'report.html') };
}

test('report: a merged issue gets its hours from the ready label, its tokens per host and model, and the log its held starts per reason', () => {
  const { file } = throughput();
  const data = JSON.parse(/<script type="application\/json" id="data">(.*?)<\/script>/s.exec(readFileSync(file, 'utf8'))[1]);
  // The last ready label before the merge at 10:00, in any case: 12 hours; cache reads and accounts left out of the tokens.
  assert.deepEqual(data.tasks.map(({ repo, lead, tokens }) => ({ repo, lead, tokens })), [
    { repo: 'acme/widget', lead: 12, tokens: [{ host: 'claude', model: 'opus', tokens: 330 }, { host: 'codex', model: 'gpt-5', tokens: 65 }] },
    { repo: 'acme/tool', lead: null, tokens: null },
  ]);
  assert.deepEqual(data.held, [{ reason: 'blocked', count: 2 }, { reason: 'machine', count: 1 }, { reason: 'starts after', count: 2 }, { reason: 'usage', count: 2 }, { reason: 'worker cap', count: 2 }]);
});

test('report: a ready label time read once is not read from GitHub again, and an unread one is', () => {
  const { bin, env } = throughput();
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}\nprocess.stderr.write('HTTP 503: Service Unavailable'); process.exit(1);\n`, { mode: 0o755 });
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all', '--json'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).tasks.map(({ repo, lead }) => ({ repo, lead })), [{ repo: 'acme/widget', lead: 12 }, { repo: 'acme/tool', lead: null }]);
  assert.match(r.stderr, /the ready label of 1 merged issues not read, .*acme\/tool#6: HTTP 503/);
});

// CHROME_PATH, else the Chrome of GitHub's runners at its default path; a local run without either skips, CI fails.
const CHROME = process.env.CHROME_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
test('report: 838 long project names widen no page past its viewport', { skip: !process.env.CHROME_PATH && !existsSync(CHROME) && !process.env.CI && 'no Chrome: set CHROME_PATH' }, () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({}));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const page = readFileSync(r.stdout.trim(), 'utf8');
  const data = /<script type="application\/json" id="data">(.*?)<\/script>/s.exec(page);
  const parsed = JSON.parse(data[1]);
  parsed.scan.usage.push(...Array.from({ length: 838 }, (_, i) => ({ ...parsed.scan.usage[0], project: `-home-dev-${String(i).padStart(3, '0')}-${'x'.repeat(240)}` })));
  // Each frame notes its viewport width, the page's and main's overflow, and the option count (the long names, the fixture's two and All projects). Frames, as Chrome clamps a narrow window.
  writeFileSync(join(root, 'wide.html'), page.replace(data[1], () => JSON.stringify(parsed)).replace('</body>', '<script>{ const d = document.documentElement, m = document.querySelector("main"); frameElement.dataset.m = `${innerWidth} ${d.scrollWidth - d.clientWidth} ${m.scrollWidth - m.clientWidth} ${document.getElementById("project").length}`; }</script></body>'));
  const one = `#${new URLSearchParams({ project: parsed.scan.usage.at(-1).project })}`;
  const frames = [[1440, ''], [390, ''], [1440, one], [390, one]];
  const file = join(root, 'frames.html');
  writeFileSync(file, frames.map(([width, hash]) => `<iframe src="wide.html${hash}" width="${width}" height="900"></iframe>`).join(''));
  const chrome = spawnSync(CHROME, ['--headless', '--no-sandbox', '--disable-gpu', '--allow-file-access-from-files', `--user-data-dir=${join(root, 'chrome')}`, '--window-size=1600,1000', '--dump-dom', pathToFileURL(file).href], { encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
  // The dump, not the exit code: Chrome can exit non-zero at teardown after a complete dump.
  assert.deepEqual([...chrome.stdout.matchAll(/data-m="([^"]*)"/g)].map((m) => m[1]), ['1440 0 0 841', '390 0 0 841', '1440 0 0 841', '390 0 0 841'], chrome.error?.message ?? chrome.stderr);
});

test('report: the picker lists each repository once and only the folders without a repository', { skip: !process.env.CHROME_PATH && !existsSync(CHROME) && !process.env.CI && 'no Chrome: set CHROME_PATH' }, () => {
  const root = mkdtempSync(join(tmpdir(), 'report-'));
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({}));
  const r = spawnSync(process.execPath, [SCRIPT, '--since', 'all'], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const page = readFileSync(r.stdout.trim(), 'utf8');
  const data = /<script type="application\/json" id="data">(.*?)<\/script>/s.exec(page);
  const parsed = JSON.parse(data[1]);
  const row = { host: 'claude', session: 's', day: '2026-11-01', kind: 'tool', name: 'Read', count: 1, errors: 0 };
  parsed.scan.usage = [
    { ...row, project: '-home-dev-widget', repo: 'acme/widget' },
    { ...row, project: '-home-dev-widget--claude-worktrees-fix-1', repo: 'acme/widget' },
    { ...row, project: '-home-dev-tool', repo: 'local/tool' },
    { ...row, project: '-home-dev-tool', repo: null, session: 'before-the-hook' },
    { ...row, project: '-home-dev--local-state-cedarloom-plain-adapter-1-worktree', repo: 'local/tool' },
    { ...row, project: '-tmp-scratch', repo: null },
  ];
  parsed.scan.tokens = [];
  const file = join(root, 'picker.html');
  writeFileSync(file, page.replace(data[1], () => JSON.stringify(parsed)));
  const chrome = spawnSync(CHROME, ['--headless', '--no-sandbox', '--disable-gpu', `--user-data-dir=${join(root, 'chrome')}`, '--dump-dom', pathToFileURL(file).href], { encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
  // The option values in order, a value inside a group prefixed with group:. The labels are copy and stay unchecked.
  const select = /<select id="project"[^>]*>(.*?)<\/select>/s.exec(chrome.stdout)?.[1] ?? '';
  const options = [...select.replace(/<optgroup[^>]*>(.*?)<\/optgroup>/gs, (_, inner) => inner.replace(/value="/g, 'value="group:')).matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(options, ['', 'acme/widget', 'local/tool', 'group:-tmp-scratch'], chrome.error?.message ?? chrome.stderr);
});

test('report: the page shows the throughput numbers of its tasks and held starts', { skip: !process.env.CHROME_PATH && !existsSync(CHROME) && !process.env.CI && 'no Chrome: set CHROME_PATH' }, () => {
  const { root, file } = throughput();
  const chrome = spawnSync(CHROME, ['--headless', '--no-sandbox', '--disable-gpu', `--user-data-dir=${join(root, 'chrome')}`, '--dump-dom', pathToFileURL(file).href], { encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
  const dom = chrome.stdout;
  const tile = (label) => new RegExp(`<div class="label">${label}</div><div class="value">([^<]*)<`).exec(dom)?.[1];
  // Each table as rows of cell texts, found by its head row.
  const tables = [...dom.matchAll(/<table>(.*?)<\/table>/gs)].map(([, t]) => [...t.matchAll(/<tr>(.*?)<\/tr>/gs)].map(([, tr]) => [...tr.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/gs)].map(([, c]) => c)));
  const table = (head) => tables.find((t) => t[0].join('|') === head);
  // One of the two merges has a ready label read, one has its tokens known: 330 + 65.
  assert.deepEqual([tile('Hours from ready to merge'), tile('Tokens per merge')], ['12', '395'], chrome.error?.message ?? chrome.stderr);
  assert.deepEqual(table('Day|acme/tool|acme/widget')?.find(([day]) => day === '2026-11-02'), ['2026-11-02', '1', '1']);
  assert.deepEqual(table('Name|Holds')?.slice(1), [['blocked', '2'], ['machine', '1'], ['starts after', '2'], ['usage', '2'], ['worker cap', '2']]);
  assert.deepEqual(table('Name|Tokens per merge')?.slice(1), [['opus (Claude Code)', '330'], ['gpt-5 (Codex)', '65']]);
});
