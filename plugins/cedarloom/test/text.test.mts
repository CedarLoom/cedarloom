import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeRisk } from '@cedarloom/config/grade';
import { doneLines, goal } from '@cedarloom/shared/issue-text';
import { check as lint, fill, fillTemplate, redFirst, template } from '../skills/workflow/scripts/text.mts';

const problems = (kind: string, values: Parameters<typeof fill>[1]) => fill(kind, values).problems;
const check = (text: string, template?: string) => lint(text, template).problems;
// The five merge risk lines a pull request needs (grade.mts).
const MERGE = ['Alignment: low - it builds what the issue asks.', 'Impact: low - one theme file.', 'Verification: low - the theme test covers it.', 'Door: two-way - a revert undoes it.', 'Error detection: low - the theme test fails on a wrong color.'];

test('check reports an outside-host image embed in a body, not an attachment image or one in code', () => {
  assert.deepEqual(check('A chart: ![c](https://example.com/c.png)'), ['an image embed from an outside host: ![c](https://example.com/c.png) (make it a link)']);
  assert.deepEqual(check('| a |\n| - |\n| <img src="https://example.com/a.png"> |'), ['an image embed from an outside host: <img src="https://example.com/a.png"> (make it a link)']);
  assert.deepEqual(check('![a](https://example.com/x (t))'), ['an image embed from an outside host: ![a](https://example.com/x (t)) (make it a link)']);
  assert.deepEqual(check('![s](https://github.com/user-attachments/assets/1) and `![c](https://example.com/c.png)`\n\n```html\n<img src="https://example.com/b.svg">\n```'), []);
});

test('fill writes a comment with only the parts given, and the agent line when asked', () => {
  assert.deepEqual(fill('comment', { summary: 'The fix landed.', points: ['The retry now covers empty bodies.'], next: 'The owner reruns the refresh.' }), {
    text: 'The fix landed.\n\n- The retry now covers empty bodies.\n\n**Next:** The owner reruns the refresh.\n',
    problems: [],
    warnings: [],
  });
  assert.equal(fill('comment', { summary: 'Blocked: a hook refused the push.', agent: 'yes' }).text, 'Blocked: a hook refused the push.\n\n<!-- cedarloom: agent -->\n');
});

test('fill numbers the review items', () => {
  const review = fill('review', { summary: 'Review of abc1234: one finding.', items: [{ label: 'Important', finding: 'Lock released early', where: 'a.mjs:12', text: 'Fixed in def5678.' }] });
  assert.equal(review.text, 'Review of abc1234: one finding.\n\n1. **Important: Lock released early** (a.mjs:12) Fixed in def5678.\n');
});

test('fill puts a Before / After table with screenshots in the Summary of a pull request', () => {
  const views = ['Login', 'Settings page'];
  const changes = views.map((view) => { const file = view.toLowerCase().replace(' ', '-'); return { before: `![${view} before](./${file}-before.png)`, after: `![${view} after](./${file}-after.png)` }; });
  const base = { summary: 'The theme changes.', closes: ['none'], risk: 'Low.', merge: MERGE };
  const pr = fill('pr', { ...base, changes });
  assert.deepEqual(pr.problems, []);
  assert.ok(pr.text!.includes('## Summary\n\nThe theme changes.\n\n| Before | After |\n| --- | --- |\n| ![Login before](./login-before.png) | ![Login after](./login-after.png) |\n| ![Settings page before](./settings-page-before.png) | ![Settings page after](./settings-page-after.png) |\n\n## Linked issue'));
  assert.ok(fill('pr', base).text!.includes('The theme changes.\n\nNo user-visible change\n\n## Linked issue'));
  const escaped = fill('pr', { ...base, changes: [{ before: 'Ran `C:\\tools\\a.exe` or a|b', after: 'Typed c\\|d' }] });
  assert.ok(escaped.text!.includes('| Ran `C:\\tools\\a.exe` or a\\|b | Typed c\\\\\\|d |'));
  const span = fill('pr', { ...base, changes: [{ before: 'Code `a\\|b` and ``x|y` z``', after: 'Open `a|b' }] });
  assert.ok(span.text!.includes('| Code `a\\\\|b` and ``x\\|y` z`` | Open `a\\|b |'));
});

test('fill refuses missing, unknown and too many fields', () => {
  assert.deepEqual(problems('comment', { points: ['One.'], extra: 'x' }), ['extra: unknown field', 'summary: missing']);
  assert.deepEqual(problems('goal', { summary: 'Ship it.', done: ['Check: `true`'], size: 'XL' }), ['size: one of S, M, L']);
});

