import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { answer, holds, missing, ownerAsk, waiting } from '../skills/coordinate/approval.mjs';
import { fakeGh } from './fake-gh.mjs';

const SKILL = '../skills/coordinate/';
const WHAT = 'What: design acme/app#12: approve the design of the streamed export (plan: docs/plans/export.md).';
const MERGES = '| Merges | the coordinator after green checks; .github stays for the owner |';
const COST = '| Cost | 2 worker sessions, about 3 hours (unverified) |';
const STREAM = '| (a) Stream the export (Recommended) | Both PRs start | More code to review |';
const HOLD = '| (b) Hold | Nothing changes | The export stays slow |';
const RECOMMENDED = 'Recommended: (a) Stream the export, because its memory use stays flat for any row count';
const WHY = 'Why now: issue 12 waits on it.';
const FILLED = `${WHAT}

Context: Exports of more than 200,000 rows fail, as the export builds the whole file in memory.

| Option | Impact | Trade-off |
|---|---|---|
${STREAM}
${HOLD}

${RECOMMENDED}
Source: docs/plans/export.md
Confidence: high
${WHY}

| Approval | |
|---|---|
| Work if approved | 2 PRs, each under 1,000 lines, in owner/project; the reader first |
| Runs on | opus xhigh; phases: plan opus high, implement opus high, test sonnet high, review opus high, depth xhigh |
| Review | fresh reviewer per PR at xhigh, plus the security review |
${MERGES}
| Owner steps | none |
${COST}
| Undo | revert each PR |

Answer: comment "a", "b" or free text, or run /cl-workflow:away off
`;

// A variant must differ from the filled text, or its case would pass on the text that passes.
const swap = (from, to) => { assert.ok(FILLED.includes(from), from); return FILLED.replace(from, to); };
const NO_COST = swap(`${COST}\n`, '');
const APPROVAL = FILLED.slice(FILLED.indexOf('| Approval | |'), FILLED.indexOf('\n\nAnswer:'));

const CASES = [
  ['the filled text', FILLED, []],
  ['CRLF line endings', FILLED.replaceAll('\n', '\r\n'), []],
  ['an escaped pipe in a cell', swap('(a) Stream the export (Recommended)', '(a) Stream the export \\| CSV (Recommended)'), []],
  ['a URL autolink in a cell', swap('| Undo | revert each PR |', '| Undo | revert each PR, see <https://example.com/plan> |'), []],
  ['no Cost row', NO_COST, ['Cost']],
  ['an empty Merges cell', swap(MERGES, '| Merges | |'), ['Merges']],
  ['a placeholder left in Runs on', swap('test sonnet high', 'test <model effort>'), ['Runs on']],
  ['a cell without a letter or digit', swap(COST, '| Cost | ? |'), ['Cost']],
  ['a cell that only defers', swap(COST, '| Cost | TBD |'), ['Cost']],
  ['an entity as a cell', swap(COST, '| Cost | &nbsp; |'), ['Cost']],
  ['an HTML comment as a cell', swap(COST, '| Cost | <!-- tbd --> |'), ['Cost']],
  ['an HTML comment over two lines as a cell', swap(COST, '| Cost | <!-- 2 worker\nsessions --> |'), ['Cost']],
  ['a link without text as a cell', swap(COST, '| Cost | [](x) |'), ['Cost']],
  ['a deferral in bold', swap(COST, '| Cost | **TBD** |'), ['Cost']],
  ['a deferral with a full stop', swap(COST, '| Cost | tbd. |'), ['Cost']],
  ['a cell that says todo', swap(COST, '| Cost | TODO |'), ['Cost']],
  ['a closing tag as a cell', swap(COST, '| Cost | </b> |'), ['Cost']],
  ['a deferral in brackets', swap(COST, '| Cost | (TBD) |'), ['Cost']],
  ['a deferral as a link text', swap(COST, '| Cost | [TBD](x) |'), ['Cost']],
  ['a deferral as a link text whose target holds a bracket', swap(COST, '| Cost | [TBD](x]y) |'), ['Cost']],
  ['a deferral after a zero-width space', swap(COST, '| Cost | ​TBD |'), ['Cost']],
  ['the Approval table inside a multi-line HTML comment', swap(APPROVAL, `<!--\n${APPROVAL}\n-->`),
    ['Work if approved', 'Runs on', 'Review', 'Merges', 'Owner steps', 'Cost', 'Undo']],
  ['a Recommended line that names another option than the first', swap(RECOMMENDED, 'Recommended: (b) Hold, because nothing else changes'), ['Recommended']],
  ['a second Recommended line that names another option', swap(RECOMMENDED, `${RECOMMENDED}\nRecommended: (b) Hold, because nothing else changes`), ['Recommended']],
  ['no Recommended line', swap(`${RECOMMENDED}\n`, ''), ['Recommended']],
  ['a What line without its gate and subject', swap('What: design acme/app#12: approve', 'What: Approve'), ['What']],
  ['a What line whose subject is no repository', swap('acme/app#12:', 'acme#12:'), ['What']],
  ['a What line with no decision after its subject', swap('acme/app#12: approve the design of the streamed export (plan: docs/plans/export.md).', 'acme/app#12:'), ['What']],
  ['no Context line', swap('Context: Exports', 'Exports'), ['Context']],
  ['no Source line', swap('Source: docs/plans/export.md\n', ''), ['Source']],
  ['a placeholder as Confidence', swap('Confidence: high', 'Confidence: <high, medium or low>'), ['Confidence']],
  ['no Answer line', swap('Answer: comment', 'Comment'), ['Answer']],
  ['a second Approval table with an empty row', `${FILLED}\n| Approval | |\n|---|---|\n| Cost | |\n`, ['Cost']],
  ['a row twice, once empty', swap(COST, `| Cost | |\n${COST}`), ['Cost']],
  ['no What line', swap(`${WHAT}\n`, ''), ['What']],
  ['a placeholder as What', swap(WHAT, 'What: <the decision in one sentence>'), ['What']],
  ['no Why now line', swap(`${WHY}\n`, ''), ['Why now']],
  ['a placeholder as Why now', swap(WHY, 'Why now: <what waits on it>'), ['Why now']],
  ['one option row', swap(`${HOLD}\n`, ''), ['Options']],
  ['no option marked', swap(' (Recommended)', ''), ['Options']],
  ['the marked option not first', swap(`${STREAM}\n${HOLD}`, `${HOLD}\n${STREAM}`), ['Options']],
  ['two options marked', swap('| (b) Hold |', '| (b) Hold (Recommended) |'), ['Options']],
  ['a placeholder in the options table', swap('| More code to review |', '| <trade-off> |'), ['Options']],
  ['an option without Impact', swap(HOLD, '| (b) Hold | | The export stays slow |'), ['Options']],
  ['an option without Trade-off', swap(HOLD, '| (b) Hold | Nothing changes | |'), ['Options']],
  ['two options with one label', swap('| (b) Hold |', '| (a) Hold |'), ['Options']],
  ['two options with one label in two cases', swap('| (b) Hold |', '| (A) Hold |'), ['Options']],
  ['an option without a label', swap('| (b) Hold |', '| Hold |'), ['Options']],
  ['a generic type in a code span', swap('(plan: docs/plans/export.md)', '(returns `Promise<void>`)'), []],
  ['a placeholder with emphasis inside', swap(COST, '| Cost | <**sessions**> |'), ['Cost']],
  ['a placeholder in a code span', swap(COST, '| Cost | `<sessions>` |'), ['Cost']],
  ['a placeholder between escaped backticks', swap(COST, '| Cost | \\`<sessions>\\` sessions |'), ['Cost']],
  ['a placeholder after a name between escaped backticks', swap(COST, '| Cost | \\`estimate<sessions>\\` sessions |'), ['Cost']],
  ['a formatting tag in a code span', swap(COST, '| Cost | add a `<br>` tag |'), []],
  ['a generic type after a non-ASCII name in a code span', swap('(plan: docs/plans/export.md)', '(returns `café<void>`)'), []],
  ['an HTML line break in a cell', swap('| Undo | revert each PR |', '| Undo | revert each PR<br>then the plan |'), []],
  ['an HTML line break in an option cell', swap('| Both PRs start |', '| Both PRs start<br/>at once |'), []],
  ['front matter left in', `---\nlabels: cl:needs-human\n---\n\n${FILLED}`, ['Front matter']],
  ['a Head line that is no commit id', swap(WHAT, `${WHAT}\n\nHead: abc123`), ['Head']],
];

