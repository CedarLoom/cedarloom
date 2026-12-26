import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Run } from '@cedarloom/watcher/bench-lines';
import { compareLines, comparisonOf, exportOf, type Given, readBenchFile } from '../src/export.mts';

const ID = '20261202000000000', nobody = () => null;
const tokens = { input_tokens: 700, output_tokens: 200, cache_creation_input_tokens: 100, cache_read_input_tokens: 5000 };
const configuration: Run['configuration'] = { agent: 'claude', model: 'opus', effort: 'high', variant: 'full', review: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }, flow: 'builtin/implement-review', settings: { rules: { extra: 'Be brief.' } }, tokenCap: 5000 };
// A line with every field a run records.
const LINE: Run = {
  at: '2026-12-02T00:10:00.000Z', repo: 'acme/widget', suite: 'core', started: '2026-12-02T00:00:00.000Z', planned: 2, k: 1, cells: [{ task: 'Add a list', configuration }], task: 'Add a list', heading: 'feat: a list', configuration,
  plugin: { version: '1.4.0', commit: 'c'.repeat(40) }, agentVersion: '2.1.345', inventory: 'abcdefabcdef', texts: 'abcdefabcdef', content: 'b'.repeat(64), models: ['claude-opus-5-6'], reviewModels: ['gpt-6.2-sol'], run: 1, solved: true, capped: false, timedOut: false, error: null, checks: [0], account: 'abcdefabcdef',
  tokens, wallMs: 60_000, findings: 1, risk: 'medium', trial: '20261202001000000-aaaaaaaa', scored: { checks: 'k', findings: 'k', judge: 'k' }, rounds: 1, steps: [{ step: 'build', agent: 'claude', model: 'opus', tokens }], settings: { 'rules.extra': 'Be brief.', 'flow.triggers.nightly.at': 'Mon 04:00' },
  size: 'M', language: 'typescript', before: [false], defects: [{ severity: 'minor', text: 'a slip' }], judge: { score: 0.75, reason: 'It fits.', by: 'codex/gpt-6.2-sol' }, spend: [{ agent: 'claude', model: 'claude-opus-5-6', tokens, usd: 0.5 }], waitMs: 1000, questions: 0, repeats: 0, refused: 0, scope: { files: 1, added: 2, removed: 3 },
};
// What only another line holds: a pinned version, which takes no flow, and an error.
const { flow: _flow, ...unflowed } = configuration;
const PINNED: Run = { ...LINE, configuration: { ...unflowed, version: 'main' }, solved: false, error: 'exit 1', failure: 'crash', contaminated: true };
const NEXT = '2026-12-02T00:20:00.000Z';