test('goal fields: no approach, a Goal of at most 40 words, 1 to 8 done items with a command check, at most 200 words', () => {
  const done = 'The tests pass. Check: `node --test plugins/cedarloom/test/text.test.mts`';
  const goal = { summary: `${'word '.repeat(39)}\`a long command span\`.`, done: [done], size: 'S' };
  assert.deepEqual(problems('goal', goal), []);
  assert.deepEqual(problems('goal', { ...goal, approach: ['Edit the file.'] }), ['approach: unknown field']);
  assert.deepEqual(problems('goal', { ...goal, summary: `${'word '.repeat(41).trim()}.` }), ['summary: 41 words, over 40']);
  assert.deepEqual(problems('goal', { ...goal, done: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `Step ${n} works. Check: \`test ${n}\``) }), ['done: 9 items, not 1 to 8']);
  assert.deepEqual(problems('goal', { ...goal, done: ['The tests pass.', done] }), ['done[0]: no Check: with the command in a code span']);
  const long = { ...goal, why: `${'why '.repeat(59)}now.`, done: [1, 2, 3, 4].map((n) => `${'item '.repeat(35)}${n}. Check: \`test ${n}\``) };
  assert.deepEqual(problems('goal', long), ['body: 258 words, over 200']);
});

test('lint checks no sentence lengths or sentence counts, only the word caps of fields', () => {
  const root = mkdtempSync(join(tmpdir(), 'text-sentences-'));
  const file = join(root, 'body.md');
  writeFileSync(file, `${'word '.repeat(40).trim()}.\n`);
  const out = execFileSync(process.execPath, [fileURLToPath(new URL('../skills/workflow/scripts/text.mts', import.meta.url)), 'check', file], { encoding: 'utf8' });
  rmSync(root, { recursive: true });
  assert.equal(out, '');
  assert.deepEqual(problems('comment', { summary: 'One. Two. Three. Four.' }), []);
  assert.deepEqual(problems('bug', { summary: 'It fails.', impact: 'All users.', steps: [`${'Click '.repeat(21).trim()}.`], expected: 'It works.', actual: 'It fails.', evidence: ['The log.'] }), ['steps[0]: 21 words, over 20']);
});

test('lint refuses AI attribution, em dashes, emojis and emoticons', () => {
  assert.deepEqual(check('Co-authored-by: Claude <noreply@anthropic.com>'), ['paragraph 1: AI attribution']);
  assert.deepEqual(check('Generated with Claude Code.'), ['paragraph 1: AI attribution']);
  assert.deepEqual(check('It works \u2014 mostly.'), ['paragraph 1: an em dash (use a comma, colon, parentheses or two sentences)']);
  assert.deepEqual(check('Done \u{1F680}'), ['paragraph 1: an emoji or emoticon']);
  assert.deepEqual(check('Done :)'), ['paragraph 1: an emoji or emoticon']);
  assert.deepEqual(check('The plugin runs in Claude Code.'), []);
});

test('lint refuses a #number without its repository, outside code', () => {
  assert.deepEqual(check('Fixed in #406 and directory#111.'), [
    'paragraph 1: #406 names no repository (write owner/repo#number or a URL)',
    'paragraph 1: directory#111 names no repository (write owner/repo#number or a URL)',
  ]);
  assert.deepEqual(check('Fixed in #406.', 'Fixed in #406.'), []);
  assert.deepEqual(check('#406 is fixed.\n\n## Summary'), ['paragraph 1: #406 names no repository (write owner/repo#number or a URL)']);
  assert.deepEqual(check('Fixed in CedarLoom/cedarloom#406, see `#1` and https://github.com/a/b/pull/2#issuecomment-3.'), []);
});