// A comment as `gh issue view --json comments` prints it.
const said = (body, createdAt, authorAssociation = 'OWNER') => ({ author: { login: 'owner' }, authorAssociation, body, createdAt });

for (const [name, text, expected] of CASES) test(`approval: ${name} lacks ${expected.join(', ') || 'nothing'}`, () => assert.deepEqual(missing(text), expected));

test('approval: the command line exits 0 for a filled approval and 1 with the missing row on stderr', () => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  mkdirSync(join(dir, '.cedarloom/runs/r1'), { recursive: true });
  const run = (name, text, ...mode) => { writeFileSync(join(dir, '.cedarloom/runs/r1', name), text); return spawnSync(process.execPath, [script, ...mode, `.cedarloom/runs/r1/${name}`], { cwd: dir, encoding: 'utf8' }); };
  assert.equal(run('filled.md', FILLED).status, 0);
  const lacking = run('no-cost.md', NO_COST);
  assert.equal(lacking.status, 1);
  assert.match(lacking.stderr, /\bCost\b/);
  // The answer of a filed approval: printed with exit 0, a format character of its text escaped; exit 1 while there is none.
  const answered = run('answered.json', JSON.stringify({ body: FILLED, comments: [said('Owner answer (2026-11-11): b. Hold\u202E it.', '2026-11-11T10:00:00Z')] }), 'answer');
  assert.equal(answered.status, 0, answered.stderr);
  assert.ok(!answered.stdout.includes('\u202E'));
  assert.deepEqual(JSON.parse(answered.stdout), { option: 'b', text: 'Hold\u202E it.', at: '2026-11-11T10:00:00Z' });
  const open = run('open.json', JSON.stringify({ body: FILLED, comments: [] }), 'answer');
  assert.deepEqual([open.status, open.stdout], [1, '']);
  // No answer yet is exit 1; a file that cannot be read as an issue is exit 2, so that an error never reads as "keep waiting".
  const errors = [run('cut.json', '{ "comments": [', 'answer'), run('no-body.json', '{ "comments": [] }', 'answer'), run('other.json', '{ "labels": [] }', 'answer'), spawnSync(process.execPath, [script, 'answer', join(dir, 'absent.json')], { encoding: 'utf8' }), spawnSync(process.execPath, [script, 'answer'], { cwd: dir, encoding: 'utf8' })];
  for (const r of errors) {
    assert.deepEqual([r.status, r.stdout], [2, '']);
    assert.equal(r.stderr.trim().split('\n').length, 1, r.stderr);
  }
});

const HEAD = `Head: ${'a'.repeat(40)}\n\nThe worker fixed both findings.`;
const FIRST = said('Owner answer (2026-11-10): b. Not before the release.', '2026-11-10T09:00:00Z');
const SECOND = said('Owner answer (2026-11-11): a. Go ahead, and keep the old flag.', '2026-11-11T10:00:00Z');
const GO = { option: 'a', text: 'Go ahead, and keep the old flag.', at: '2026-11-11T10:00:00Z' };
const WORDS = FILLED.replace('| (a) Stream the export (Recommended) |', '| (ok) Stream the export (Recommended) |').replace('| (b) Hold |', '| (hold) Hold |');
const ANSWERS = [
  ['an owner\'s answer is read', [said('The plan looks fine to me.', '2026-11-11T09:00:00Z', 'COLLABORATOR'), SECOND], GO],
  ['a member\'s answer is read when the member has write access', [{ ...SECOND, authorAssociation: 'MEMBER' }], GO, FILLED, (login) => login === 'owner'],
  ['a member\'s answer without write access is none', [{ ...SECOND, authorAssociation: 'MEMBER' }], null, FILLED, () => false],
  ['a collaborator\'s answer is none', [{ ...SECOND, authorAssociation: 'COLLABORATOR' }], null],
  ['a collaborator\'s answer is none also with write access', [{ ...SECOND, authorAssociation: 'COLLABORATOR' }], null, FILLED, () => true],
  ['an answer with a head comment after it is none', [SECOND, said(HEAD, '2026-11-11T11:00:00Z')], null],
  ['a collaborator\'s head comment after an answer voids nothing', [SECOND, { ...said(HEAD, '2026-11-11T11:00:00Z', 'COLLABORATOR'), author: { login: 'stranger' } }], GO],
  ['the head comment of the approval\'s author as a collaborator voids the answer', [SECOND, said(HEAD, '2026-11-11T11:00:00Z', 'COLLABORATOR')], null],
  ['an answer after the head comment is read', [said(HEAD, '2026-11-11T08:00:00Z'), SECOND], GO],
  ['the newest of two answers is read', [FIRST, SECOND], GO],
  ['an answer without free text is read', [said('Owner answer (2026-11-11): a', '2026-11-11T10:00:00Z')], { option: 'a', text: '', at: '2026-11-11T10:00:00Z' }],
  ['no comments are no answer', [], null],
  ['the answer text later in a comment is none', [said('As I wrote: Owner answer (2026-11-11): a. Go ahead.', '2026-11-11T10:00:00Z')], null],
  ['a later comment that quotes an answer does not hide the answer', [SECOND, said('Thanks. You wrote: Owner answer (2026-11-10): b.', '2026-11-11T12:00:00Z')], GO],
  ['comments out of order are read by their time', [SECOND, FIRST], GO],
  ['an option\'s name alone is none', [said('Stream the export', '2026-11-11T10:00:00Z')], null],
  ['a letter alone is read, in any case', [said('B', '2026-11-11T10:00:00Z')], { option: 'b', text: '', at: '2026-11-11T10:00:00Z' }],
  ['a label alone is read', [FIRST, said('(a)', '2026-11-11T10:00:00Z')], { option: 'a', text: '', at: '2026-11-11T10:00:00Z' }],
  ['a label or letter with a full stop is read', [said(' (B).\n', '2026-11-11T10:00:00Z')], { option: 'b', text: '', at: '2026-11-11T10:00:00Z' }],
  ['a letter that two labels share in two cases is none', [said('a', '2026-11-11T10:00:00Z')], null, FILLED.replace('| (b) Hold |', '| (A) Hold |')],
  ['a letter whose label is also the Kelvin sign is none', [said('k', '2026-11-11T10:00:00Z')], null, FILLED.replace('| (a) Stream the export (Recommended) |', '| (k) Stream the export (Recommended) |').replace('| (b) Hold |', '| (K) Hold |')],
  ['a label of more than one character is read', [said('(OK)', '2026-11-11T10:00:00Z')], { option: 'ok', text: '', at: '2026-11-11T10:00:00Z' }, WORDS],
  ['the bare text of a label of more than one character is none', [said('ok', '2026-11-11T10:00:00Z')], null, WORDS],
  ['a label of an option table inside an HTML comment is none', [said('c', '2026-11-11T10:00:00Z')], null,
    FILLED.replace('| Option |', '<!--\n| Option | What happens |\n|---|---|\n| (c) Wait | Nothing |\n-->\n\n| Option |')],
  ['a collaborator\'s label is none', [said('a', '2026-11-11T10:00:00Z', 'COLLABORATOR')], null],
  ['a label with a head comment after it is none', [said('a', '2026-11-11T10:00:00Z'), said(HEAD, '2026-11-11T11:00:00Z')], null],
  ['free text that is no label is none', [said('a, go ahead', '2026-11-11T10:00:00Z'), said('(a', '2026-11-11T10:30:00Z'), said('Looks good', '2026-11-11T11:00:00Z')], null],
  ['an option with a full stop inside it is read whole', [said('Owner answer (2026-11-11): (a) Upgrade to Node.js 22. Go ahead.', '2026-11-11T10:00:00Z')], { option: '(a) Upgrade to Node.js 22', text: 'Go ahead.', at: '2026-11-11T10:00:00Z' }],
  ['an option without a full stop is cut at 200 characters', [said(`Owner answer (2026-11-11): ${'x'.repeat(300)}`, '2026-11-11T10:00:00Z')], { option: 'x'.repeat(200), text: '', at: '2026-11-11T10:00:00Z' }],
];
for (const [name, comments, expected, body = FILLED, writes] of ANSWERS) test(`approval: ${name}`, () => assert.deepEqual(answer({ labels: [{ name: 'cl:needs-human' }], author: { login: 'owner' }, body, comments }, writes), expected));

