import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check as lint, fill } from '../skills/workflow/text.mts';

const problems = (kind, values) => fill(kind, values).problems;
const check = (text, template) => lint(text, template).problems;

test('fill writes a comment with only the parts given, and the agent line when asked', () => {
  assert.deepEqual(fill('comment', { summary: 'The fix landed.', points: ['The retry now covers empty bodies.'], next: 'The owner reruns the refresh.' }), {
    text: 'The fix landed.\n\n- The retry now covers empty bodies.\n\n**Next:** The owner reruns the refresh.\n',
    problems: [],
    warnings: [],
  });
  assert.equal(fill('comment', { summary: 'Blocked: a hook refused the push.', agent: 'yes' }).text, 'Blocked: a hook refused the push.\n\n<!-- cedarloom: agent -->\n');
});

test('fill numbers the review items and adds a Hold row to an approval', () => {
  const review = fill('review', { summary: 'Review of abc1234: one finding.', items: [{ label: 'Important', finding: 'Lock released early', where: 'a.mjs:12', text: 'Fixed in def5678.' }] });
  assert.equal(review.text, 'Review of abc1234: one finding.\n\n1. **Important: Lock released early** (a.mjs:12) Fixed in def5678.\n');
  const approval = fill('approval', {
    gate: 'merge', subject: 'acme/app#31', decision: 'Merge the fix.', context: 'CI is green.',
    options: [{ option: 'Merge', impact: 'It lands.\nIt ships.', tradeoff: 'None known.' }, { option: 'Close', impact: 'It stays out.', tradeoff: 'The bug stays.' }],
    waiting: 'The bug fix.', reason: 'it is green', source: 'a.mjs:1', confidence: 'high', whyNow: 'Users wait.',
    work: '1 PR', runsOn: 'opus high', review: 'one reviewer', merges: 'the owner', ownerSteps: 'none', cost: 'one session, unverified', undo: 'revert', answer: 'repository',
  });
  assert.match(approval.text, /^\| \(a\) Merge \(Recommended\) \| It lands\. It ships\. \| None known\. \|$/m);
  assert.match(approval.text, /^\| \(c\) Hold \| Nothing changes \| The bug fix\. \|$/m);
  assert.match(approval.text, /^Recommended: \(a\) Merge, because it is green$/m);
});

test('fill refuses missing, unknown, too many and too long fields', () => {
  assert.deepEqual(problems('comment', { points: ['One.'], extra: 'x' }), ['extra: unknown field', 'summary: missing']);
  assert.deepEqual(problems('goal', { summary: 'Ship it.', done: ['a', 'b', 'c', 'd', 'e', 'f'], size: 'XL' }), ['done: 6 items, not 1 to 5', 'size: one of S, M, L']);
  assert.deepEqual(problems('comment', { summary: 'One. Two. Three. Four.' }), ['summary: 4 sentences, over 3']);
});

test('lint counts a sentence over 25 words, or 20 in a step, and a code span or URL as one word', () => {
  const long = `${'word '.repeat(26).trim()}.`;
  assert.deepEqual(check(long), ['paragraph 1: a sentence of 26 words, over 25: "word word word word word word word word..."']);
  assert.deepEqual(check(`${'word '.repeat(22)}\`a b c d e\` https://example.com/a b.`), []);
  assert.deepEqual(check(`${'word '.repeat(26).trim()}.`, `${'word '.repeat(26).trim()}.`), []);
  assert.deepEqual(problems('bug', { summary: 'It fails.', impact: 'All users.', steps: [`${'Click '.repeat(21).trim()}.`], expected: 'It works.', actual: 'It fails.', evidence: ['The log.'] }), ['steps[0]: 21 words, over 20', 'steps[0]: a sentence of 21 words, over 20: "Click Click Click Click Click Click Click Click..."']);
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
  const filled = JSON.parse(fill('question', base).text);
  assert.equal(filled.item.ask, 'CedarLoom plugins: Merge the role redesign now?');
  assert.equal(filled.tool.options[0].label, 'Harden it (Recommended)');
  assert.deepEqual(filled.item.options, ['Harden it | Refuses the known routes. Trade-off: More guard code.', 'Drop it | Less code. Trade-off: The gap stays.']);
  assert.deepEqual(problems('question', { ...base, where: 'CedarLoom/cedarloom#410', decision: 'Merge it?' }), [
    'where: name it in words, not by an ID alone',
  ]);
  assert.deepEqual(problems('question', { ...base, decision: 'Land abc12345 now?' }), ['"Land abc12345 now?" holds an ID: name the thing in words, and give the ID in where or state']);
  assert.equal(problems('question', { ...base, decision: `${'Merge '.repeat(22)}now?` })[0], 'question: "CedarLoom plugins: Merge Merge Merge Mer..." is 155 characters with where, over 140');
});