test('lint refuses a sentence said twice word for word, and only warns on two that share most words', () => {
  assert.deepEqual(lint('The worker clones the repository into the checkouts folder of the bot home.\n\nthe worker  clones the repository into the checkouts folder of the bot home'), {
    problems: ['paragraph 2: says again what paragraph 1 says: "the worker clones the repository into the checkouts..."'],
    warnings: [],
  });
  assert.deepEqual(lint('The worker clones the repository into the checkouts folder of the bot home.\n\nThe worker clones the repository into the checkouts folder of its bot home.'), {
    problems: [],
    warnings: ['paragraph 2: may say again what paragraph 1 says (check the two): "The worker clones the repository into the checkouts..."'],
  });
  const opposite = fill('comment', {
    summary: 'The server grants remote access to encrypted patient records from trusted devices.',
    points: ['The server denies remote access to encrypted patient records from trusted devices.'],
  });
  assert.equal(opposite.text, 'The server grants remote access to encrypted patient records from trusted devices.\n\n- The server denies remote access to encrypted patient records from trusted devices.\n');
  assert.deepEqual(opposite.warnings, ['points[0]: may say again what summary says (check the two): "The server denies remote access to encrypted patient..."']);
  const none = { problems: [], warnings: [] };
  assert.deepEqual(lint('Before, build chats cloned into the clones folder, where the guard refused switches.\n\nNow build chats clone into the checkouts folder, which the guard allows.'), none);
  assert.deepEqual(lint('`npm test` passed on Linux and macOS with Node.js 22.\n\n`npm run lint` passed on Linux and macOS with Node.js 22.'), none);
  assert.deepEqual(lint('Workers do not retry failed requests after a timeout.\n\nWorkers retry failed requests after a timeout.'), none);
});

test('the question kind keeps the question short, named and free of IDs', () => {
  const base = {
    where: 'CedarLoom plugins', decision: 'Merge the role redesign now?', header: 'Role record', state: 'The re-check found one gap.',
    options: [{ label: 'Harden it', effect: 'Refuses the known routes.', tradeoff: 'More guard code.' }, { label: 'Drop it', effect: 'Less code.', tradeoff: 'The gap stays.' }],
    reason: 'self-approval matters', confidence: 'medium', source: 'the review', whyNow: 'The merge waits on it.', ifNoAnswer: 'The pull request waits.',
  };
  const filled = JSON.parse(fill('question', base).text!);
  assert.equal(filled.item.ask, 'CedarLoom plugins: Merge the role redesign now?');
  assert.equal(filled.tool.options[0].label, 'Harden it (Recommended)');
  assert.deepEqual(filled.item.options, ['Harden it | Refuses the known routes. Trade-off: More guard code.', 'Drop it | Less code. Trade-off: The gap stays.']);
  assert.deepEqual(problems('question', { ...base, where: 'CedarLoom/cedarloom#410', decision: 'Merge it?' }), [
    'where: name it in words, not by an ID alone',
  ]);
  assert.deepEqual(problems('question', { ...base, decision: 'Land abc12345 now?' }), ['"Land abc12345 now?" holds an ID: name the thing in words, and give the ID in where or state']);
  assert.equal(problems('question', { ...base, decision: `${'Merge '.repeat(22)}now?` })[0], 'question: "CedarLoom plugins: Merge Merge Merge Mer..." is 155 characters with where, over 140');
});

test('a pull request names the issue it closes, or none', () => {
  const pr = { summary: 'The theme changes.', changes: [{ before: 'Light.', after: 'Dark.' }], risk: 'Low.', merge: MERGE };
  assert.deepEqual(problems('pr', pr), ['closes: missing']);
  assert.ok(fill('pr', { ...pr, closes: ['acme/app#7'] }).text!.includes('## Linked issue\n\nCloses acme/app#7\n'));
  assert.ok(fill('pr', { ...pr, closes: ['none'] }).text!.includes('## Linked issue\n\nNone\n'));
  assert.deepEqual(problems('pr', { ...pr, closes: ['none', 'acme/app#7'] }), ['closes: none is no owner/repo#number']);
});

const closingPr = { summary: 'The theme changes.', changes: [{ before: 'Light.', after: 'Dark.' }], closes: ['acme/app#7'], risk: 'Low.', merge: MERGE };

test('a pull request lists its done rows as met, not met or not checked', () => {
  const done = [{ status: 'met', item: 'The theme is dark.', evidence: 'The theme test passed.' }, { status: 'not met', item: 'The logo is dark.', evidence: 'The logo waits on the design.' }, { status: 'not checked', item: 'The print view is dark.', evidence: 'No printer here.' }];
  assert.ok(fill('pr', { ...closingPr, done }).text!.includes('## Done when\n\n- **Met:** The theme is dark. The theme test passed.\n- **Not met:** The logo is dark. The logo waits on the design.\n- **Not checked:** The print view is dark. No printer here.\n\n## Risk'));
  assert.deepEqual(problems('pr', { ...closingPr, done: [{ ...done[0], status: 'partly' }] }), ['done[0].status: one of met, not met, not checked']);
});

