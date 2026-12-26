import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { FLOW_STEPS } from '../src/export-fields.mts';
import { weekOf } from '../src/export.mts';

const ROOT = new URL('../../../', import.meta.url);
const SCRIPT = fileURLToPath(new URL('../src/export.mts', import.meta.url));
type Doc = Record<string, unknown>;

// What must never be in the file: names, paths, addresses, token-like strings and numbers of issues, each with a mark of its own.
const NAME = 'zorblat', REPO = `${NAME}org/${NAME}repo`, PATH = `/Users/${NAME}/work/${NAME}.ts`, MAIL = `${NAME}@${NAME}.example`, LINK = `https://${NAME}.example/x`, TOKEN = `ghp_${NAME}0123456789abcdefghijklmnop`, NUMBER = 987_654;
const LEAK = /zorblat|987654|ghp_|\/Users|@|:\/\//i;
const said = `${NAME} ${PATH} ${MAIL} ${LINK} ${TOKEN} #${NUMBER}`;
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

// A state folder and user config whose every record holds a mark in each text field, and in a field no record has.
function sources() {
  const home = mkdtempSync(join(tmpdir(), 'export-')), state = join(home, 'state', 'cedarloom'), watcher = join(state, 'watcher'), config = join(home, 'config', 'cedarloom');
  for (const folder of [watcher, join(state, 'inventories'), config]) mkdirSync(folder, { recursive: true });
  const lines = (file: string, rows: Doc[]) => writeFileSync(join(state, file), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const tokens = { agent: NAME, model: `${NAME}-model`, account: MAIL, subagent: false, subagent_type: NAME, reviewer: false, input_tokens: 700, output_tokens: 200, cache_creation_input_tokens: 100, cache_read_input_tokens: 5000 };
  const ended = (more: Doc) => ({
    event: 'ended', at: ago(5), repo: REPO, issue: NUMBER, pr: NUMBER, job: `${NAME}-1`, kind: 'build', start: ago(6), exitAt: ago(5), active: 30, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: null,
    sessionProvider: `${NAME}/session`, agent: 'claude', model: `${NAME}-model`, effort: NAME, tokens: [tokens], sessions: [NAME], calls: null, version: '0.61.0', inventory: 'a'.repeat(12), flow: 'builtin/implement-review', step: 'review', risk: 'medium',
    causes: [], reviews: [{ reviewer: NAME, raised: 1, taken: 1 }], tracker: LINK, note: said, ...more,
  });
  lines('watcher/tasks.jsonl', [
    { event: 'claimed', at: ago(6), repo: REPO, issue: NUMBER, pr: null, note: said },
    ended({}),
    ended({ job: `${NAME}-2`, step: NAME, outcome: 'failed', reason: { class: 'checks red', text: said }, causes: [{ kind: 'checks', names: [NAME] }], tokens: 'unreadable' }),
    ended({ job: `${NAME}-3`, flow: `${NAME}/flow`, step: 'review', outcome: NAME, reason: { class: NAME, text: said }, version: `0.61.0-${NAME}` }),
    ended({ job: `${NAME}-4`, flow: undefined, step: undefined, kind: NAME, agent: NAME, version: NAME, first: `${NAME}-0` }),
    ended({ at: ago(24 * 90), job: `${NAME}-5`, step: 'merge' }),
    // A run a usage limit ended, then stopped, and its continuation, whose scan read the same session again.
    ended({ at: ago(4), job: `${NAME}-6`, step: 'build', outcome: 'limit', sessions: [`${NAME}-s`] }),
    ended({ at: ago(3), job: `${NAME}-7`, step: 'fix', first: `${NAME}-6`, sessions: [`${NAME}-s`] }),
    ended({ at: ago(3), job: `${NAME}-8`, flow: 'builtin/full', step: 'plan', outcome: 'limit' }),
    ended({ at: ago(2), job: `${NAME}-8`, flow: 'builtin/full', step: 'plan', outcome: 'stopped' }),
  ]);
  writeFileSync(join(watcher, 'watcher.log'), [
    `${ago(5)} info ${REPO}#${NUMBER}: held: waits for ${said}`,
    `${ago(5)} info ${REPO}#${NUMBER}: held: blocked by #${NUMBER}`,
    `${ago(4)} error ${said}`,
    `${ago(3)} info cleanup done: freed 3.5 GiB, 40.2 GiB free`,
    `${ago(2)} info cleanup done: ${said}`,
  ].join('\n') + '\n');
  lines(`watcher/actions-${ago(4).slice(0, 10)}.jsonl`, ['merge', NAME].map((action) => ({ at: ago(4), action, refused: true, command: said, repo: REPO, reason: said, session: NAME })));
  lines('sessions.jsonl', [{ at: ago(5), session: NAME, inventory: 'a'.repeat(12), cwd: PATH }, { at: ago(5), session: NAME, inventory: 'b'.repeat(12), cwd: PATH }]);
  const inventory = (agent: string, version: string) => JSON.stringify({ schema_version: 1, host: { agent, version, model: NAME, effort: NAME }, plugins: [{ name: NAME, version: NAME, marketplace: LINK }], skills: [{ name: NAME }], mcp: [{ name: NAME, url: LINK }], note: said });
  writeFileSync(join(state, 'inventories', `${'a'.repeat(12)}.json`), inventory('claude', `2.1.345 (${NAME})`));
  writeFileSync(join(state, 'inventories', `${'b'.repeat(12)}.json`), inventory(NAME, NAME));
  lines('watcher/resources.jsonl', [{ at: ago(1), machine: { totalBytes: 2 ** 36, usedBytes: 2 ** 34, pressure: NAME }, components: { workers: { rssBytes: 2 ** 31, name: NAME }, [NAME]: { rssBytes: 1 } }, note: said }]);
  writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({
    autonomy: { level: 'full' }, mode: NAME, scoring: { sample: NUMBER, scorers: [NAME] }, kaizen: { auto: { tokensPerWeek: NUMBER, repos: [REPO] } }, features: { judge: true, [NAME]: true }, rules: { extra: said }, labels: { ready: NAME }, trustedAuthors: [NAME], sensitivePaths: [PATH],
    repos: { [REPO]: { merge: true } }, owners: { [NAME]: { merge: true } }, watch: { repos: { [REPO]: { maxWorkers: 2 } } }, models: { build: `${NAME}-model` }, accounts: { claude: `${NAME}/acc` },
    flow: { default: 'builtin/shape', triggers: { [NAME]: { enabled: true, trigger: 'schedule', at: 'daily 04:00', flow: `${NAME}/flow` } } }, bench: { suites: [NAME] }, [NAME]: said, '//': said,
  }));
  return { ...process.env, XDG_STATE_HOME: join(home, 'state'), XDG_CONFIG_HOME: join(home, 'config') };
}