function recorded(lines: unknown[]) {
  const state = mkdtempSync(join(tmpdir(), 'bench-export-'));
  mkdirSync(join(state, 'cedarloom'));
  writeFileSync(join(state, 'cedarloom', 'bench.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  return { XDG_STATE_HOME: state };
}

test('bench export: the file holds these fields of a run and no other', () => {
  const { judge: _judge, spend: _spend, ...rest } = LINE;
  const failed: Run = { ...rest, at: NEXT, task: 'acme/widget#5', content: 'a'.repeat(64), size: 'XL', language: 'klingon', solved: false, checks: [1], settings: {} };
  assert.deepEqual(exportOf(recorded([LINE, failed]), ID, nobody, true), {
    // The sha256 of the JSON list of the two contents, sorted.
    schemaVersion: 1, tasksKey: '2ba3056e95d23c0c154eca683e330401c46e441d5074523e16349e29d7597a64', planned: 2,
    tasks: [{ title: null, risk: 'medium', size: 'other', language: 'other' }, { title: 'Add a list', risk: 'medium', size: 'M', language: 'typescript' }],
    setups: [{ agent: 'claude', model: 'opus', effort: 'high', variant: 'full', flow: 'builtin/implement-review', review: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }, pinned: false, tokenCap: 5000, settings: ['flow.triggers', 'rules.extra'], models: ['claude-opus-5-6'], reviewModels: ['gpt-6.2-sol'], cedarloom: '1.4.0', agentVersions: ['2.1.345'] }],
    tries: [
      { task: 2, setup: 1, state: 'solved', counted: true, score: { value: 0.75, by: 'judge' }, judge: { score: 0.75, model: 'gpt-6.2-sol' }, ms: 60_000, tokens: 1000, usd: 0.5 },
      { task: 1, setup: 1, state: 'unsolved', counted: true, score: { value: 0, by: 'checks' }, judge: null, ms: 60_000, tokens: 1000, usd: null },
    ],
  });
  assert.deepEqual(exportOf(recorded([LINE]), ID, nobody).tasks.map((t) => t.title), [null]);
  for (const [task, title] of [['fix: a list', 'fix: a list'], ['Fix 2001:db8::1', null], ['Ping 10.12.0.7', null], ['Deploy to db:5432', null], ['Restart ip-10-12-0-7', null], ['Plan 2026-12-24-1', 'Plan 2026-12-24-1']]) assert.equal(exportOf(recorded([{ ...LINE, task }]), ID, nobody, true).tasks[0]!.title, title);
});

const FORBIDDEN = {
  code: 'export const total = items.length;', prompt: 'Write the billing parser now', transcript: 'I will read the parser first', 'ticket text': 'Customers cannot pay by card', path: '/Users/jane/work/billing',
  repository: 'initech/billing', account: '9f8e7d6c5b4a', 'host name': 'build-7.corp.example', email: 'jane@example.com',
};
// The kinds a title cannot hold either, with --with-titles.
const NO_TITLE = ['path', 'repository', 'host name', 'email'];
// The place of each scalar in value and of each key of its objects.
type Place = { path: string[]; key: boolean };
const places = (value: unknown, path: string[] = []): Place[] => (typeof value !== 'object' || value === null ? [{ path, key: false }]
  : Object.entries(value).flatMap(([k, v]) => [...(Array.isArray(value) ? [] : [{ path: [...path, k], key: true }]), ...places(v, [...path, k])]));
// base with text at place, as its value or beside it as a key.
function planted(base: Run, { path, key }: Place, text: string): unknown {
  const line = structuredClone(base) as unknown as Record<string, unknown>, last = path.at(-1)!;
  const holder = path.slice(0, -1).reduce((at, k) => at[k] as Record<string, unknown>, line);
  if (key) holder[text] = holder[last];
  else holder[last] = text;
  return line;
}
// Free text in these leaves the line readable, so the file is written with it in place.
const TAKEN = ['repo', 'suite', 'task', 'heading', 'configuration.settings.rules.extra', 'plugin.version', 'agentVersion', 'account', 'size', 'language', 'judge.reason', 'judge.by', 'defects.0.text', 'spend.0.model', 'trial', 'content', 'risk', 'error'];

const at = ({ path, key }: Place) => `${path.join('.')}${key ? ' as a key' : ''}`;
// PINNED adds only the places LINE lacks.
const IN_LINE = new Set(places(LINE).map(at));
const BASES: [Run, Place[]][] = [[LINE, places(LINE)], [PINNED, places(PINNED).filter((place) => !IN_LINE.has(at(place)))]];

for (const [kind, text] of Object.entries(FORBIDDEN)) {
  test(`bench export: no field of a run carries this into the file: ${kind}`, () => {
    const written = new Set<string>();
    for (const [base, held] of BASES) for (const place of held) {
      for (const titles of NO_TITLE.includes(kind) ? [false, true] : [false]) {
        let file;
        // The second line keeps the run where the first is refused.
        try { file = exportOf(recorded([planted(base, place, text), { ...LINE, at: NEXT }]), ID, nobody, titles); } catch (e) { assert.equal((e as Error).message.includes(text), false, `the error on ${at(place)}`); continue; }
        assert.equal(JSON.stringify(file).includes(text), false, at(place));
        if (!place.key && file.tries.length === 2) written.add(at(place));
      }
    }
    assert.deepEqual(TAKEN.filter((at) => !written.has(at)), []);
  });
}

test('bench export: a model outside the shipped names reads other, as it may name a private deployment', () => {
  const models = ['initech/billing-70b', 'zai-org/GLM-5.3', 'claude-sonnet-5-6', 'claude-initech-5', 'gpt-49301234', 'gpt-49-30-12-34'];
  const { setups } = exportOf(recorded([{ ...LINE, models, configuration: { agent: 'opencode', model: 'initech/billing-70b', variant: 'full' } }]), ID, nobody);
  assert.deepEqual([setups[0]!.model, setups[0]!.models], ['other', ['claude-sonnet-5-6', 'other', 'zai-org/GLM-5.3']]);
});

const compared = (files: Given[]) => compareLines(comparisonOf(files));

test('bench compare: files of the same tasks share a table, and those of other or unknown tasks are said not to compare', () => {
  const fileOf = (more: Partial<Run>[]) => exportOf(recorded(more.map((m) => ({ ...LINE, ...m }))), ID, nobody);
  const both = (wallMs: number): Partial<Run>[] => [{ wallMs, task: 't1', content: 'a'.repeat(64) }, { wallMs, task: 't2', content: 'b'.repeat(64) }];
  const a = fileOf(both(60_000)), b = fileOf(both(120_000).toReversed());
  const same = compared([{ name: 'a.json', file: a }, { name: 'b\u001b[2J.json', file: b }]).join('\n');
  assert.match(same, /^file 2: b\?\[2J\.json, 2 tasks, 1 setup, 2 of 2 planned tries$/m);
  assert.match(same, /The files hold the same tasks/);
  assert.match(same, /^ {2}time +1\.0m .* +2\.0m .* #1/m);
  const other = compared([{ name: 'a', file: a }, { name: 'c', file: fileOf([{ content: 'c'.repeat(64) }]) }]).join('\n');
  assert.match(other, /The tasks differ, so the numbers of these files cannot be compared\./);
  assert.doesNotMatch(other, /BEST/);
  assert.match(compared([{ name: 'a', file: a }, { name: 'd', file: { ...a, tasksKey: null } }]).join('\n'), /cannot be compared: a file does not say which tasks it holds/);
});

test('bench compare: a file CedarLoom 0.65 wrote opens, its risk classes under their names of now', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'bench-compare-')), 'f.json');
  writeFileSync(path, `{"schemaVersion":1,"tasksKey":"793773bd498ce5ce8e7936d9e04d089fabffab2b70ffaa91168174a7ba158b91","planned":3,"tasks":[{"title":"Fix list 1","risk":"routine","size":null,"language":null},{"title":null,"risk":"elevated","size":null,"language":null},{"title":null,"risk":"critical","size":null,"language":null}],"setups":[{"agent":"claude","model":"opus","effort":"high","variant":"full","flow":null,"review":null,"pinned":false,"tokenCap":null,"settings":[],"models":["claude-opus-5-6"],"reviewModels":[],"cedarloom":"1.4.0","agentVersions":["2.1.345"]}],"tries":[{"task":1,"setup":1,"state":"solved","counted":true,"score":{"value":0.7,"by":"judge"},"judge":{"score":0.7,"model":"other"},"ms":60000,"tokens":1000,"usd":0.2}]}`);
  assert.deepEqual(readBenchFile(path).tasks.map((t) => t.risk), ['medium', 'high', 'critical']);
});

