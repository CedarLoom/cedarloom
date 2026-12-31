// The CLI's JSON contract (cli/README.md#json-contract): each --json document the CLI prints on a test state fits the app's readers of
// it and, where it is promised, its schema in cli/contract/; every reader and every schema there is checked here. The state holds a merged, a failed and an open task, a running job with its run journal, a recorded artifact and its pull request's owner gate, a choice,
// two proposals and log lines, written in the watcher's formats, and a broken user flow template; GitHub answers through a faked provider, a fake gh and a git that fetches nothing into the watcher's clone. Each command runs in a clone of
// acme/widget.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { contractReaders, inputSchema } from '../../app/packages/use-cases/scripts/contract-readers.ts';
import { fakeHost, fakeHostRules, released, setup } from '../../cli/test/fixtures.mts';
import { noRules } from '../../packages/contracts/src/tracker.mts';
import { installSessionProvider } from '../../packages/shared/test/ext-provider.mts';

const CONTRACT = new URL('../../cli/contract/', import.meta.url);
const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
const promised = readdirSync(CONTRACT).filter((f) => f.endsWith('.schema.json')).map((f) => f.slice(0, -'.schema.json'.length));
// The schemas of each document: the published one, and the input of each reader, which refuses a value the reader itself replaces with
// its fallback (zod's catch). Compiled once: two rows may share a document.
const compiled = new Map([...new Set([...promised, ...contractReaders.keys()])].map((name) => [name, [
  ...(promised.includes(name) ? [JSON.parse(readFileSync(new URL(`${name}.schema.json`, CONTRACT), 'utf8'))] : []),
  ...(contractReaders.get(name) ?? []).map(inputSchema),
].map((schema) => ajv.compile(schema))]));
// What keeps a document from its schemas and its readers; empty where it fits them all.
const misfits = (name, document) => [
  ...compiled.get(name).filter((fits) => !fits(document)).map((fits) => ajv.errorsText(fits.errors)),
  ...(contractReaders.get(name) ?? []).flatMap((reader) => reader.safeParse(document).error?.message ?? []),
];

// Times within the last day, so every window of a day or more holds them.
const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
const REPO = 'acme/widget';
const tokens = [{ agent: 'claude', model: 'm', account: null, subagent: false, reviewer: false, input_tokens: 700, output_tokens: 200, cache_creation_input_tokens: 100, cache_read_input_tokens: 5000 }];
const claimed = (issue, at) => ({ event: 'claimed', at, repo: REPO, issue, pr: null });
const ended = (issue, job, start, exitAt, outcome) => ({ event: 'ended', at: exitAt, repo: REPO, issue, pr: null, job, kind: 'build', start, exitAt, active: 30, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome, sessionProvider: 'plain', agent: 'claude', model: 'm', effort: 'high', tokens, sessions: ['s1'], calls: { failed: 0, repeated: 0 }, version: '0.0.0' });
const merged = (issue, pr, opened, at) => ({ event: 'closed', at, repo: REPO, issue, pr, state: 'merged', pushed: opened, opened, ci: [{ start: opened, end: at, result: 'green' }], reviews: [{ start: opened, end: at, findings: { blocking: 0, important: 1, minor: 0 } }], questions: 0, owner: [], mergeCommit: 'a'.repeat(40) });