test('approval: an answer releases the work only when it names exactly one option row that is no Hold', () => {
  for (const [option, held] of [['a', false], ['Stream the export', false], ['b', true], ['c', true], ['Ship it', true]]) assert.equal(holds(option, FILLED), held, option);
});

test('approval: an option row whose text holds a full stop is released by its answer', () => {
  const body = FILLED.replace('| (a) Stream the export (Recommended) |', '| (a) Upgrade to Node.js 22 (Recommended) |');
  const found = answer({ author: { login: 'owner' }, body, comments: [said('Owner answer (2026-11-11): (a) Upgrade to Node.js 22. Go ahead.', '2026-11-11T10:00:00Z')] });
  assert.equal(holds(found.option, body), false);
});

test('approval: a newest owner comment that starts like an answer and does not parse is an error, never the answer before it', () => {
  for (const malformed of ['Owner answer (see my reply above)', 'Owner answer (2026-11-29) a.']) {
    assert.throws(() => answer({ author: { login: 'owner' }, body: FILLED, comments: [said('a', '2026-11-11T10:00:00Z'), said(malformed, '2026-11-11T11:00:00Z')] }), /no "Owner answer \(<date>\): <option>\." line/, malformed);
  }
});

test('approval: the command line counts a member\'s answer only with write access to the repository the issue URL names', () => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  mkdirSync(join(dir, '.cedarloom/runs/r1'), { recursive: true });
  const bin = mkdtempSync(join(tmpdir(), 'cl-approval-bin-'));
  const run = (permission, issue) => {
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" > '${bin}/log'\necho '{"permission":"${permission}"}'\n`, { mode: 0o755 });
    writeFileSync(join(dir, '.cedarloom/runs/r1/issue.json'), JSON.stringify({ body: FILLED, comments: [{ ...SECOND, authorAssociation: 'MEMBER' }], ...issue }));
    return spawnSync(process.execPath, [script, 'answer', '.cedarloom/runs/r1/issue.json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, GH_HOST: '', PATH: `${bin}:${process.env.PATH}` } });
  };
  const url = { url: 'https://github.com/owner/tracker/issues/12' };
  assert.equal(run('read', url).status, 1);
  assert.equal(readFileSync(join(bin, 'log'), 'utf8'), 'api repos/owner/tracker/collaborators/owner/permission\n');
  assert.deepEqual(JSON.parse(run('write', url).stdout), GO);
  // Without the URL the repository is unknown: an error, not "no answer yet".
  assert.equal(run('write', {}).status, 2);
  // gh asks github.com: owner/tracker there is another repository than on the issue's host.
  writeFileSync(join(bin, 'log'), '');
  assert.equal(run('write', { url: 'https://ghe.example.com/owner/tracker/issues/12' }).status, 2);
  assert.equal(readFileSync(join(bin, 'log'), 'utf8'), '');
  // A repository named . or .. is none: gh would ask another path of the API.
  assert.equal(run('write', { url: 'https://github.com/o/../issues/1' }).status, 2);
  assert.equal(readFileSync(join(bin, 'log'), 'utf8'), '');
});

test('approval: apply moves a question the owner answered to cl:ready-for-agent, an approval only out of the queue, and leaves one without the owner\'s answer as it is', () => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const bin = mkdtempSync(join(tmpdir(), 'cl-approval-bin-'));
  const labels = [{ name: 'cl:needs-human' }, { name: 'CL:Deferred' }, { name: 'bug' }];
  const run = (comments, { body = 'Which export format?', tags = labels, args = [] } = {}) => {
    writeFileSync(join(bin, 'issue.json'), JSON.stringify({ number: 12, labels: tags, author: { login: 'coordinator' }, body, comments }));
    writeFileSync(join(bin, 'log'), '');
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> '${bin}/log'\ncase "$1 $2" in\n'issue view') cat '${bin}/issue.json' ;;\n'api '*) echo '{"permission":"read"}' ;;\nesac\n`, { mode: 0o755 });
    const r = spawnSync(process.execPath, [script, 'apply', ...(args.length ? args : ['owner/tracker', '12'])], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    return { ...r, edits: readFileSync(join(bin, 'log'), 'utf8').split('\n').filter((line) => line.startsWith('issue edit')) };
  };
  // The answer the question queue has just posted.
  const answered = run([SECOND]);
  assert.equal(answered.status, 0, answered.stderr);
  assert.deepEqual(JSON.parse(answered.stdout), { ...GO, labels: ['bug', 'cl:ready-for-agent'] });
  assert.deepEqual(answered.edits, ['issue edit 12 -R owner/tracker --remove-label cl:needs-human --remove-label CL:Deferred --add-label cl:ready-for-agent']);
  // An approval's work lives in what it names: it gets no start label.
  const approval = run([said('a', '2026-11-11T10:00:00Z')], { body: FILLED });
  assert.equal(approval.status, 0, approval.stderr);
  assert.deepEqual(approval.edits, ['issue edit 12 -R owner/tracker --remove-label cl:needs-human --remove-label CL:Deferred']);
  // So does a question with an Issue line: the issue it names is the work.
  const named = run([SECOND], { body: 'Which export format?\n\nIssue: owner/tracker#7' });
  assert.equal(named.status, 0, named.stderr);
  assert.deepEqual(named.edits, ['issue edit 12 -R owner/tracker --remove-label cl:needs-human --remove-label CL:Deferred']);
  // An approval that carries the start label loses it, or the precheck lists it as work to start.
  const started = run([said('a', '2026-11-11T10:00:00Z')], { body: FILLED, tags: [{ name: 'cl:needs-human' }, { name: 'cl:ready-for-agent' }, { name: 'bug' }] });
  assert.equal(started.status, 0, started.stderr);
  assert.deepEqual(JSON.parse(started.stdout), { option: 'a', text: '', at: '2026-11-11T10:00:00Z', labels: ['bug'] });
  assert.deepEqual(started.edits, ['issue edit 12 -R owner/tracker --remove-label cl:needs-human --remove-label cl:ready-for-agent']);
  // A project's own startLabel goes on, and comes off an approval, in place of cl:ready-for-agent.
  const custom = run([SECOND], { args: ['owner/tracker', '12', '--start-label', 'go'] });
  assert.equal(custom.status, 0, custom.stderr);
  assert.deepEqual(custom.edits, ['issue edit 12 -R owner/tracker --remove-label cl:needs-human --remove-label CL:Deferred --add-label go']);
  const customApproval = run([said('a', '2026-11-11T10:00:00Z')], { body: FILLED, tags: [{ name: 'cl:needs-human' }, { name: 'Go' }, { name: 'cl:ready-for-agent' }], args: ['owner/tracker', '12', '--start-label', 'go'] });
  assert.equal(customApproval.status, 0, customApproval.stderr);
  assert.deepEqual(customApproval.edits, ['issue edit 12 -R owner/tracker --remove-label cl:needs-human --remove-label Go']);
  for (const comments of [[], [{ ...SECOND, authorAssociation: 'COLLABORATOR' }], [{ ...SECOND, authorAssociation: 'MEMBER' }]]) {
    const open = run(comments);
    assert.deepEqual([open.status, open.stdout, open.edits], [1, '', []]);
  }
  // A start label cedarloom.json would refuse is refused here too.
  for (const args of [['owner/tracker'], ['owner', '12'], ['owner/tracker', '12x'], ['owner/tracker', '12', '--start-label', 'cl:needs-human'], ['owner/tracker', '12', '--start-label', '']]) {
    const refused = run([SECOND], { args });
    assert.deepEqual([refused.status, refused.edits], [2, []]);
  }
});

test('approval: apply --card pins the card text the owner read by its hash before the start label and the card labels go on, and refuses another title, a changed card, a cl: label, an approval or a closed issue', () => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const bin = mkdtempSync(join(tmpdir(), 'cl-approval-bin-'));
  const hash = '2d68450d9a9a8e2c8cd211f9a64f7e6caeee44ede028437027b837642dc38da5';
  const run = ({ body = 'Goal: the report downloads as CSV.', state = 'OPEN', args = ['apply', 'owner/tracker', '12', '--card', hash, '--title', 'Export the report as CSV', '--label', 'area:reports', '--label', 'Bug'] } = {}) => {
    writeFileSync(join(bin, 'issue.json'), JSON.stringify({ number: 12, state, title: 'Export the report as CSV', labels: [{ name: 'cl:needs-human' }, { name: 'bug' }], body }));
    writeFileSync(join(bin, 'log'), '');
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> '${bin}/log'\ncase "$1 $2" in\n'issue view') cat '${bin}/issue.json' ;;\nesac\n`, { mode: 0o755 });
    const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    return { ...r, writes: readFileSync(join(bin, 'log'), 'utf8').split('\n').filter((line) => /^issue (comment|edit)/.test(line)) };
  };
  const read = run({ args: ['card', 'owner/tracker', '12'] });
  assert.deepEqual([read.status, JSON.parse(read.stdout).hash, read.writes], [0, hash, []]);
  const card = run();
  assert.equal(card.status, 0, card.stderr);
  assert.deepEqual(JSON.parse(card.stdout), { hash, labels: ['bug', 'cl:ready-for-agent', 'area:reports'] });
  assert.deepEqual(card.writes, [`issue comment 12 -R owner/tracker --body Approved card: sha256 ${hash}`, 'issue edit 12 -R owner/tracker --remove-label cl:needs-human --add-label cl:ready-for-agent --add-label area:reports']);
  // An edit after the owner read the card: the OK names the old text's hash.
  for (const refused of [run({ body: 'Goal: the report downloads as CSV and XLSX.' }), run({ args: ['apply', 'owner/tracker', '12', '--card'] }), run({ args: ['apply', 'owner/tracker', '12', '--card', hash] }), run({ args: ['apply', 'owner/tracker', '12', '--card', hash, '--title', 'Export the report as PDF'] }), run({ args: ['apply', 'owner/tracker', '12', '--card', hash, '--title', 'Export the report as CSV', '--label', 'CL:Deferred'] }), run({ args: ['apply', 'owner/tracker', '12', '--label', 'area:reports'] }), run({ body: FILLED }), run({ body: 'Which export format?\n\nIssue: owner/tracker#7' }), run({ state: 'CLOSED' })]) assert.deepEqual([refused.status, refused.writes], [2, []]);
});