// The exit status and error output of text.mts with args, the issue body written to issue.md and the other files to their names.
const run = (args: string[], files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), 'text-done-'));
  for (const [name, body] of Object.entries(files)) { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), body); }
  const { status, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL('../skills/workflow/scripts/text.mts', import.meta.url)), ...args], { cwd: root, encoding: 'utf8' });
  rmSync(root, { recursive: true });
  return { status, stderr };
};

test('a done count other than the issue\'s exits 1 naming both counts, in pr and in check', () => {
  const issue = '**Goal:** Dark theme.\n\n**Done when:**\n- Dark. Check: `a`\n- Contrast. Check: `b`\n- Logo. Check: `c`\n\n**Size:** S\n';
  const row = (item: string) => ({ status: 'met', item, evidence: 'Its check passed.' });
  const fields = (done: object[]) => JSON.stringify({ ...closingPr, done });
  assert.deepEqual(run(['pr', 'fields.json', 'out.md', '--issue', 'issue.md'], { 'issue.md': issue, 'fields.json': fields([row('Dark.'), row('Contrast.')]) }), { status: 1, stderr: 'done: 2 rows, the issue has 3 Done when items\n' });
  assert.equal(run(['pr', 'fields.json', 'out.md', '--issue', 'issue.md'], { 'issue.md': issue, 'fields.json': fields([row('Dark.'), row('Contrast.'), row('Logo.')]) }).status, 0);
  const body = (rows: string) => `## Summary\n\nThe theme changes.\n\n## Done when\n\n${rows}\n## Linked issue\n\nCloses acme/app#7\n`;
  assert.deepEqual(run(['check', 'body.md', '--issue', 'issue.md'], { 'issue.md': issue, 'body.md': body('- **Met:** Dark.\n- **Met:** Contrast.\n') }), { status: 1, stderr: 'done: 2 rows, the issue has 3 Done when items\n' });
  assert.deepEqual(run(['check', 'body.md', '--issue', 'issue.md'], { 'issue.md': issue, 'body.md': body('- **Met:** Dark.\n- **Met:** Contrast.\n- **Not met:** Logo, the design waits.\n') }), { status: 0, stderr: '' });
  // A template's guidance comment under the heading, in the issue and in the body, is no row and ends no part.
  const guided = (text: string) => text.replace(/(Done when:?\*{0,2}\n)/, '$1<!-- One line per item. -->\n');
  const three = body('- **Met:** Dark.\n- **Met:** Contrast.\n- **Met:** Logo.\n');
  assert.deepEqual(run(['check', 'body.md', '--issue', 'issue.md'], { 'issue.md': guided(issue), 'body.md': three }), { status: 0, stderr: '' });
  assert.deepEqual(run(['check', 'body.md', '--issue', 'issue.md'], { 'issue.md': issue, 'body.md': guided(three) }), { status: 0, stderr: '' });
});

test('a done item or row over several lines stays one item, in the issue and in the pull request', () => {
  const issue = fill('goal', { summary: 'Dark theme.', done: ['Dark. Check: `a`\nMore detail.', 'Logo. Check: `b`'], size: 'S' }).text!;
  const row = (item: string, evidence: string) => ({ status: 'met', item, evidence });
  const pr = fill('pr', { ...closingPr, done: [row('Dark.', 'Checks:\n- `a` passed.\n- `c` passed.'), row('Logo.', '`b` passed.')] }).text!;
  assert.ok(pr.includes('- **Met:** Dark. Checks:\n  - `a` passed.\n  - `c` passed.\n- **Met:** Logo.'));
  assert.deepEqual(lint(pr, '', issue).problems, []);
});