const run = (env: NodeJS.ProcessEnv, args: string[]) => spawnSync(process.execPath, args, { env, encoding: 'utf8' });
function exported(env: NodeJS.ProcessEnv, args: string[] = []) {
  const out = run(env, [...args, SCRIPT]);
  assert.equal(out.status, 0, out.stderr);
  return { text: out.stdout, doc: JSON.parse(out.stdout) as Doc };
}

// The path of each field of a document, steps[].runs, and of each field its schema has.
const paths = (v: unknown, at = ''): string[] => (Array.isArray(v) ? v.flatMap((item) => paths(item, `${at}[]`)) : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, inner]) => paths(inner, at === '' ? k : `${at}.${k}`)) : [at.replace(/\[\]$/, '')]);
type Schema = { type?: string; properties?: Record<string, Schema>; additionalProperties?: unknown; items?: Schema; anyOf?: Schema[]; enum?: unknown[]; const?: unknown; pattern?: string };
function schemaPaths(s: Schema, at = ''): string[] {
  if (s.anyOf) return s.anyOf.filter((f) => f.type !== 'null').flatMap((f) => schemaPaths(f, at));
  if (s.items) return schemaPaths(s.items, `${at}[]`);
  if (s.type !== 'object') {
    assert.ok(s.type !== 'string' || s.enum || s.const !== undefined || s.pattern?.startsWith('^') && s.pattern.endsWith('$'), `${at} takes any text`);
    return [at.replace(/\[\]$/, '')];
  }
  assert.equal(s.additionalProperties, false, `${at} takes a field the schema does not list`);
  return Object.entries(s.properties ?? {}).flatMap(([k, inner]) => schemaPaths(inner, at === '' ? k : `${at}.${k}`));
}
const sorted = (all: string[]) => [...new Set(all)].sort();

test('export: no name, path, address, token or number of any source is in the file', () => {
  const { text, doc } = exported(sources());
  assert.doesNotMatch(text, LEAK);
  // The records were read: what stands for the marked values is there.
  const steps = doc['steps'] as { flow: string | null; step: string; runs: number; tokens: { input: number }; results: { result: string }[] }[];
  assert.deepEqual(sorted(steps.map((s) => [s.flow, s.step, s.runs, s.tokens.input, s.results.map((r) => r.result)].join(' '))), [
    ' custom 1 700 done', 'builtin/full plan 1 700 stopped', 'builtin/implement-review build 1 0 limit', 'builtin/implement-review custom 1 0 failed', 'builtin/implement-review fix 1 700 done', 'builtin/implement-review review 1 700 done', 'custom custom 1 700 other',
  ]);
  assert.deepEqual(doc['agents'], [{ agent: 'claude', versions: ['2.1.345'], sessions: 1, jobs: 6 }, { agent: 'other', versions: [], sessions: 1, jobs: 1 }]);
  assert.deepEqual((doc['refused_calls'] as Doc[]).map((r) => [r['action'], r['calls']]), [['merge', 1], ['other', 1]]);
  assert.deepEqual((doc['cleanups'] as Doc[]).map((c) => [c['freed_gib'], c['least_free_gib']]), [['1-4', '32-64']]);
  assert.deepEqual((doc['settings'] as Doc[]).filter((s) => s['value'] !== null), [{ name: 'autonomy.level', value: 'full' }, { name: 'features.judge', value: true }, { name: 'flow.default', value: 'builtin/shape' }]);
  const names = (doc['settings'] as Doc[]).map((s) => s['name']);
  for (const name of ['mode', 'rules.extra', 'repos', 'watch.repos', 'flow.triggers', 'scoring.sample']) assert.ok(names.includes(name), `${name} is not in ${names.join(' ')}`);
});