test('approval: the command line refuses a file outside the run folder with exit 2', () => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  mkdirSync(join(dir, '.cedarloom/runs/r1'), { recursive: true });
  writeFileSync(join(dir, 'filled.md'), FILLED);
  symlinkSync(join(dir, 'filled.md'), join(dir, '.cedarloom/runs/r1/link.md'));
  const status = (cwd, file) => spawnSync(process.execPath, [script, file], { cwd, encoding: 'utf8' }).status;
  const refused = spawnSync(process.execPath, [script, '.cedarloom/runs/../../filled.md'], { cwd: dir, encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.equal(refused.stderr.trim().split('\n').length, 1);
  assert.equal(status(dir, '.cedarloom/runs/r1/link.md'), 2);
  // A linked .cedarloom or runs folder leads out of the project, so even a filled approval under it is refused.
  const out = mkdtempSync(join(tmpdir(), 'cl-approval-out-'));
  mkdirSync(join(out, 'runs/r1'), { recursive: true });
  writeFileSync(join(out, 'runs/r1/filled.md'), FILLED);
  const linkedDot = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  symlinkSync(out, join(linkedDot, '.cedarloom'));
  assert.equal(status(linkedDot, '.cedarloom/runs/r1/filled.md'), 2);
  const linkedRuns = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  mkdirSync(join(linkedRuns, '.cedarloom'));
  symlinkSync(join(out, 'runs'), join(linkedRuns, '.cedarloom/runs'));
  assert.equal(status(linkedRuns, '.cedarloom/runs/r1/filled.md'), 2);
});

// A global excludes file that ignores .cedarloom/ would keep the folders out of git before the script does.
const gitInit = (repo) => { execFileSync('git', ['init', '-q'], { cwd: repo }); execFileSync('git', ['config', 'core.excludesFile', devNull], { cwd: repo }); };

test('approval: without a private tracker, the question goes into the local queue, and the coordinator reads its answer there', () => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  // The working folder of the coordinator can be a subfolder of a repository.
  const repo = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  gitInit(repo);
  const dir = join(repo, 'work');
  mkdirSync(join(dir, '.cedarloom/runs/r1'), { recursive: true });
  writeFileSync(join(dir, '.cedarloom/runs/r1/filled.md'), FILLED);
  writeFileSync(join(dir, '.cedarloom/runs/r1/no-cost.md'), NO_COST);
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' });
  const queue = () => { const r = run('queue'); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
  assert.deepEqual(queue(), []);
  // Checked as an issue body: an approval that lacks a row is not filed.
  const lacking = run('file', '.cedarloom/runs/r1/no-cost.md', 'acme/project', '--queue');
  assert.equal(lacking.status, 1);
  assert.match(lacking.stderr, /\bCost\b/);
  for (const n of [1, 2]) assert.deepEqual(JSON.parse(run('file', '.cedarloom/runs/r1/filled.md', 'acme/project', '--queue').stdout), { file: `project-${n}.md` });
  assert.equal(run('file', '.cedarloom/runs/r1/filled.md', '../project', '--queue').status, 2);
  const filed = readFileSync(join(dir, '.cedarloom/questions/project-1.md'), 'utf8');
  assert.equal(filed, `Status: open\n\n${FILLED}`);
  // Kept out of git, as the run folder is.
  assert.equal(spawnSync('git', ['check-ignore', '-q', '.cedarloom/questions/project-1.md'], { cwd: dir }).status, 0);
  assert.deepEqual(queue(), [{ file: 'project-1.md', status: 'open' }, { file: 'project-2.md', status: 'open' }]);
  // What /cl-workflow:away off writes for an answer and a defer.
  writeFileSync(join(dir, '.cedarloom/questions/project-1.md'), `${filed.replace('Status: open', 'Status: answered')}\nOwner answer (2026-11-15): b. Hold it for now.\n`);
  // A question that holds back a work issue names it on its Issue line.
  writeFileSync(join(dir, '.cedarloom/questions/project-2.md'), `${filed.replace('Status: open', 'Status: deferred')}\nIssue: acme/app#7\nDeferred by the owner on 2026-11-15.\n`);
  assert.deepEqual(queue(), [{ file: 'project-1.md', status: 'answered', option: 'b', text: 'Hold it for now.', at: '2026-11-15', held: true }, { file: 'project-2.md', status: 'deferred', issues: ['acme/app#7'] }]);
  // A file answered without an answer line is an error, never "no answer yet", and holds back no other answer.
  writeFileSync(join(dir, '.cedarloom/questions/project-2.md'), `Status: answered\n\n${FILLED}`);
  assert.deepEqual(queue()[1], { file: 'project-2.md', error: 'answered, but no Owner answer line' });
  assert.equal(queue()[0].option, 'b');
  // The option by its row's text, as the question tool offered it, releases what the question holds back.
  writeFileSync(join(dir, '.cedarloom/questions/project-1.md'), `${filed.replace('Status: open', 'Status: answered')}\nOwner answer (2026-11-15): Stream the export.\n`);
  assert.equal(queue()[0].held, false);
});

test('approval: a tracked question file adds no second exclude line', () => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const repo = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  gitInit(repo);
  mkdirSync(join(repo, '.cedarloom/runs/r1'), { recursive: true });
  writeFileSync(join(repo, '.cedarloom/runs/r1/filled.md'), FILLED);
  const file = () => spawnSync(process.execPath, [script, 'file', '.cedarloom/runs/r1/filled.md', 'acme/project', '--queue'], { cwd: repo, encoding: 'utf8' });
  assert.equal(file().status, 0);
  // A merged pull request can bring a file into the queue folder.
  execFileSync('git', ['add', '--force', '--', '.cedarloom/questions/project-1.md'], { cwd: repo });
  const r = file();
  assert.equal(r.status, 0, r.stderr);
  const lines = readFileSync(join(repo, '.git/info/exclude'), 'utf8').split('\n').filter((line) => line.includes('questions'));
  assert.deepEqual(lines, ['/.cedarloom/questions/']);
});