test('text pr four sections: the pr kind renders Summary, Linked issue, Done when, Risk and Merge risk in that order and no other heading, and asks a UI change for screenshots', () => {
  const body = fill('pr', { ...closingPr, ui: 'yes', done: [{ status: 'met', item: 'The theme is dark.', evidence: 'The test passed.' }] }).text!;
  assert.deepEqual(body.match(/^## .*$/gm), ['## Summary', '## Linked issue', '## Done when', '## Risk', '## Merge risk']);
  assert.ok(body.includes('| Light. | Dark. |\n\nUI change: add before and after screenshots here.\n\n## Linked issue'));
  assert.equal(fill('pr', closingPr).text!.includes('UI change:'), false);
});

test('text pr merge risk graded: the merge risk lines of the pr kind are read by the grader', () => {
  const graded = mergeRisk(fill('pr', closingPr).text!);
  assert.deepEqual((graded as Extract<typeof graded, { lines: string[] }>).lines, MERGE);
  assert.equal('problem' in graded, false);
});

test('pr text needs merge risk: the kind and a template refuse a pull request without the five merge risk lines in order', () => {
  assert.deepEqual(problems('pr', { ...closingPr, merge: undefined }), ['merge: missing']);
  // A rating outside a line's own (one named as an object's own property too), and lines out of order, are refused: one problem, of the
  // merge field.
  for (const merge of [[...MERGE.slice(0, 3), 'Door: maybe - a revert may undo it.', MERGE[4]], [MERGE[0], 'Impact: constructor - one file.', ...MERGE.slice(2)], [MERGE[1], MERGE[0], ...MERGE.slice(2)]]) assert.deepEqual(problems('pr', { ...closingPr, merge }).map((p) => p.split(':')[0]), ['merge']);
  // A template without a Merge risk section: the fields add it; without them the body is refused.
  const files = (fields: object) => ({ '.github/pull_request_template.md': '## Summary\n\n## Linked issue\n\nCloses #\n', 'fields.json': JSON.stringify({ Summary: 'The theme turns dark.', 'Linked issue': 'Closes acme/app#7', ...fields }) });
  const refused = run(['pr', 'fields.json', 'out.md'], files({}));
  assert.equal(refused.status, 1);
  assert.notEqual(refused.stderr, '');
  assert.deepEqual(run(['pr', 'fields.json', 'out.md'], files({ 'Merge risk': MERGE.join('\n') })), { status: 0, stderr: '' });
});

test('a pull request takes the issues and Done when items of the largest batch', () => {
  const refs = (count: number) => Array.from({ length: count }, (_, i) => `acme/app#${i + 1}`);
  const rows = (count: number) => Array.from({ length: count }, (_, i) => ({ status: 'met', item: `Item ${i + 1}.`, evidence: 'Its test passed.' }));
  assert.deepEqual(problems('pr', { ...closingPr, closes: refs(20), done: rows(160) }), []);
  assert.deepEqual(problems('pr', { ...closingPr, closes: refs(21), done: rows(161) }), ['closes: 21 items, not 1 to 20', 'done: 161 items, not 1 to 160']);
});

test('a closing word before an issue reference is refused in a pull request, but for the lines that close its issues', () => {
  const refused = (found: string) => `"${found}" closes that issue on the merge, whatever the words around it say: put another word there`;
  assert.deepEqual(problems('pr', { ...closingPr, risk: 'It does not fix acme/app#9.' }), [refused('fix acme/app#9')]);
  // A done row joins its item and its evidence.
  assert.deepEqual(problems('pr', { ...closingPr, done: [{ status: 'met', item: 'The theme is Fixed:', evidence: 'acme/app#9 shows it.' }] }), [refused('Fixed: acme/app#9')]);
  assert.deepEqual(problems('pr', { ...closingPr, related: ['acme/app#9'], risk: 'The fix of acme/app#9 stays, and `fixes acme/app#9` is code.' }), []);
  // A template's closing line passes in any section, as an item too.
  const template = '## Summary\n\n## Linked issue\n\nCloses #\n';
  assert.deepEqual(check('## Summary\n\nIt resolves acme/app#9 in part.\n\n## Linked issue\n\nCloses acme/app#7\n', template), [refused('resolves acme/app#9')]);
  assert.deepEqual(check('Fixes acme/app#7\n\n## Linked issue\n\n- Closes: acme/app#7\nCloses acme/app#7\n', template), []);
  // Without a closing line in the template, a pull request is still one; any other text is none.
  const files = { '.github/pull_request_template.md': '## Summary\n', 'fields.json': JSON.stringify({ Summary: 'This never closes acme/app#9.', 'Merge risk': MERGE.join('\n') }) };
  assert.deepEqual(run(['pr', 'fields.json', 'out.md'], files), { status: 1, stderr: `${refused('closes acme/app#9')}\n` });
  assert.deepEqual(check('The release fixed acme/app#9.', '## Goal\n'), []);
});

test('check refuses a template closing line left empty', () => {
  const template = '## Linked issue\n\n<!-- The issue this closes. -->\n\nCloses #\n';
  assert.deepEqual(check('## Linked issue\n\nCloses #\n', template), ["closing line: write Closes owner/repo#number for the task's issue, or None when it has none"]);
  assert.deepEqual(check('## Linked issue\n\nRelated: acme/app#7\n', template), ["closing line: write Closes owner/repo#number for the task's issue, or None when it has none"]);
  assert.deepEqual(check('## Linked issue\n\nCloses acme/app#7\n', template), []);
  assert.deepEqual(check('## Linked issue\n\nCloses #\n\n## Risk\n\nNone\n', template), ["closing line: write Closes owner/repo#number for the task's issue, or None when it has none"]);
  assert.deepEqual(check('## Linked issue\n\nNone\n', template), []);
  const custom = { closingLine: (repo: string, n: number) => `Resolves ${repo}!${n}` };
  assert.ok(fill('pr', { ...closingPr, closes: ['acme/app#7'] }, undefined, custom).text!.includes('## Linked issue\n\nResolves acme/app!7\n'));
  assert.deepEqual(lint('## Linked issue\n\nResolves acme/app!7\n', template, undefined, custom).problems, []);
  assert.deepEqual(lint('## Linked issue\n\nCloses #\n', template, undefined, custom).problems, ["closing line: write Resolves owner/repo!number for the task's issue, or None when it has none"]);
});

test('text pr one call fills the repository template by its headings, adds a section it lacks, and checks it, printing only the failures', () => {
  const root = mkdtempSync(join(tmpdir(), 'text-pr-'));
  mkdirSync(join(root, '.github'));
  const prTemplate = '## Summary\n\n<!-- What and why. -->\n\n## Linked issue\n\nCloses #\n';
  writeFileSync(join(root, '.github', 'pull_request_template.md'), prTemplate);
  writeFileSync(join(root, 'issue.md'), '**Goal:** Dark theme.\n\n**Done when:**\n- Dark. Check: `a`\n- Contrast. Check: `b`\n- Logo. Check: `c`\n\n**Size:** S\n');
  const text = fileURLToPath(new URL('../skills/workflow/scripts/text.mts', import.meta.url));
  const pr = (rows: string) => {
    writeFileSync(join(root, 'fields.json'), JSON.stringify({ summary: 'The theme turns dark.', 'Done when': rows, 'Linked issue': 'Closes acme/app#7', 'Merge risk': MERGE.map((l) => `- ${l}`).join('\n') }));
    return spawnSync(process.execPath, [text, 'pr', 'fields.json', 'out.md', '--issue', 'issue.md'], { cwd: root, encoding: 'utf8' });
  };
  const { status, stdout, stderr } = pr('- **Met:** Dark.\n- **Met:** Contrast.');
  assert.deepEqual({ status, stdout, stderr }, { status: 1, stdout: '', stderr: 'done: 2 rows, the issue has 3 Done when items\n' });
  assert.equal(existsSync(join(root, 'out.md')), false);
  assert.equal(pr('- **Met:** Dark.\n- **Met:** Contrast.\n- **Met:** Logo.').status, 0);
  assert.equal(readFileSync(join(root, 'out.md'), 'utf8'), `## Summary\n\nThe theme turns dark.\n\n## Linked issue\n\nCloses acme/app#7\n\n## Done when\n\n- **Met:** Dark.\n- **Met:** Contrast.\n- **Met:** Logo.\n\n## Merge risk\n\n${MERGE.map((l) => `- ${l}`).join('\n')}\n`);
  assert.equal(spawnSync(process.execPath, [text, 'check', 'out.md', '.github/pull_request_template.md', '--issue', 'issue.md'], { cwd: root }).status, 0);
  rmSync(root, { recursive: true });
});

test('a template fill reaches the text above the first heading, reads Windows line ends and refuses a name without a section', () => {
  const crlf = 'Closes #\r\n\r\n## Summary\r\n\r\n<!-- What. -->\r\n';
  assert.deepEqual(fillTemplate(crlf, { '(top)': 'Closes acme/app#7', summary: 'Dark.' }), { text: 'Closes acme/app#7\n\n## Summary\n\nDark.\n', problems: [] });
  assert.deepEqual(fillTemplate(crlf, { Sumary: 'Dark.' }).problems, ['Sumary: no section of the template, whose sections are (top), Summary']);
});

test('template takes the checkout\'s own, else the owner\'s default, and says why there is none', () => {
  const root = mkdtempSync(join(tmpdir(), 'text-template-'));
  // A fake gh: lists an upper-case template in every folder and prints the path of a file it was asked for, or fails as gh does for a missing one.
  const gh = join(root, 'gh');
  writeFileSync(gh, '#!/bin/sh\nif [ "$2" = -H ]; then printf -- "---\\n\\n## From %s\\n" "$4"; else echo PULL_REQUEST_TEMPLATE.md; fi\n', { mode: 0o755 });
  const missing = join(root, 'gh-404');
  writeFileSync(missing, '#!/bin/sh\necho "gh: Not Found (HTTP 404)" >&2\nexit 1\n', { mode: 0o755 });
  const own = join(root, 'own');
  mkdirSync(join(own, 'docs'), { recursive: true });
  writeFileSync(join(own, 'docs', 'PULL_REQUEST_TEMPLATE.md'), '## Own\n');
  assert.deepEqual(template('pr', 'acme', own, gh), { text: '## Own\n', from: join('docs', 'PULL_REQUEST_TEMPLATE.md') });
  // A checkout without one reads the owner's default through gh, front matter kept for a pull request.
  const bare = join(root, 'bare');
  mkdirSync(bare);
  assert.deepEqual(template('pr', 'acme', bare, gh), { text: '---\n\n## From repos/acme/.github/contents/.github/PULL_REQUEST_TEMPLATE.md\n', from: 'acme/.github/.github/PULL_REQUEST_TEMPLATE.md' });
  assert.deepEqual(template('issue', 'acme', bare, missing), { text: null, note: 'neither the checkout nor acme/.github has a work issue template: fill the goal or bug kind' });
  mkdirSync(join(own, '.github', 'ISSUE_TEMPLATE'), { recursive: true });
  writeFileSync(join(own, '.github', 'ISSUE_TEMPLATE', 'bug.yml'), 'name: Bug\n');
  assert.deepEqual(template('issue', 'acme', own, gh), { text: null, note: "the repository's own issue templates hold no work.md: fill the goal or bug kind" });
  // A linked template is never read: it could copy a file from outside the checkout into a public body.
  const linked = join(root, 'linked');
  mkdirSync(linked);
  symlinkSync(join(root, 'gh'), join(linked, 'pull_request_template.md'));
  assert.throws(() => template('pr', 'acme', linked, gh), { code: 'ELOOP' });
  // Nor through a linked folder: .github leading outside the checkout to a template there.
  const outside = join(root, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'pull_request_template.md'), '## Outside\n');
  const linkedFolder = join(root, 'linked-folder');
  mkdirSync(linkedFolder);
  symlinkSync(outside, join(linkedFolder, '.github'));
  assert.throws(() => template('pr', 'acme', linkedFolder, gh), { message: /\.github is a link$/ });
});

// The exit status of text.mts ready on body.
const readyExit = (body: string) => {
  const root = mkdtempSync(join(tmpdir(), 'text-ready-'));
  writeFileSync(join(root, 'body.md'), body);
  const { status } = spawnSync(process.execPath, [fileURLToPath(new URL('../skills/workflow/scripts/text.mts', import.meta.url)), 'ready', join(root, 'body.md')]);
  rmSync(root, { recursive: true });
  return status;
};
const item = 'The tests pass. Check: `node --test plugins/cedarloom/test/text.test.mts`';
// 31 words as prose counts them: a code span is one word.
const spec = (done = [item], size = 'M', extra = '') => `**Goal:** The ready check passes this body.\n\n**Why:** A spec within every rule starts a worker.\n\n**Done when:**\n${done.map((d) => `- ${d}`).join('\n')}\n\n**Size:** ${size}\n\n**Not in scope:**\n\n- Running the checks.\n${extra}`;
const span = '`node a b c d e f g h i j k l m n o p`';

test('ready size: Size XL, 201 words and seven done items (nine for L) exit 1; Size L, six done items and 200 words with long code spans exit 0', () => {
  assert.equal(readyExit(spec([item], 'XL')), 1);
  assert.equal(readyExit(spec([item], 'L')), 0);
  assert.equal(readyExit(spec(Array(6).fill(item))), 0);
  assert.equal(readyExit(spec(Array(7).fill(item), 'S')), 1);
  assert.equal(readyExit(spec(Array(7).fill(item), 'M')), 1);
  assert.equal(readyExit(spec(Array(8).fill(item), 'L')), 0);
  assert.equal(readyExit(spec(Array(9).fill(item), 'L')), 1);
  assert.equal(readyExit(spec([item], 'M', `\n${span} ${'word '.repeat(169)}\n`)), 1);
  assert.equal(readyExit(spec([item], 'M', `\n${span} ${'word '.repeat(168)}\n`)), 0);
});

test('ready refuses an item without a check and an open question, and reads an HTML comment, such as the agent marker, as no text', () => {
  assert.equal(readyExit(spec(['The tests pass.'])), 1);
  assert.equal(readyExit(spec([item], 'M', '\n<!-- cedarloom: agent -->\n')), 0);
  assert.equal(readyExit(spec([item], 'M', `\n<!-- ${'word '.repeat(300)}Is it done? -->\n`)), 0);
  assert.equal(readyExit(spec(['The tests pass.'], 'M', '\n<!-- Done: Check: `true` -->\n')), 1);
  assert.equal(readyExit(spec([item, 'Should the check also lint the title? Check: `true`?'])), 1);
  assert.equal(readyExit(spec([item, 'The check runs. Check: `true`'], 'M', '\nThe comment `<!--` inside code passes.\n')), 0);
});

test('goal and done lines: the Goal line or field, and each Done when item\'s first line without its marker, checkbox and check', () => {
  assert.equal(goal(spec()), 'The ready check passes this body.');
  assert.equal(goal('### Goal\n\nShip the flag.\n\n### Size\n\nS'), 'Ship the flag.');
  assert.equal(goal('No goal here.'), null);
  assert.deepEqual(doneLines(spec([item, '[x] The page loads.\n  More detail.'])), ['The tests pass.', 'The page loads.']);
});

test('ready passes a body within every rule', () => {
  assert.equal(readyExit(spec()), 0);
});

// GitHub renders an issue form field as a heading, then its value, or _No response_ for an empty optional field.
test('ready reads the Size and Starts after fields of a GitHub issue form', () => {
  const form = (after: string) => `### Goal\n\nThe ready check passes this body.\n\n### Done when\n\n- ${item}\n\n### Size\n\nS\n\n### Starts after\n\n${after}\n`;
  assert.equal(readyExit(form('_No response_')), 0);
  assert.equal(readyExit(form('2026-12-13T18:16Z, acme/lib#3')), 0);
  assert.equal(readyExit(form('release 304')), 1);
  // One item per line: each line is read, so a bad second item fails as on a Starts after line.
  assert.equal(readyExit(form('2026-12-13T18:16Z\nrelease 304')), 1);
});

// A clone whose origin's default branch holds done.txt, with a local commit beyond it that adds todo.txt.
const clone = () => {
  const root = mkdtempSync(join(tmpdir(), 'text-red-'));
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=main', ...args], { cwd, stdio: 'pipe' });
  const origin = join(root, 'origin');
  const local = join(root, 'clone');
  mkdirSync(origin);
  git(origin, 'init', '-q');
  writeFileSync(join(origin, 'done.txt'), 'shipped\n');
  git(origin, 'add', 'done.txt');
  git(origin, 'commit', '-qm', 'done');
  git(root, 'clone', '-q', 'origin', 'clone');
  writeFileSync(join(local, 'todo.txt'), 'todo\n');
  git(local, 'add', 'todo.txt');
  git(local, 'commit', '-qm', 'todo');
  return { root, local };
};

test('red first refuses a body whose checks all pass on the default branch, and passes one with a failing check among them', () => {
  const { root, local } = clone();
  const status = (done: string[]) => {
    writeFileSync(join(root, 'body.md'), spec(done));
    return spawnSync(process.execPath, [fileURLToPath(new URL('../skills/workflow/scripts/text.mts', import.meta.url)), 'ready', join(root, 'body.md'), '--red-first'], { cwd: local }).status;
  };
  const shipped = 'It shipped. Check: `test -f done.txt`';
  const grep = 'Git finds it. Check: `git grep -q shipped done.txt`';
  // todo.txt is only in the clone's own commit, not on origin/main.
  const todo = 'The rest is done. Check: `test -f todo.txt`';
  assert.equal(status([shipped, todo, grep]), 0);
  // A check that locks its worktree and writes a git setting the next run refuses still leaves no worktree and keeps the verdict.
  const lock = 'It holds. Check: `git worktree lock "$PWD" && git config include.path shared.gitconfig`';
  assert.equal(status([shipped, grep, lock]), 1);
  assert.equal(execFileSync('git', ['worktree', 'list'], { cwd: local, encoding: 'utf8' }).trim().split('\n').length, 1);
  rmSync(root, { recursive: true });
});

test('red first cap: a check over the cap is stopped and reported as too slow', async () => {
  const { root, local } = clone();
  const problems = await redFirst(spec(['It waits. Check: `sleep 30`']), local, 1000);
  rmSync(root, { recursive: true });
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /^done\[0\]: .*too slow/);
});
