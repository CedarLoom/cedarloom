import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { stagedSkills } from '../../shared/test/bundled.mts';
import { UNEDITED } from './unedited.mts';

// The watcher reads its state folder once, on import.
const root = mkdtempSync(join(tmpdir(), 'triage-open-')), bin = join(root, 'bin');
mkdirSync(bin);
mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
Object.assign(process.env, { HOME: join(root, 'home'), XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude'), CEDARLOOM_SKILLS_DIR: stagedSkills(), PATH: `${bin}${delimiter}${process.env['PATH']}` });
test.after(() => rmSync(root, { recursive: true, force: true }));
const { lastTriage, triageOpen } = await import('../src/triage-open.mts');

type Issue = { number: number; labels: string[]; body: string; author: string; editor?: string; updatedAt: string };
const issues = join(root, 'issues.json'), answers = join(root, 'answers.json'), asked = join(root, 'asked.json');
// The open issues of o/r, by a member of the owner's or by an outsider, with the account that edited it, and the labels set on them.
writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2), line = args.join(' '), all = JSON.parse(readFileSync(${JSON.stringify(issues)}, 'utf8'));
const out = (v) => console.log(JSON.stringify(v));
const names = (i) => i.labels.map((name) => ({ name }));
const at = /repos\\/o\\/r\\/issues\\/(\\d+)/.exec(line), one = at && all.find((i) => i.number === Number(at[1]));
const url = (i) => 'https://github.com/o/r/issues/' + i.number;
if (line.startsWith('issue list -R o/r ')) out(all.map((i) => ({ number: i.number, title: 'Issue ' + i.number, state: 'OPEN', url: url(i), labels: names(i), updatedAt: i.updatedAt, closedAt: null })));
else if (line.includes('userContentEdits')) {
  const { editor } = all.find((i) => args.includes('n=' + i.number)), answer = ${UNEDITED};
  if (editor) answer.data.repository.issueOrPullRequest.userContentEdits.nodes.push({ editor: { __typename: editor.endsWith('[bot]') ? 'Bot' : 'User', login: editor.replace('[bot]', '') } });
  out(answer);
}
else if (one && line.startsWith('api -X POST ')) { one.labels.push(args.at(-1).replace('labels[]=', '')); writeFileSync(${JSON.stringify(issues)}, JSON.stringify(all)); }
else if (one && line.includes('/comments')) {}
else if (one) out({ author: one.author, association: one.author === 'me' ? 'OWNER' : 'NONE', editors: [], body: one.body, at: '2026-12-01T00:00:00Z', url: url(one), number: one.number, title: 'Issue ' + one.number, state: 'OPEN', labels: names(one), repo: 'o/r', pullRequest: false });
else if (line.startsWith('api repos/o/r/collaborators/')) out({ permission: 'read' });
else if (args[0] !== 'label') { console.error('unexpected call: ' + line); process.exit(1); }
`, { mode: 0o755 });
writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const prompt = readFileSync(0, 'utf8'), all = JSON.parse(readFileSync(${JSON.stringify(answers)}, 'utf8'));
const ids = [...prompt.matchAll(/^TICKET-[0-9a-f]{32} (\\d+)$/gm)].map((m) => Number(m[1]));
writeFileSync(${JSON.stringify(asked)}, JSON.stringify([...JSON.parse(readFileSync(${JSON.stringify(asked)}, 'utf8')), ids]));
console.log(JSON.stringify({ result: JSON.stringify(ids.map((ticket) => ({ ticket, ...all[ticket] }))) }));
`, { mode: 0o755 });

const save = (list: Partial<Issue>[]) => writeFileSync(issues, JSON.stringify(list.map((i) => ({ labels: [], body: 'Fix it.', author: 'me', updatedAt: '2026-12-01T00:00:00Z', ...i }))));
const answer = (all: Record<number, object>) => {
  writeFileSync(answers, JSON.stringify(Object.fromEntries(Object.entries(all).map(([n, a]) => [n, { risk: 'routine', enough: true, missing: [], reason: 'Local.', priority: 2, value: 'Ordinary.', ...a }]))));
  writeFileSync(asked, '[]');
};
const labels = () => Object.fromEntries((JSON.parse(readFileSync(issues, 'utf8')) as Issue[]).map((i) => [i.number, i.labels]));
const calls = (): number[][] => JSON.parse(readFileSync(asked, 'utf8'));
const cfg = { trustedAuthors: [], providers: { issues: 'github', repository: 'github' } } as unknown as Parameters<typeof triageOpen>[1];