test('export: the file, its schema and its docs page hold the same fields, and no text field takes any text', () => {
  const schema = JSON.parse(readFileSync(new URL('cli/contract/export.schema.json', ROOT), 'utf8')) as Schema;
  const docs = [...readFileSync(new URL('docs/cli/export.md', ROOT), 'utf8').matchAll(/^\| `([^`]+)` \|/gm)].map(([, path = '']) => path);
  const fields = sorted(schemaPaths(schema)), { doc } = exported(sources());
  assert.deepEqual(sorted(paths(doc)), fields);
  const fits = new Ajv2020().compile(schema);
  assert.ok(fits(doc), JSON.stringify(fits.errors));
  assert.deepEqual(docs.toSorted(), fields);
});

test('export: it opens no connection and starts no program', () => {
  const guard = join(mkdtempSync(join(tmpdir(), 'export-guard-')), 'guard.mjs');
  // Every way out of the process ends it with exit code 99; http, https, tls and fetch all connect through net.Socket.
  writeFileSync(guard, `import net from 'node:net'; import dgram from 'node:dgram'; import dns from 'node:dns'; import child from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module';
const out = () => process.exit(99);
net.Socket.prototype.connect = out; net.Server.prototype.listen = out;
for (const k of ['send', 'connect', 'bind']) dgram.Socket.prototype[k] = out;
for (const of of [dns, dns.promises]) for (const k of Object.keys(of)) if (/^(lookup|resolve|reverse)/.test(k)) of[k] = out;
for (const k of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) child[k] = out;
syncBuiltinESMExports();
`);
  const preload = `--import=${pathToFileURL(guard).href}`, env = sources();
  for (const way of ["fetch('http://127.0.0.1:59999')", "require('node:https').get('https://127.0.0.1:59999')", "require('node:dns').lookup('localhost', () => {})", "require('node:child_process').spawnSync('true')"]) {
    assert.equal(run(env, [preload, '--input-type=commonjs', '-e', way]).status, 99, way);
  }
  assert.ok(exported(env, [preload]).text.length > 0);
});

test('export: a record it cannot read is named without its path', () => {
  const env = sources();
  writeFileSync(join(String(env['XDG_CONFIG_HOME']), 'cedarloom', 'cedarloom.json'), `{ "${NAME}": `);
  const out = run(env, [SCRIPT]);
  assert.equal(out.status, 1);
  assert.equal(out.stdout, '');
  assert.match(out.stderr, /^export: the user config not read$/m);
  assert.doesNotMatch(out.stderr, LEAK);
});

type Step = { id: string; kind: string; branches?: { steps: Step[] }[] };
test('export: its steps are those of the shipped flows, those of parallel branches too', () => {
  const folder = new URL('plugins/cedarloom/skills/workflow/assets/flows/', ROOT);
  const shipped = readdirSync(folder).map((f) => JSON.parse(readFileSync(new URL(f, folder), 'utf8')) as { id: string; steps?: Step[]; chain?: string[] });
  // No run records an end step of a branch.
  const idsOf = (s: Step): string[] => [s.id, ...(s.branches ?? []).flatMap((b) => b.steps.filter((x) => x.kind !== 'end').flatMap(idsOf))];
  const steps = (id: string): string[] => shipped.filter((f) => f.id === id).flatMap((f) => f.steps?.flatMap(idsOf) ?? (f.chain ?? []).flatMap(steps));
  assert.deepEqual(FLOW_STEPS, Object.fromEntries(shipped.map((f) => [f.id, steps(f.id)])));
});

test('export: a time is given by its ISO week, across the turn of a year', () => {
  assert.deepEqual(['2026-12-23T10:00:00Z', '2027-01-01T00:00:00Z', '2027-01-04T00:00:00Z', '2024-12-30T00:00:00Z'].map(weekOf), ['2026-W52', '2026-W53', '2027-W01', '2025-W01']);
});