test('approval: a .gitignore that re-includes the queue folder files no question', () => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const repo = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  gitInit(repo);
  mkdirSync(join(repo, '.cedarloom/runs/r1'), { recursive: true });
  writeFileSync(join(repo, '.cedarloom/runs/r1/filled.md'), FILLED);
  writeFileSync(join(repo, '.gitignore'), '!/.cedarloom/questions/\n');
  const r = spawnSync(process.execPath, [script, 'file', '.cedarloom/runs/r1/filled.md', 'acme/project', '--queue'], { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.deepEqual(readdirSync(join(repo, '.cedarloom/questions')), []);
});

test('approval: a fatal git error in a repository files no question', () => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const repo = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  gitInit(repo);
  mkdirSync(join(repo, '.cedarloom/runs/r1'), { recursive: true });
  writeFileSync(join(repo, '.cedarloom/runs/r1/filled.md'), FILLED);
  // git exits 128 on a config it cannot parse, as it does outside a repository.
  appendFileSync(join(repo, '.git/config'), '[core\n');
  const r = spawnSync(process.execPath, [script, 'file', '.cedarloom/runs/r1/filled.md', 'acme/project', '--queue'], { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.equal(existsSync(join(repo, '.cedarloom/questions/project-1.md')), false);
});

test('approval: a question file that git tracks is no answer, only an untracked local one is', () => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const repo = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  gitInit(repo);
  const dir = join(repo, '.cedarloom/questions');
  mkdirSync(dir, { recursive: true });
  const answered = `Status: answered\n\n${FILLED}\nOwner answer (2026-11-15): a. Go.\n`;
  for (const n of [1, 2, 3]) writeFileSync(join(dir, `project-${n}.md`), answered);
  // A merged pull request can bring a file into the queue folder.
  execFileSync('git', ['add', '--force', '--', '.cedarloom/questions/project-1.md'], { cwd: repo });
  // A tracked link to an untracked answer leaves that answer the owner's.
  symlinkSync('.cedarloom/questions/project-2.md', join(repo, 'link.md'));
  execFileSync('git', ['add', '--', 'link.md'], { cwd: repo });
  const r = spawnSync(process.execPath, [script, 'queue'], { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [
    { file: 'project-1.md', error: 'is tracked by git: a question counts only as an untracked local file' },
    { file: 'project-2.md', status: 'answered', option: 'a', text: 'Go.', at: '2026-11-15', held: false },
    { file: 'project-3.md', status: 'answered', option: 'a', text: 'Go.', at: '2026-11-15', held: false },
  ]);
});

test('approval: a tracked question file under a name the file system folds into the queue folder is no answer', (t) => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const repo = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  gitInit(repo);
  const dir = join(repo, '.cedarloom/questions');
  mkdirSync(dir, { recursive: true });
  // Spellings that macOS opens as .cedarloom/questions: another case, ſ (U+017F) for s, ﬆ (U+FB06) for st.
  const folded = ['.CedarLoom/Questions', '.cedarloom/queſtions', '.cedarloom/queﬆions'];
  if (!folded.every((folder) => existsSync(join(repo, folder)))) return t.skip('the file system keeps these names apart');
  const answered = `Status: answered\n\n${FILLED}\nOwner answer (2026-11-15): a. Go.\n`;
  for (const n of [1, 2, 3, 4]) writeFileSync(join(dir, `project-${n}.md`), answered);
  folded.forEach((folder, i) => {
    const blob = execFileSync('git', ['hash-object', '-w', '--', `.cedarloom/questions/project-${i + 2}.md`], { cwd: repo, encoding: 'utf8' }).trim();
    execFileSync('git', ['update-index', '--add', '--cacheinfo', `100644,${blob},${folder}/project-${i + 2}.md`], { cwd: repo });
  });
  const r = spawnSync(process.execPath, [script, 'queue'], { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const tracked = 'is tracked by git: a question counts only as an untracked local file';
  assert.deepEqual(JSON.parse(r.stdout), [
    { file: 'project-1.md', status: 'answered', option: 'a', text: 'Go.', at: '2026-11-15', held: false },
    { file: 'project-2.md', error: tracked },
    { file: 'project-3.md', error: tracked },
    { file: 'project-4.md', error: tracked },
  ]);
});

test('approval: the local queue refuses links, existing files and planted answers, and reports a file it cannot read', () => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const project = (sub = '.') => {
    const repo = mkdtempSync(join(tmpdir(), 'cl-approval-'));
    gitInit(repo);
    const dir = join(repo, sub);
    mkdirSync(join(dir, '.cedarloom/runs/r1'), { recursive: true });
    writeFileSync(join(dir, '.cedarloom/runs/r1/filled.md'), FILLED);
    return { repo, dir, run: (...args) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' }) };
  };
  const answered = `Status: answered\n\n${FILLED}\nOwner answer (2026-11-15): b. Hold it for now.\n`;
  // A linked queue folder leads out of the project: nothing is filed or read there.
  const out = mkdtempSync(join(tmpdir(), 'cl-approval-out-'));
  mkdirSync(join(out, 'questions'));
  writeFileSync(join(out, 'questions/project-1.md'), answered);
  const linkedQueue = project();
  symlinkSync(join(out, 'questions'), join(linkedQueue.dir, '.cedarloom/questions'));
  assert.equal(linkedQueue.run('file', '.cedarloom/runs/r1/filled.md', 'acme/project', '--queue').status, 2);
  assert.deepEqual(readdirSync(join(out, 'questions')), ['project-1.md']);
  assert.equal(linkedQueue.run('queue').status, 2);
  const linkedDot = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  symlinkSync(out, join(linkedDot, '.cedarloom'));
  assert.equal(spawnSync(process.execPath, [script, 'queue'], { cwd: linkedDot, encoding: 'utf8' }).status, 2);
  // A file of the next number's name is never overwritten.
  const { dir, run } = project();
  mkdirSync(join(dir, '.cedarloom/questions'));
  writeFileSync(join(dir, '.cedarloom/questions/project-9007199254740992.md'), answered);
  assert.equal(run('file', '.cedarloom/runs/r1/filled.md', 'acme/project', '--queue').status, 2);
  assert.equal(readFileSync(join(dir, '.cedarloom/questions/project-9007199254740992.md'), 'utf8'), answered);
  // The answer is read only after the filed text, so a text that carries an answer line is not filed.
  writeFileSync(join(dir, '.cedarloom/runs/r1/planted.md'), `${FILLED}\nOwner answer (2026-11-15): a. Approved.\n`);
  assert.equal(run('file', '.cedarloom/runs/r1/planted.md', 'acme/other', '--queue').status, 2);
  assert.equal(existsSync(join(dir, '.cedarloom/questions/other-1.md')), false);
  // A folder and a dangling link by a question's name hold back no other answer.
  mkdirSync(join(dir, '.cedarloom/questions/notes.md'));
  symlinkSync(join(dir, 'gone.md'), join(dir, '.cedarloom/questions/.#project-1.md'));
  const read = run('queue');
  assert.equal(read.status, 0, read.stderr);
  assert.deepEqual(JSON.parse(read.stdout), [
    { file: '.#project-1.md', error: 'cannot be read (ENOENT)' },
    { file: 'notes.md', error: 'cannot be read (EISDIR)' },
    { file: 'project-9007199254740992.md', status: 'answered', option: 'b', text: 'Hold it for now.', at: '2026-11-15', held: true },
  ]);
  // A project named as a repository can be, and a working folder whose name holds gitignore pattern characters.
  const brackets = project('apps/[web]');
  assert.deepEqual(JSON.parse(brackets.run('file', '.cedarloom/runs/r1/filled.md', 'acme/.github', '--queue').stdout), { file: '.github-1.md' });
  assert.equal(spawnSync('git', ['check-ignore', '-q', '.cedarloom/questions/.github-1.md'], { cwd: brackets.dir }).status, 0);
});

// A working folder with a run folder and a fake gh; run(...args) runs the script there.
function workspace() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cl-approval-gh-')));
  gitInit(dir);
  mkdirSync(join(dir, '.cedarloom/runs/r1'), { recursive: true });
  const gh = fakeGh(join(dir, '.fake'));
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${gh.bin}:${process.env.PATH}` } });
  return { dir, gh, run };
}
const HEAD_A = 'a'.repeat(40);
const HEAD_B = 'b'.repeat(40);
const ON = [['repo', 'view', 'acme/app', '--json', 'hasIssuesEnabled'], '{"hasIssuesEnabled":true}'];
const USER = [['api', 'user', '--jq', '.login'], 'coordinator\n'];
const LIST = ['api', '--paginate', '--slurp', 'repos/acme/app/issues?state=all&creator=coordinator&per_page=100'];

test('approval: find lists the own issues and local questions on that gate and subject, a local question only for the same head', () => {
  const { dir, gh, run } = workspace();
  const body = (what, head = HEAD_A) => `${what}\n\nHead: ${head}\n\n${FILLED.split('\n').slice(1).join('\n')}`;
  gh.answer([ON, USER, [LIST, JSON.stringify([[
    { number: 40, state: 'closed', body: body('What: merge acme/app#31: merge the token change.') },
    { number: 41, state: 'open', body: body('What: merge acme/app#311: merge the export.') },
    { number: 42, state: 'open', body: body('What: design acme/app#31: the token change.') },
    { number: 43, state: 'open', body: `<!--\n${body('What: merge acme/app#31: hidden.')}\n-->` },
    { number: 44, state: 'open', body: body('What: merge acme/app#31: a pull request.'), pull_request: {} },
    { number: 45, state: 'open', body: null },
  ]])]]);
  mkdirSync(join(dir, '.cedarloom/questions'));
  writeFileSync(join(dir, '.cedarloom/questions/app-1.md'), `Status: open\n\n${body('What: Merge Acme/App#31: merge the token change.')}`);
  const found = (...args) => { const r = run('find', 'acme/app', ...args); return [r.status, JSON.parse(r.stdout || 'null')]; };
  assert.deepEqual(found('merge', 'acme/app#31', HEAD_A), [0, [
    { file: 'app-1.md', status: 'open', what: 'Merge Acme/App#31: merge the token change.' },
    { issue: 40, state: 'CLOSED', what: 'merge acme/app#31: merge the token change.' },
  ]]);
  // A later head files a new local question, and adds a comment to the issue.
  assert.deepEqual(found('merge', 'acme/app#31', HEAD_B)[1].map((f) => f.issue ?? f.file), [40]);
  assert.deepEqual(found('owner-only', 'acme/app#31'), [1, []]);
  gh.answer([[ON[0], '{"hasIssuesEnabled":false}']]);
  assert.deepEqual(found('merge', 'acme/app#31')[1].map((f) => f.issue ?? f.file), ['app-1.md']);
  // A matching question that is no question record is an error, as the queue reads it.
  writeFileSync(join(dir, '.cedarloom/questions/app-2.md'), `Status: answered\n\n${body('What: merge acme/app#31: merge the token change.')}`);
  gh.answer([ON, USER, [LIST, '[]']]);
  assert.equal(run('find', 'acme/app', 'merge', 'acme/app#31').status, 2);
});

test('approval: find reads every page of the own issues, and a page it cannot read files nothing', () => {
  const { gh, run } = workspace();
  const pages = Array.from({ length: 11 }, (_, p) => Array.from({ length: 100 }, (_, i) => ({ number: 1200 - p * 100 - i, state: 'open', body: 'What: other' })));
  pages[10][99] = { number: 101, state: 'closed', body: `What: merge acme/app#31: merge the token change.\n\n${FILLED.split('\n').slice(1).join('\n')}` };
  gh.answer([ON, USER, [LIST, JSON.stringify(pages)]]);
  const found = run('find', 'acme/app', 'merge', 'acme/app#31');
  assert.equal(found.status, 0, found.stderr);
  assert.deepEqual(JSON.parse(found.stdout), [{ issue: 101, state: 'CLOSED', what: 'merge acme/app#31: merge the token change.' }]);
  gh.answer([ON, USER, [LIST, '', 1]]);
  assert.equal(run('find', 'acme/app', 'merge', 'acme/app#31').status, 2);
});

test('approval: file creates the checked approval as an issue with cl:needs-human while the repository has issues on, else queues it', () => {
  const { dir, gh, run } = workspace();
  writeFileSync(join(dir, '.cedarloom/runs/r1/filled.md'), FILLED);
  writeFileSync(join(dir, '.cedarloom/runs/r1/no-cost.md'), NO_COST);
  const create = ['issue', 'create', '-R', 'acme/app', '--title', 'Merge acme/app#31', '--body', `${FILLED.trimEnd()}\n\n<!-- cedarloom: agent -->`, '--label', 'cl:needs-human'];
  gh.answer([[['repo', 'view', 'acme/app', '--json', 'visibility,hasIssuesEnabled'], '{"visibility":"PRIVATE","hasIssuesEnabled":true}'], [create, 'https://github.com/acme/app/issues/40\n']]);
  const filed = run('file', '.cedarloom/runs/r1/filled.md', 'acme/app', '--title', 'Merge acme/app#31');
  assert.equal(filed.status, 0, filed.stderr);
  assert.deepEqual(JSON.parse(filed.stdout), { issue: 40, url: 'https://github.com/acme/app/issues/40', visibility: 'PRIVATE' });
  assert.deepEqual(gh.calls().at(-1).args, create);
  // Nothing reaches gh for an approval that lacks a part or a title it cannot take.
  const before = gh.calls().length;
  assert.equal(run('file', '.cedarloom/runs/r1/no-cost.md', 'acme/app', '--title', 'Merge acme/app#31').status, 1);
  for (const title of [[], ['--title', '-x'], ['--title', 'a\nb']]) assert.equal(run('file', '.cedarloom/runs/r1/filled.md', 'acme/app', ...title).status, 2);
  assert.equal(gh.calls().length, before);
  gh.answer([[['repo', 'view', 'acme/app', '--json', 'visibility,hasIssuesEnabled'], '{"visibility":"PUBLIC","hasIssuesEnabled":false}']]);
  assert.deepEqual(JSON.parse(run('file', '.cedarloom/runs/r1/filled.md', 'acme/app', '--title', 'Merge acme/app#31').stdout), { file: 'app-1.md', reason: 'issues are off' });
});

test('approval: head posts one Head comment with the note and asks the owner again only once the pull request moved past the head the approval named', () => {
  const { dir, gh, run } = workspace();
  writeFileSync(join(dir, '.cedarloom/runs/r1/note.md'), 'The fix for the review finding changes no row.\n');
  writeFileSync(join(dir, '.cedarloom/runs/r1/no-cost.md'), NO_COST.replace('design acme/app#12:', 'merge acme/app#31:'));
  writeFileSync(join(dir, '.cedarloom/runs/r1/other.md'), FILLED);
  writeFileSync(join(dir, '.cedarloom/runs/r1/empty.md'), '');
  const filedBody = (head) => FILLED.replace(WHAT, `What: merge acme/app#31: merge the streamed export.\n\nHead: ${head}`);
  writeFileSync(join(dir, '.cedarloom/runs/r1/body.md'), filedBody(HEAD_A));
  writeFileSync(join(dir, '.cedarloom/runs/r1/later.md'), filedBody(HEAD_B));
  const view = ['issue', 'view', '40', '-R', 'acme/app', '--json', 'labels,comments,author,body'];
  const comment = join(dir, `.cedarloom/runs/r1/head-40-${HEAD_B}.md`);
  const answers = (comments, head) => [
    [view, JSON.stringify({ labels: [], author: { login: 'coordinator' }, body: `What: merge acme/app#31: merge it.\n\nHead: ${HEAD_A}\n`, comments })],
    [['pr', 'view', '31', '-R', 'acme/app', '--json', 'headRefOid'], JSON.stringify({ headRefOid: head })],
    [['api', 'repos/acme/app/collaborators/other/permission'], '{"permission":"read"}'],
    [['issue', 'edit', '40', '-R', 'acme/app', '--add-label', 'cl:needs-human'], ''],
    [['issue', 'edit', '40', '-R', 'acme/app', '--body', `${filedBody(HEAD_A).trimEnd()}\n\n<!-- cedarloom: agent -->`], ''],
    [['issue', 'comment', '40', '-R', 'acme/app', '--body-file', comment], ''],
  ];
  const head = (...args) => { const r = run('head', 'acme/app', '40', '31', ...args); return [r.status, JSON.parse(r.stdout || 'null')]; };
  const writes = () => gh.calls().map((c) => c.args.slice(0, 2).join(' ')).filter((c) => c !== 'issue view' && c !== 'pr view' && c !== 'api repos/acme/app/collaborators/other/permission');
  gh.answer(answers([], HEAD_A));
  assert.deepEqual(head('.cedarloom/runs/r1/note.md', '--head', HEAD_A), [0, { head: HEAD_A, named: HEAD_A, posted: false }]);
  gh.answer(answers([], HEAD_B));
  // Without a note it only tells: the answer is for an older head.
  assert.deepEqual(head(), [1, { head: HEAD_B, named: HEAD_A, posted: false }]);
  // A changed body that lacks a part, is empty or names another subject posts nothing, and neither does one without a note.
  for (const body of ['no-cost.md', 'empty.md', 'other.md']) assert.equal(run('head', 'acme/app', '40', '31', '.cedarloom/runs/r1/note.md', '--head', HEAD_B, '--body', `.cedarloom/runs/r1/${body}`).status, 2, body);
  assert.equal(run('head', 'acme/app', '40', '31', '--body', '.cedarloom/runs/r1/no-cost.md').status, 2);
  // A body naming the later head would read as named after a failed comment, so it must keep the head it was filed with.
  assert.equal(run('head', 'acme/app', '40', '31', '.cedarloom/runs/r1/note.md', '--head', HEAD_B, '--body', '.cedarloom/runs/r1/later.md').status, 2);
  // The note goes only with the head it describes: none, or one the pull request has moved past, posts nothing.
  for (const expected of [[], ['--head', HEAD_A]]) assert.equal(run('head', 'acme/app', '40', '31', '.cedarloom/runs/r1/note.md', ...expected).status, 2, expected.join(' '));
  assert.deepEqual(writes(), []);
  assert.deepEqual(head('.cedarloom/runs/r1/note.md', '--head', HEAD_B, '--body', '.cedarloom/runs/r1/body.md'), [1, { head: HEAD_B, named: HEAD_A, posted: true }]);
  assert.deepEqual(gh.calls().map((c) => c.args.slice(0, 2).concat(c.args.at(-2)).join(' ')).filter((c) => /^issue (edit|comment)/.test(c)), ['issue edit --add-label', 'issue edit --body', 'issue comment --body-file']);
  assert.equal(readFileSync(comment, 'utf8'), `Head: ${HEAD_B}\n\nThe fix for the review finding changes no row.\n\n<!-- cedarloom: agent -->`);
  // The posted comment names the head; one by a member with only the Read role names none.
  const posted = { author: { login: 'coordinator' }, authorAssociation: 'COLLABORATOR', body: `Head: ${HEAD_B}\n\nThe fix.`, createdAt: '2026-11-20T10:00:00Z' };
  gh.answer(answers([posted, { ...posted, author: { login: 'other' }, authorAssociation: 'MEMBER', body: `Head: ${HEAD_A}`, createdAt: '2026-11-21T10:00:00Z' }], HEAD_B));
  assert.deepEqual(head('.cedarloom/runs/r1/note.md', '--head', HEAD_B), [0, { head: HEAD_B, named: HEAD_B, posted: false }]);
  assert.equal(run('head', 'acme/app', '40', '31', '.cedarloom/runs/r1/note.md', '--head', HEAD_A).status, 2);
});

test('waiting: an issue whose newest owner comment is no answer line keeps the question it names open', () => {
  const comment = (body) => ({ author: { login: 'owner' }, authorAssociation: 'OWNER', body, createdAt: '2026-11-22T10:00:00Z' });
  const asked = (body) => ({ number: 3, author: { login: 'owner' }, body: 'Issue: acme/app#12\n\n| Option | Impact |\n|---|---|\n| (a) Go | x |\n| (b) Hold | y |\n', comments: [comment(body)] });
  assert.deepEqual([...waiting('acme/app', [asked('Owner answer (2026-11-22), addition: use the second option.')], [])], [12]);
  assert.deepEqual([...waiting('acme/app', [asked('Owner answer (2026-11-22): (a).')], [])], []);
});

test('approval: owner-ask writes the ask fields only for an owner verdict whose every reason the yes lifts and that then merges, whose owner-only paths all show as they are, and for a state that links its review on its own pull request', () => {
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'cl-approval-'));
  mkdirSync(join(dir, '.cedarloom/runs/r1'), { recursive: true });
  const head = 'a'.repeat(40);
  const state = { repo: 'acme/app', pr: 31, reviewedHead: head, reviewUrl: 'https://github.com/acme/app/pull/31#pullrequestreview-7', handled: { head, action: 'owner' } };
  const verdict = { next: 'owner', ownerReasons: ['owner-only', 'class'], afterOwner: 'merge', ownerOnly: ['.github/workflows/ci.yml'], risk: 'critical' };
  const ask = (s, v) => {
    writeFileSync(join(dir, 'state.json'), JSON.stringify(s));
    writeFileSync(join(dir, '.cedarloom/runs/r1/verdict.json'), JSON.stringify(v));
    const out = join(dir, '.cedarloom/runs/r1/ask-fields.json');
    rmSync(out, { force: true });
    const r = spawnSync(process.execPath, [script, 'owner-ask', join(dir, 'state.json'), '.cedarloom/runs/r1/verdict.json', '.cedarloom/runs/r1/ask-fields.json'], { cwd: dir, encoding: 'utf8' });
    return [r.status, existsSync(out)];
  };
  const refused = [
    ['an unsafe path', state, { ...verdict, ownerReasons: ['owner-only', 'unsafe-path'] }],
    ['a head left ready after the yes', state, { ...verdict, afterOwner: 'ready' }],
    ['a head that takes an update after the yes', state, { ...verdict, afterOwner: 'update' }],
    ['a verdict that is not the owner\'s', state, { ...verdict, next: 'merge', ownerReasons: [], afterOwner: null }],
    ['a state without its review URL', { ...state, reviewUrl: null }, verdict],
    ['a review link of another pull request', { ...state, reviewUrl: 'https://github.com/acme/app/pull/3#pullrequestreview-7' }, verdict],
    ['a review link of another repository', { ...state, reviewUrl: 'https://github.com/acme/other/pull/31#pullrequestreview-7' }, verdict],
    ['a link to the pull request, not a review', { ...state, reviewUrl: 'https://github.com/acme/app/pull/31' }, verdict],
    ['more owner-only paths than an ask shows', state, { ...verdict, ownerOnly: Array.from({ length: 21 }, (_, i) => `.github/workflows/w${i}.yml`) }],
    ['a format character in an owner-only path', state, { ...verdict, ownerOnly: ['.github/workflows/‮lmy.ic'] }],
  ];

  const results = refused.map(([name, s, v]) => [name, ...ask(s, v)]);

  assert.deepEqual(ask(state, verdict), [0, true]);
  assert.deepEqual(ask({ ...state, reviewUrl: 'https://github.com/acme/app/pull/31#issuecomment-9' }, verdict), [0, true]);
  assert.deepEqual(results, refused.map(([name]) => [name, 1, false]));
});