test('triage of the open tickets: each gets only the label it lacks, and one an outsider wrote or edited is judged apart, at least elevated and at most cl:p2', async () => {
  save([
    { number: 1 }, { number: 2, labels: ['cl:risk:critical'] }, { number: 3, labels: ['cl:p3'] }, { number: 4, labels: ['cl:risk:routine', 'cl:p1'] },
    { number: 5, author: 'stranger' }, { number: 6, labels: ['cl:plan'] }, { number: 7, labels: ['cl:needs-decision'] }, { number: 8, editor: 'stranger' },
  ]);
  answer({ 1: { priority: 1 }, 2: {}, 3: { risk: 'elevated', priority: 1 }, 5: { priority: 1 }, 8: { priority: 1 } });
  const dry = await triageOpen('o/r', cfg, { dryRun: true });
  assert.deepEqual(dry.map((t) => [t.number, t.labels]), [[1, ['cl:risk:routine', 'cl:p1']], [2, ['cl:p2']], [3, ['cl:risk:elevated']], [5, ['cl:risk:elevated', 'cl:p2']], [8, ['cl:risk:elevated', 'cl:p2']]]);
  assert.deepEqual([labels()[1], lastTriage('o/r')], [[], null]);
  writeFileSync(asked, '[]');
  await triageOpen('o/r', cfg, { run: 'flow-1' });
  assert.deepEqual(calls(), [[1, 2, 3], [5, 8]]);
  assert.deepEqual(labels(), {
    1: ['cl:risk:routine', 'cl:p1'], 2: ['cl:risk:critical', 'cl:p2'], 3: ['cl:p3', 'cl:risk:elevated'], 4: ['cl:risk:routine', 'cl:p1'],
    5: ['cl:risk:elevated', 'cl:p2'], 6: ['cl:plan'], 7: ['cl:needs-decision'], 8: ['cl:risk:elevated', 'cl:p2'],
  });
  // None lacks a label now: no model is called, and the run's tickets stay on record.
  assert.deepEqual(await triageOpen('o/r', cfg, { run: 'flow-1' }), []);
  assert.deepEqual([calls().length, lastTriage('o/r')?.tickets.map((t) => t.number)], [2, [1, 2, 3, 5, 8]]);
});

test('triage of the open tickets: a thin one gets no label, stays on record and is asked about again only once it changes', async () => {
  const thin = { enough: false, missing: ['Which page it means.'] };
  save([{ number: 1 }]);
  answer({ 1: thin });
  await triageOpen('o/r', cfg, { run: 'flow-2' });
  assert.deepEqual([labels()[1], calls().length], [[], 1]);
  assert.deepEqual(await triageOpen('o/r', cfg, { run: 'flow-3' }), []);
  assert.deepEqual([calls().length, lastTriage('o/r')?.run, lastTriage('o/r')?.tickets.map((t) => t.missing)], [1, 'flow-3', [['Which page it means.']]]);
  save([{ number: 1, updatedAt: '2026-12-02T00:00:00Z' }]);
  answer({ 1: {} });
  await triageOpen('o/r', cfg, { run: 'flow-4' });
  assert.deepEqual([labels()[1], lastTriage('o/r')?.tickets.map((t) => t.missing)], [['cl:risk:routine', 'cl:p2'], [[]]]);
});

test('triage of the open tickets: a round takes 20, and one the model left out has no triage in this run and one in the next', async () => {
  save(Array.from({ length: 21 }, (_, i) => ({ number: i + 1 })));
  answer(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 2, {}])));
  assert.deepEqual((await triageOpen('o/r', cfg, { run: 'flow-5' })).length, 20);
  assert.deepEqual((await triageOpen('o/r', cfg, { run: 'flow-5' })).map((t) => t.number), [21]);
  assert.deepEqual(await triageOpen('o/r', cfg, { run: 'flow-5' }), []);
  // The ticket left out is asked for once more within its round.
  assert.deepEqual(calls().map((ids) => ids.length), [20, 1, 1]);
  assert.deepEqual([labels()[1], lastTriage('o/r')?.tickets.find((t) => t.number === 1)?.problem], [[], 'no usable answer of a model']);
  answer({ 1: {} });
  assert.deepEqual((await triageOpen('o/r', cfg, { run: 'flow-6' })).map((t) => t.labels), [['cl:risk:routine', 'cl:p2']]);
});

test('triage of the open tickets: a run waits with a ticket a bot edited until the App bot login is read, then counts the App\'s as trusted', async () => {
  save([{ number: 1, editor: 'app[bot]' }]);
  answer({ 1: { priority: 1 } });
  await assert.rejects(triageOpen('o/r', cfg, { run: 'flow-7' }));
  assert.deepEqual([labels()[1], calls()], [[], []]);
  await triageOpen('o/r', cfg, { run: 'flow-7', appBot: 'app[bot]' });
  assert.deepEqual(labels()[1], ['cl:risk:routine', 'cl:p1']);
});