const { home, cli: inHome } = setup(JSON.stringify({
  features: { bench: true, judge: true, kaizen: true },
  accounts: { claude: 'pool/acc' },
  repos: { [REPO]: { workMode: 'active' } },
  hooks: { sources: { ci: { repo: REPO, standard: true, secret: { command: [process.execPath, '-e', '0'] }, title: 'title' } } },
  flow: { triggers: { nightly: { enabled: true, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/implement-review' } } },
}));
const clone = join(home, 'widget');
execFileSync('git', ['init', '-q', clone]);
execFileSync('git', ['-C', clone, 'remote', 'add', 'origin', `https://github.com/${REPO}.git`]);
process.chdir(clone);
// The repository of an extension ext add installs.
const extensionFolder = join(home, 'extension'), extension = pathToFileURL(extensionFolder).href;
mkdirSync(extensionFolder);
writeFileSync(join(extensionFolder, 'cedarloom-extension.json'), JSON.stringify({ schemaVersion: 1, id: 'sample-ext', version: '1.0.0', description: 'Sample.' }));
execFileSync('git', ['init', '-q', extensionFolder]);
execFileSync('git', ['-C', extensionFolder, 'add', '.']);
execFileSync('git', ['-C', extensionFolder, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init']);
// The watcher's clone of acme/widget, its main fetched as a fetch would leave it: the fake git below fetches nothing into it offline, so the
// flow run triggers run starts finds origin/main there.
const watched = join(home, 'data', 'cedarloom', 'clones', 'acme', 'widget');
execFileSync('git', ['init', '-q', watched]);
execFileSync('git', ['-C', watched, 'remote', 'add', 'origin', `https://github.com/${REPO}.git`]);
execFileSync('git', ['-C', watched, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init']);
execFileSync('git', ['-C', watched, 'update-ref', 'refs/remotes/origin/main', 'HEAD']);
// gh answers the issue query of bench add (issue 1, closed by its merged pull request) and the watcher's issue read, files a proposal
// as issue 90 and names main as acme/widget's default branch.
const bin = join(home, 'bin');
mkdirSync(bin);
const issue = { title: 'feat: a widget', body: '**Done when:**\n- It works. Check: `test -f done`\n\n**Size:** S\n\n**Risk:** medium (local)', labels: { nodes: [{ name: 'cl:risk:medium' }] }, closedByPullRequestsReferences: { nodes: [{ title: 'feat: a widget', merged: true, mergedAt: ago(18), baseRefOid: 'a'.repeat(40), mergeCommit: { oid: 'b'.repeat(40) }, baseRepository: { nameWithOwner: REPO }, changedFiles: 1, files: { nodes: [{ path: 'src/widget.mjs', changeType: 'ADDED' }] } }] } };
writeFileSync(join(bin, 'gh'), `#!${process.execPath}
if (process.argv[2] === 'issue' && process.argv[3] === 'create') { console.log('https://github.com/${REPO}/issues/90'); process.exit(0); }
if (process.argv[2] === 'api' && process.argv[3] === 'repos/${REPO}') { console.log('{"admin":false,"defaultBranch":"main"}'); process.exit(0); }
// One issue and its comments, as issue view reads it.
if (process.argv[2] === 'issue' && process.argv[3] === 'view') { console.log(JSON.stringify({ number: 1, title: 'feat: a widget', state: 'OPEN', stateReason: null, body: 'Risk: high', url: 'https://github.com/${REPO}/issues/1', labels: [], assignees: [], milestone: null, createdAt: '', updatedAt: '', closedAt: null, comments: [] })); process.exit(0); }
if (process.argv.some((a) => a.includes('/dependencies/blocked_by'))) { console.log(JSON.stringify({ repo: '${REPO}', number: 2, state: 'OPEN' })); process.exit(0); }
// The open issues and pull requests of tickets.
if (process.argv[3] === 'list') { console.log(JSON.stringify(process.argv[2] === 'issue' ? [{ number: 1, title: 'feat: a widget', state: 'OPEN', body: 'Risk: high', url: 'https://github.com/${REPO}/issues/1', labels: [{ name: 'cl:p1' }], assignees: [], createdAt: ${JSON.stringify(ago(20))}, updatedAt: ${JSON.stringify(ago(20))}, closedAt: null }] : [])); process.exit(0); }
const query = process.argv.find((a) => a.startsWith('query='))?.slice(6) ?? '';
const repository = { nameWithOwner: ${JSON.stringify(REPO)} };
for (const [, n] of query.matchAll(/i(\\d+): issue/g)) repository['i' + n] = n === '1' ? ${JSON.stringify(issue)} : null;
// The watcher's read of one issue, which model choices and model set take: issue 1, high.
if (query.includes('issue(number: $n)')) repository.issue = { state: 'OPEN', title: 'feat: a widget', body: 'Risk: high', createdAt: ${JSON.stringify(ago(20))}, updatedAt: ${JSON.stringify(ago(20))}, labels: { nodes: [] }, assignees: { nodes: [] }, closedByPullRequestsReferences: { nodes: [] } };
// Its default branch, which holds no cedarloom.json, for the repository's config.
if (query.includes('defaultBranchRef { name')) Object.assign(repository, { defaultBranchRef: { name: 'main', target: null } }, Object.fromEntries([...query.matchAll(/(f\\d+): object/g)].map(([, f]) => [f, null])));
console.log(JSON.stringify({ data: { repository } }));
`, { mode: 0o755 });
// git: a fetch in the watcher's clone does nothing, any other git command runs git.
const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" ${watched} "*" fetch "*) exit 0 ;; esac\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
// The accounts provider pool/acc of an approved extension reads one Claude account with both windows and a model window, so accounts prints
// an account to check.
const accountWindow = { pct: 10, resetsAt: Date.parse(ago(-2)) };
const reading = { agent: 'claude', state: 'read', accounts: [{ agent: 'claude', id: '1', active: true, disabled: false, status: 'ok', age: 30, five: accountWindow, seven: accountWindow, models: { fable: { five: null, seven: accountWindow } }, lines: { fiveHour: 95, weekly: 95 } }] };
// No desktop notice of the contract run reaches this machine.
for (const name of ['osascript', 'notify-send']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
installSessionProvider(`console.log(${JSON.stringify(JSON.stringify(reading))});\n`, { id: 'pool', provider: 'acc', capability: 'accounts', env: { ...process.env, XDG_STATE_HOME: join(home, 'state') } });
// Offline: a fetch of CedarLoom's latest release answers v0.0.0, any other fetch fails.
const cli = inHome.env({ PATH: `${bin}${delimiter}${process.env.PATH}`, ...released(home, 'v0.0.0', true) });
const watcher = join(home, 'state', 'cedarloom', 'watcher');
mkdirSync(watcher, { recursive: true });
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
// A config file the watcher could not read: its line quotes an example that is no page.
writeFileSync(join(watcher, 'notes.json'), JSON.stringify([{ at: ago(1), key: '/etc/cedarloom.json', text: 'some.key: must be a URL, as https://api.example.com/<path>', hold: 'owner' }]));
writeFileSync(join(watcher, 'tasks.jsonl'), jsonl([
  // Closed in the queue: no worker built it, so it has no score.
  { event: 'queued', at: ago(9), repo: REPO, issue: 5, pr: null },
  { event: 'dequeued', at: ago(8), repo: REPO, issue: 5, pr: null, state: 'closed', closedBy: null },
  claimed(1, ago(20)), { ...ended(1, 'b1', ago(20), ago(19), null), inventory: 'a'.repeat(12), flow: 'builtin/implement-review', step: 'build', risk: 'medium', causes: [{ kind: 'checks', names: ['test'] }], reviews: [{ reviewer: 'codex', raised: 2, taken: 1 }] }, merged(1, 10, ago(19), ago(18)),
  claimed(2, ago(12)), ended(2, 'b2', ago(12), ago(11), 'failed'),
  claimed(3, ago(2)),
  // An ended event of the first task records, without the fields added since.
  { event: 'ended', at: ago(22), repo: REPO, issue: 4, pr: null, job: 'b4', kind: 'build', start: ago(23), outcome: 'failed', tokens: null },
]));
// Two inventories, the second with a newer plugin, no skill and another count of hooks.
const setups = join(home, 'state', 'cedarloom', 'inventories');
mkdirSync(setups);
const active = (version, skills, count) => JSON.stringify({ schema_version: 1, host: { agent: 'claude', version: '2.1.345', model: 'opus', effort: null }, plugins: [{ name: 'tools', version, marketplace: 'market', scope: 'user', enabled: true }], skills, agents: [{ name: 'checker', source: 'project', plugin: null }], hooks: [{ event: 'Stop', source: 'user', plugin: null, count }], mcp_servers: [{ name: 'docs', scope: 'project', transport: 'http', plugin: null }], unread: ['user settings'] });
writeFileSync(join(setups, `${'a'.repeat(12)}.json`), active('1.2.0', [{ name: 'lint', source: 'plugin', plugin: 'tools', version: null }], 1));
writeFileSync(join(setups, `${'b'.repeat(12)}.json`), active('1.3.0', [], 2));
writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([{ job: 'b3', sessionProvider: 'plain', flow: { run: 'b3', step: 'build', occurrence: 1 }, repo: REPO, issue: 3, branch: 'feat/3-widget', started: ago(2), agent: 'claude', model: 'm', effort: 'high', worktree: join(home, 'widget-3') }]));
// The user's default bench suite, one task of the clone's repository, which bench run --dry-run plans.
mkdirSync(join(home, 'config', 'cedarloom', 'bench'), { recursive: true });
writeFileSync(join(home, 'config', 'cedarloom', 'bench', 'default.json'), JSON.stringify({ schemaVersion: 1, name: 'default', configurations: [{ agent: 'claude', model: 'opus', effort: 'high', variant: 'full' }], tasks: [{ title: `${REPO}#2`, repo: REPO, prompt: 'Add a widget.', successCriteria: ['test -f done'], startingRepoRefs: ['main'], tags: ['split:dev'] }] }));
// Two tries of a bench run of it: one solved with every measure and its files kept, one its usage limit ended.
const benchRun = '20261201080000000', trial = '20261201081000000-0a1b2c3d';
const tried = { repo: REPO, suite: 'default', started: '2026-12-01T08:00:00.000Z', planned: 2, k: 2, cells: [], task: `${REPO}#2`, configuration: { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' }, plugin: { version: '1.0.0' }, agentVersion: '2.1.345', capped: false, timedOut: false, account: null, wallMs: 60_000, tokens: { input_tokens: 700, output_tokens: 200, cache_creation_input_tokens: 100, cache_read_input_tokens: 5000 } };
writeFileSync(join(home, 'state', 'cedarloom', 'bench.jsonl'), jsonl([
  { ...tried, at: '2026-12-01T08:10:00.000Z', run: 1, solved: true, error: null, checks: [0], before: [false], trial, risk: 'medium', size: 'S', language: 'typescript', models: ['m'], findings: 1, defects: [{ severity: 'minor', text: 'a.ts:1: a slip' }], judge: { score: 0.8, reason: 'It fits.', by: 'codex/m' }, spend: [{ agent: 'claude', model: 'm', tokens: tried.tokens, usd: 0.25 }], waitMs: 20_000, questions: 0, repeats: 1, refused: 0, rounds: 1, scope: { files: 1, added: 3, removed: 1 }, settings: { 'features.rules': false } },
  { ...tried, at: '2026-12-01T08:20:00.000Z', run: 2, solved: false, error: 'usage limit', failure: 'halt', checks: [], findings: null },
]));
mkdirSync(join(home, 'state', 'cedarloom', 'bench-trials', 'default', trial), { recursive: true });
for (const name of ['diff.patch', 'checks.txt', 'transcript.txt']) writeFileSync(join(home, 'state', 'cedarloom', 'bench-trials', 'default', trial, name), `${name}\n`);
// Run b3's build worker's output, with a token in its second line.
mkdirSync(join(home, 'state', 'cedarloom', 'session', 'plain', 'b3'), { recursive: true });
writeFileSync(join(home, 'state', 'cedarloom', 'session', 'plain', 'b3', 'output.jsonl'), '{"type":"system"}\n{"type":"assistant","message":{"content":[{"type":"text","text":"token ghp_0123456789abcdefghijkl"}]}}\n');
writeFileSync(join(watcher, 'actions.jsonl'), jsonl([{ at: ago(4), actor: 'app', command: 'config set', target: 'user daysKept', repo: null, outcome: 'ok', reason: null, config: { scope: 'user', key: 'daysKept', before: 5, after: 7, redacted: false } }]));
writeFileSync(join(watcher, 'choices.jsonl'), jsonl([{ at: ago(5), task: `${REPO}#1`, reason: 'which test runner', ask: 'balanced', asks: 'strict', choice: 'the existing one', url: null, risk: 'medium' }, { at: ago(4), task: `${REPO}#10`, reason: 'a merge at medium risk', pull: 10, row: { action: 'merge', risk: 'medium', answer: 'notify' } }]));
// The last triage of the clone's repository (packages/watcher/src/triage-open.mts): one ticket labelled.
writeFileSync(join(watcher, 'triage.json'), JSON.stringify({ [REPO.toLowerCase()]: { repo: REPO, at: ago(1), run: null, tickets: [{ repo: REPO, number: 1, title: 'Add a widget', url: `https://github.com/${REPO}/issues/1`, updatedAt: ago(2), labels: ['cl:risk:medium'], reason: 'One new file.', value: null, missing: [], problem: null }] } }));
// Run b3's journal, as the watcher writes it (packages/flow/src/journal.mts): started, with its build step running, a review verdict and the build's recorded result.
mkdirSync(join(watcher, 'runs', 'b3'), { recursive: true, mode: 0o700 });
writeFileSync(join(watcher, 'runs', 'b3', 'journal.jsonl'), jsonl([
  { seq: 1, at: ago(2), event: 'run.started', repo: REPO, template: 'builtin/implement-review', risk: 'medium', issue: 3, pr: null, branch: 'feat/3-widget', taskKeys: [`${REPO}#3`], jobId: 'b3', sessionProvider: 'plain' },
  { seq: 2, at: ago(2), event: 'step.started', step: 'build', kind: 'skill' },
  { seq: 3, at: ago(1), event: 'verdict.recorded', step: 'review', reviewer: 'claude', verdict: 'pass', treeSha: 'c'.repeat(40), baseSha: 'a'.repeat(40), ruleHash: 'r1' },
  { seq: 4, at: ago(1), event: 'artifact.recorded', id: 'art-b3-result', name: 'result.json', kind: 'result', sha256: 'e'.repeat(64), bytes: 18, path: `artifacts/${'e'.repeat(64)}-result.json`, step: 'build' },
]), { mode: 0o600 });
// The flow run that holds pull request #30, with an open owner gate at its head (packages/watcher/src/run-journal.mts ownerGate).
const head = 'd'.repeat(40);
mkdirSync(join(watcher, 'runs', 'flow-30'), { recursive: true, mode: 0o700 });
writeFileSync(join(watcher, 'runs', 'flow-30', 'journal.jsonl'), jsonl([
  { seq: 1, at: ago(1), event: 'run.started', repo: REPO, template: 'builtin/implement-review', risk: 'medium', issue: 3, pr: 30, branch: 'feat/3-widget', taskKeys: [`${REPO}#3`] },
  { seq: 2, at: ago(1), event: 'gate.opened', gateId: `owner-${head}`, kind: 'owner', headSha: head, summary: 'Waits for the owner.' },
]), { mode: 0o600 });
writeFileSync(join(watcher, 'watcher.log'), [`${ago(3)} info ${REPO}#3: claimed`, `${ago(1)} warn ${REPO}#2: checks red`].join('\n') + '\n');
const input = join(home, 'proposals.json');
writeFileSync(input, JSON.stringify({ repo: REPO, proposals: [4, 6].map((n) => ({ title: `Merge #${n} and #${n + 1}`, issues: [n, n + 1], why: 'One change.', impact: 'Less triage.', evidence: 'src/a.ts:1', removal: false, body: 'Merge them.' })) }));
const proposed = cli('backlog', 'propose', input);
assert.equal(proposed.status, 0, proposed.stderr);
// The id of an open proposal: proposals file and dismiss each take one.
const proposal = () => JSON.parse(cli('proposals', 'list', '--json').stdout).proposals.find((p) => p.status === 'open').id;
// The id of a dismissed proposal, which proposals restore takes.
const dismissed = () => JSON.parse(cli('proposals', 'list', '--status', 'dismissed', '--json').stdout).proposals[0].id;

// Flow templates: beside the builtin ones a broken user template and a user template triage, whose one skill step runs the core workflow
// skill, so flow resolve finds it offline; and a template file of another id, which flow validate, preview and save take.
const flows = join(home, 'config', 'cedarloom', 'flows');
mkdirSync(flows, { recursive: true });
writeFileSync(join(flows, 'broken.flow.json'), '{}');
const triage = (id) => JSON.stringify({ schemaVersion: 1, id, name: 'Triage', description: 'Triage the backlog.', entry: 'triage', steps: [
  { id: 'triage', kind: 'skill', writeAccess: 'read-only', role: 'triage', skill: 'workflow', transitions: { ok: 'done', fail: 'done' } },
  { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'proposals-only' },
] });
writeFileSync(join(flows, 'triage.flow.json'), triage('triage'));
const flowFile = join(home, 'fresh.flow.json');
writeFileSync(flowFile, triage('fresh'));
const triggerFile = join(home, 'draft.trigger.json');
writeFileSync(triggerFile, JSON.stringify({ enabled: true, trigger: 'schedule', at: 'daily 04:00', flow: 'builtin/implement-review' }));

// GitHub through the provider: a default branch without cedarloom.json; any other call fails, as offline.
// Once online (the pr rows), it also answers for pull request #10.
const { host } = fakeHost(home, (capability, operation, repo, args, data) => {
  if (operation === 'defaultBranch') return { name: 'main', head: null, files: args[1].map(() => null) };
  if (operation === 'projectFacts') return args[0].map((name) => ({ release: { tag: 'v1.0.0', published: '2026-12-01T10:00:00Z', url: `https://github.com/${name}/releases/tag/v1.0.0` }, unreleased: 3, defaultBranch: 'main', checks: 'SUCCESS' }));
  if (!data.online) return undefined;
  const pr = { number: 10, url: `https://github.com/${repo}/pull/10`, state: 'OPEN', title: 'feat: a widget', author: { login: 'me' }, headRefName: 'feat/1-widget', headRefOid: 'abc', baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeStateStatus: 'CLEAN', reviewDecision: '', createdAt: '2026-01-01T00:00:00Z', closedAt: null, mergedAt: null };
  if (operation === 'openPullRequests') return args[0].map(() => ({ count: 1, prs: [{ ...pr, checks: [] }], head: null }));
  return { login: 'me', pullRequest: pr, commitChecks: [{ name: 'ci', workflow: null, state: 'completed', conclusion: 'SUCCESS', runId: null, startedAt: '', completedAt: '', url: '' }], pullRequestFiles: [], comments: [] }[operation];
});

// Each document with the command line that prints it, and its exit status: 1 where a GitHub read fails offline and the
// command prints the rest (todo, overview, status), or a check fails (doctor, and flow list with an invalid template), or the command
// itself fails (error).
/** @type {[string, () => string[], number?][]} */
const DOCUMENTS = [
  ['capabilities', () => ['capabilities', '--json']],
  ['error', () => ['run', 'show', 'missing', '--json'], 1],
  ['config-show', () => ['config', 'show', '--json']],
  ['config-schema', () => ['config', 'schema', '--json']],
  ['config-compare', () => ['config', 'compare']],
  ['todo', () => ['todo', '--json'], 1],
  ['overview', () => ['overview', '--json', '--since', '7d'], 1],
  ['list', () => ['list', '--json']],
  ['queue', () => ['queue', '--json']],
  ['attention', () => ['attention', 'seen', 'mishap:slow-ci', '--json']],
  ['model-choices', () => ['model', 'choices', `${REPO}#1`, '--json']],
  ['model', () => ['model', 'set', `${REPO}#1`, 'model:build:frontier', '--json']],
  ['tasks', () => ['tasks', '--json', '--since', '7d']],
  ['tasks-breakdown', () => ['tasks', '--breakdown', '--json', '--since', '7d']],
  ['inventory', () => ['inventory', 'a'.repeat(12), '--json']],
  ['inventory-diff', () => ['inventory', 'diff', 'a'.repeat(12), 'b'.repeat(12), '--json']],
  ['guard-list', () => ['guard', 'list', '--json']],
  ['guard-test', () => ['guard', 'test', 'gh pr merge 5', '--json']],
  ['scores', () => ['scores', '--json', '--since', '7d']],
  ['score-dry-run', () => ['score', `${REPO}#1`, '--dry-run', '--json']],
  ['score-unscored-dry-run', () => ['score', '--unscored', '--dry-run', '--json']],
  ['scorer-list', () => ['scorer', 'list', '--json']],
  ['scorer-try-dry-run', () => ['scorer', 'try', 'tests-run', '--count', '10', '--json', '--dry-run']],
  ['scorer-try', () => ['scorer', 'try', 'tests-run', '--count', '10', '--json']],
  ['kaizen-auto', () => ['kaizen', 'auto']],
  ['improvements', () => ['improvements', '--json', '--since', '7d']],
  ['proposals-list', () => ['proposals', 'list', '--json']],
  ['proposals-file', () => ['proposals', 'file', proposal(), '--json']],
  ['proposals-dismiss', () => ['proposals', 'dismiss', proposal(), '--json']],
  // After proposals dismiss, which leaves a dismissed proposal to restore.
  ['proposals-restore', () => ['proposals', 'restore', dismissed(), '--json']],
  ['mishaps', () => ['mishaps', '--json']],
  ['health', () => ['health', '--json']],
  ['clean', () => ['clean', '--dry-run', '--json']],
  ['export', () => ['export', '--json']],
  ['measures', () => ['measures', '--json', '--since', '7d']],
  ['measures-by', () => ['measures', '--json', '--since', '7d', '--by', 'day']],
  ['measures-cost', () => ['measures', '--cost', '--json']],
  ['measures-rows', () => ['measures', '--json', '--since', '7d', '--rows']],
  ['report', () => ['report', '--json', '--since', '7d']],
  ['doctor', () => ['doctor', '--json'], 1],
  ['usage', () => ['usage', '--json']],
  ['accounts-since', () => ['accounts', '--json', '--since', '24h']],
  ['status', () => ['status', '--json'], 1],
  ['resources', () => ['resources', '--json']],
  ['resources-since', () => ['resources', '--json', '--since', '24h']],
  ['watch-list', () => ['watch', 'list', '--json']],
  ['setup-machine', () => ['setup', '--machine', '--json']],
  ['project', () => ['project', REPO, '--json']],
  // After doctor, which reads the host's rules itself.
  ['project-branch-rules', () => { fakeHostRules(home, { [REPO]: { branch: 'main', pages: { rules: 'https://github.com/acme/widget/settings/rules' }, changed: null, rules: noRules(), learned: { approvals: 1 } } }); return ['project', REPO, '--branch-rules', '--json']; }],
  ['project-list', () => ['project', '--json']],
  ['logs', () => ['logs', '--json', '--since', '7d', '--level', 'info', '-n', '50']],
  ['choices', () => ['choices', '--json', '--since', '7d']],
  ['choices-as', () => ['choices', '--as', 'none', '--json']],
  ['history', () => ['history', '--json', '--since', '7d']],
  ['triage-last', () => ['triage', REPO, '--last', '--json']],
  ['tickets', () => ['tickets', REPO, '--json']],
  ['issue-view', () => ['issue', 'view', `${REPO}#1`, '--json']],
  ['bench-list', () => ['bench', 'list', '--json']],
  ['bench-add-dry-run', () => ['bench', 'add', `${REPO}#1`, '--dry-run', '--json']],
  ['bench-run-dry-run', () => ['bench', 'run', '--dry-run', '--json']],
  ['bench-today', () => ['bench', 'today', '--json']],
  ['bench-suggest', () => ['bench', 'suggest', '--json']],
  ['bench-use', () => ['bench', 'use', benchRun, '--json']],
  ['bench-runs', () => ['bench', 'runs', '--json']],
  ['bench-show', () => ['bench', 'show', benchRun, '--json']],
  ['bench-show-try', () => ['bench', 'show', benchRun, '1', '--json']],
  ['bench-show-try', () => ['bench', 'show', benchRun, '2', '--json']],
  ['bench-export', () => ['bench', 'export', benchRun]],
  ['bench-compare', () => ['bench', 'compare', benchRun, benchRun, '--json']],
  ['bench-diff', () => ['bench', 'diff', benchRun, benchRun, '--json']],
  ['ext-add', () => ['ext', 'add', extension, '--json']],
  ['ext-list', () => ['ext', 'list', '--json']],
  ['run-list', () => ['run', 'list', '--json']],
  ['run-show', () => ['run', 'show', 'b3', '--json']],
  ['run-log', () => ['run', 'log', 'b3', '--from', '18', '--json']],
  ['flow-list', () => ['flow', 'list', '--json'], 1],
  ['flow-catalog', () => ['flow', 'catalog', '--json']],
  ['flow-show', () => ['flow', 'show', 'builtin/implement-review', '--json']],
  ['flow-validate', () => ['flow', 'validate', flowFile, '--scope', 'user', '--json']],
  ['flow-preview', () => ['flow', 'preview', flowFile, '--scope', 'user', '--json']],
  ['flow-save', () => ['flow', 'save', flowFile, '--scope', 'user', '--expect', 'none', '--json']],
  // Deletes the template flow-save wrote, by the planHash flow show prints for it.
  ['flow-delete', () => ['flow', 'delete', 'fresh', '--scope', 'user', '--expect', JSON.parse(cli('flow', 'show', 'fresh', '--json').stdout).planHash, '--json']],
  ['flow-resolve', () => ['flow', 'resolve', 'triage', '--json']],
  ['notify-test', () => ['notify', 'test', '--json']],
  ['hooks-list', () => ['hooks', 'list', '--json']],
  ['hooks-test', () => ['hooks', 'test', 'ci', '--json'], 1],
  ['triggers-list', () => ['triggers', 'list', '--json']],
  ['triggers-disable', () => ['triggers', 'disable', 'nightly', '--scope', 'user', '--json']],
  ['triggers-enable', () => ['triggers', 'enable', 'nightly', '--scope', 'user', '--json']],
  ['triggers-events', () => ['triggers', 'events', '--json']],
  ['triggers-preview', () => ['triggers', 'preview', triggerFile, '--json']],
  ['triggers-test', () => ['triggers', 'test', 'nightly', '--json']],
  ['triggers-run', () => ['triggers', 'run', 'nightly', '--json']],
  // Last: it deletes the trigger the documents above read.
  ['triggers-remove', () => ['triggers', 'remove', 'nightly', '--scope', 'user', '--json']],
  ['task', () => ['task', `${REPO}#1`, '--json']],
  ['task-events', () => ['task', `${REPO}#1`, '--events', '--json']],
  // Both pr documents, after every row that reads GitHub as offline.
  ['pr', () => { host({ online: true }); return ['pr', `${REPO}#10`, '--json']; }],
  ['pr', () => ['pr', '--json']],
];

// The app's tests and its fake CLI read their settings from this copy of the schema.
test("contract: the app's config-schema.json fixture is what config schema --json prints", () => {
  const fixture = new URL('../../app/packages/use-cases/src/fixtures/config-schema.json', import.meta.url);
  assert.deepEqual(JSON.parse(readFileSync(fixture, 'utf8')), JSON.parse(cli('config', 'schema', '--json').stdout));
});

test('contract: every schema in cli/contract/ and every document the app reads is checked here', () => {
  assert.deepEqual(new Set(DOCUMENTS.map(([name]) => name)), new Set(compiled.keys()));
  // A promised document without a schema would leave the version check nothing to compare.
  assert.deepEqual(JSON.parse(readFileSync(new URL('documents.json', CONTRACT), 'utf8')).filter((name) => !promised.includes(name)), []);
});

for (const [name, args, status = 0] of DOCUMENTS) {
  test(`contract: ${name} fits its readers`, () => {
    const argv = args();
    const out = cli(...argv);
    assert.equal(out.status, status, `cedarloom ${argv.join(' ')}: ${out.stderr}`);
    assert.notEqual(out.stdout, '', `cedarloom ${argv.join(' ')} printed nothing: ${out.stderr}`);
    assert.deepEqual(misfits(name, JSON.parse(out.stdout)), [], `cedarloom ${argv.join(' ')}`);
    // An unreadable journal still fits, with no run, gate or verdict in it to check.
    if (name === 'accounts-since') assert.deepEqual(JSON.parse(out.stdout).agents.find((h) => h.agent === 'claude').accounts.map((a) => a.id), ['1']);
    if (name === 'run-list') assert.deepEqual(JSON.parse(out.stdout).runs.map((r) => [r.runId, r.risk, r.step, Object.keys(r.gates)]).sort(), [['b3', 'medium', 'build', []], ['flow-30', 'medium', null, [`owner-${head}`]]]);
    // A valid and an invalid template both fit: the reader takes either entry.
    if (name === 'flow-list') assert.deepEqual(JSON.parse(out.stdout).templates.filter((t) => t.layer === 'user').map((t) => [t.id, 'error' in t]), [['broken', true], ['triage', false]]);
    if (name === 'run-log') assert.deepEqual(JSON.parse(out.stdout), { runId: 'b3', step: 'build', text: 'token [redacted]\n', next: 121, streams: true });
    if (name === 'run-show') {
      const { state } = JSON.parse(out.stdout);
      assert.deepEqual([state.verdicts.length, state.artifacts.map((a) => [a.id, a.step])], [1, [['art-b3-result', 'build']]]);
      // The reader takes the artifacts' own shape: one whose bytes are text fails it.
      assert.notDeepEqual(misfits(name, { state: { ...state, artifacts: state.artifacts.map((a) => ({ ...a, bytes: String(a.bytes) })) } }), []);
      // An id follows the run id pattern the app's artifact query takes: one that starts with '-' fails it.
      assert.notDeepEqual(misfits(name, { state: { ...state, artifacts: state.artifacts.map((a) => ({ ...a, id: '-a' })) } }), []);
    }
  });
}