test('approval: the owner ask for a critical head, which no bot approval covers, states its review with confidence medium; a head below critical with high', () => {
  const head = 'a'.repeat(40);
  const state = { repo: 'acme/app', pr: 31, reviewedHead: head, reviewUrl: 'https://github.com/acme/app/pull/31#issuecomment-9', handled: { head, action: 'owner' } };
  const verdict = { next: 'owner', ownerReasons: ['owner-only'], afterOwner: 'merge', ownerOnly: ['AGENTS.md'] };

  const confidence = ['critical', 'elevated'].map((risk) => ownerAsk(state, { ...verdict, risk }).confidence);

  assert.deepEqual(confidence, ['medium', 'high']);
});

const ADD = 'What: repositories acme/newapp: add acme/newapp to the project app.';

// A project home with repositories.json (list, or none for null) and the queue question app-1.md, and a gh that logs its calls and,
// for repo clone, makes the folder it names, then fails while the home holds no-clone. run(file) runs the repository mode there.
function projectHome({ list = '["acme/app"]', what = ADD, status = 'answered', option = 'a' } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'cl-approval-home-')));
  const bin = realpathSync(mkdtempSync(join(tmpdir(), 'cl-approval-bin-')));
  const log = join(bin, 'calls.jsonl');
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { appendFileSync, existsSync, mkdirSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: process.cwd(), args }) + '\\n');
if (args[0] !== 'repo' || args[1] !== 'clone') process.exit(1);
mkdirSync(args[3] + '/.git', { recursive: true });
process.exit(existsSync(${JSON.stringify(join(home, 'no-clone'))}) ? 1 : 0);
`, { mode: 0o755 });
  if (list !== null) writeFileSync(join(home, 'repositories.json'), list);
  mkdirSync(join(home, '.cedarloom/questions'), { recursive: true });
  writeFileSync(join(home, '.cedarloom/questions/app-1.md'), `Status: ${status}\n\n${swap(WHAT, what)}${status === 'answered' ? `\nOwner answer (2026-12-04): ${option}.\n` : ''}`);
  const script = fileURLToPath(new URL(`${SKILL}approval.mjs`, import.meta.url));
  const run = (file = 'app-1.md') => spawnSync(process.execPath, [script, 'repository', file], { cwd: home, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
  return { home, run, calls };
}

test('approval: repository clones the repository an approving answer names into the project home, then lists it', () => {
  const { home, run, calls } = projectHome();

  const added = run();

  assert.equal(added.status, 0, added.stderr);
  assert.deepEqual(JSON.parse(added.stdout), { repo: 'acme/newapp', clone: join(home, 'newapp') });
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'repositories.json'), 'utf8')), ['acme/app', 'acme/newapp']);
  assert.ok(existsSync(join(home, 'newapp/.git')));
  const [{ cwd, args }] = calls();
  assert.equal(cwd, home);
  assert.deepEqual([...args.slice(0, 3), ...args.slice(4)], ['repo', 'clone', 'acme/newapp', '--no-upstream']);
  // A temporary folder in the home, renamed into place: a cut clone never stands at the clone's path.
  assert.match(args[3], new RegExp(`^${home}/\\.[^/]+/newapp$`));
  assert.deepEqual(readdirSync(home).sort(), ['.cedarloom', 'newapp', 'repositories.json']);
});

test('approval: repository adds nothing and clones nothing for an open, held or other question, a name the home has or reserves, a failed clone or no list', () => {
  const refused = [
    ['an open question', { status: 'open' }],
    ['a deferred question', { status: 'deferred' }],
    ['a Hold answer', { option: 'b' }],
    ['another gate', { what: 'What: merge acme/newapp: add acme/newapp to the project app.' }],
    ['an issue as the subject', { what: 'What: repositories acme/newapp#3: add acme/newapp to the project app.' }],
    ['another owner', { what: 'What: repositories other/newapp: add other/newapp to the project app.' }],
    ['a listed name of another owner', { list: '["acme/app", "zed/NewApp"]' }],
    ['the listed repository again', { list: '["acme/app", "acme/newapp"]' }],
    ['a folder of the home with that name', {}, (home) => mkdirSync(join(home, 'NEWAPP'))],
    ['a file of the home with that name', {}, (home) => writeFileSync(join(home, 'NewApp'), '')],
    ...['clones', 'checkouts', 'results', 'Prompts', 'STATE', '.cedarloom', '.Claude', '.vscode', '.devcontainer'].map((name) => [`the reserved name ${name}`, { what: `What: repositories acme/${name}: add acme/${name} to the project app.` }]),
    ['a failed clone', {}, (home) => writeFileSync(join(home, 'no-clone'), '')],
    ['no repositories.json', { list: null }],
    ['a repositories.json that is no JSON', { list: '["acme/app"' }],
    ['a repositories.json that is no list', { list: '{"repo":"acme/app"}' }],
    ['an empty repositories.json', { list: '[]' }],
    ['a repositories.json entry that is no owner/repo', { list: '["acme/app", "acme"]' }],
    ['a question given as a path', {}, () => {}, '.cedarloom/questions/app-1.md'],
    ['no such question', {}, () => {}, 'app-2.md'],
  ];

  const results = refused.map(([name, fields, prepare = () => {}, file]) => {
    const { home, run } = projectHome(fields);
    prepare(home);
    const list = existsSync(join(home, 'repositories.json')) ? readFileSync(join(home, 'repositories.json'), 'utf8') : null;
    const before = readdirSync(home).sort();
    const r = run(file);
    return [name, r.status, list === (existsSync(join(home, 'repositories.json')) ? readFileSync(join(home, 'repositories.json'), 'utf8') : null), JSON.stringify(readdirSync(home).sort()) === JSON.stringify(before)];
  });

  assert.deepEqual(results, refused.map(([name]) => [name, 2, true, true]));
});

test('approval: repository run again after the add changes nothing and succeeds', () => {
  const { home, run } = projectHome();
  assert.equal(run().status, 0);

  const again = run();

  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(JSON.parse(again.stdout), { repo: 'acme/newapp', clone: join(home, 'newapp') });
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'repositories.json'), 'utf8')), ['acme/app', 'acme/newapp']);
  assert.deepEqual(readdirSync(home).sort(), ['.cedarloom', 'newapp', 'repositories.json']);
});