test('bench compare: a file that is too large, no JSON or not as the schema says is refused, its text escaped', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bench-compare-')), path = join(folder, 'f.json'), good = exportOf(recorded([LINE]), ID, nobody);
  const refusal = (content: unknown) => { writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content)); try { readBenchFile(path); return ''; } catch (e) { return (e as Error).message.slice(path.length + 2); } };
  assert.equal(refusal(good), '');
  assert.equal(refusal(`${JSON.stringify(good)}${' '.repeat(8 * 1024 * 1024)}`), 'is larger than 8 MiB');
  assert.equal(refusal('{'), 'is no JSON');
  assert.match(refusal({ ...good, 'x\u001b[2J': 1 }), /x\?\[2J$/);
  assert.match(refusal({ ...good, schemaVersion: 2 }), /schemaVersion/);
  assert.match(refusal({ ...good, setups: [{ ...good.setups[0], model: 'a\u001b[2J' }] }), /setups\[0\]\.model/);
  assert.match(refusal({ ...good, tries: [{ ...good.tries[0], setup: 2 }] }), /a try names a task or a setup/);
  assert.throws(() => readBenchFile(folder), /is no file/);
  assert.throws(() => readBenchFile(join(folder, 'x\u001b[2J')), /x\?\[2J: cannot be read \(ENOENT\)/);
});
