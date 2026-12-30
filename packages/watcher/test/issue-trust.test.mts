// Whose text of an issue counts (issue-trust.mts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Editor } from '@cedarloom/contracts/tracker';
import { issueTrust } from '../src/issue-trust.mts';
import { pick, threadText } from '../src/ready.mts';

const by = (author: string | null, association = 'NONE'): Editor => ({ author, association });
const item = (author: Editor, editors: Editor[] = []) => ({ ...author, editors, body: 'Goal.', at: '2026-12-01T00:00:00Z', url: 'u' });
type Rule = { home?: string; issues?: string; repository?: string; trustedAuthors?: string[]; appBot?: string | undefined; started?: { title: string; body: string } };
const rule = ({ home = 'o/r', issues = 'gitlab', repository = issues, trustedAuthors = ['listed'], appBot, started }: Rule = {}) => issueTrust({
  repo: 'o/r', home, cfg: { trustedAuthors, providers: { issues, repository } }, appBot, writes: (login) => login === 'writer', started,
});

test('issue trust: in a repository\'s own tracker the author and every editor need write access or trustedAuthors, on each host', () => {
  for (const issues of ['github', 'gitlab', 'azure', 'gitea', 'forgejo']) {
    const { counts } = rule({ issues });
    assert.equal(counts(item(by('listed'))), true, issues);
    assert.equal(counts(item(by('listed'), [by('writer'), by('listed')])), true, issues);
    assert.equal(counts(item(by('listed'), [by('writer'), by('reporter')])), false, issues);
    assert.equal(counts(item(by('listed'), [by(null)])), false, issues);
    assert.equal(counts(item(by('stranger'), [by('writer')])), false, issues);
  }
});

test('issue trust: an edit by an account its host says may write, but does not name, counts in the repository\'s own tracker alone', () => {
  const edited = (author: string) => item(by(author), [by(null, 'COLLABORATOR')]);
  for (const issues of ['gitea', 'forgejo']) {
    // edits alone accepts a plan a stranger filed (plan.mts), whose unnamed editor may be that stranger.
    assert.deepEqual(['listed', 'stranger'].map((a) => rule({ issues }).edits(edited(a))), [true, false], issues);
    assert.equal(rule({ issues }).counts(edited('listed')), true, issues);
    for (const outside of [rule({ issues, repository: 'github' }), rule({ issues, home: 'o/tracker' })]) assert.equal(outside.counts(edited('listed')), false, issues);
  }
});

test('issue trust: in an outside tracker an issue changed by an account its host does not name counts only with the title and body its run started with', () => {
  const { counts } = rule({ issues: 'forgejo', home: 'o/tracker', started: { title: 'Add it', body: 'Goal.' } });
  const changed = (author: string, text: object = {}, editor = by(null, 'COLLABORATOR')) => ({ ...item(by(author), [editor]), title: 'Add it', ...text });
  assert.equal(counts(changed('listed')), true);
  assert.deepEqual([{ body: 'Goal. And more.' }, { title: 'Drop it' }].map((text) => counts(changed('listed', text))), [false, false]);
  assert.deepEqual([counts(changed('stranger')), counts(changed('listed', {}, by('stranger')))], [false, false]);
});

test('issue trust: an answer needs an author with write access and every editor\'s text to count, and the App\'s bot gives none', () => {
  const { answers } = rule();
  assert.equal(answers(item(by('writer', 'COLLABORATOR'))), true);
  assert.equal(answers(item(by('writer', 'COLLABORATOR'), [by('listed')])), true);
  assert.equal(answers(item(by('listed'))), false);
  assert.equal(answers(item(by('writer', 'COLLABORATOR'), [by('stranger')])), false);
  assert.equal(answers(item(by('writer', 'COLLABORATOR'), [by(null)])), false);
  const app = rule({ issues: 'github', appBot: 'app[bot]' });
  assert.deepEqual([app.counts(item(by('app[bot]'))), app.answers(item(by('app[bot]'))), app.answers(item(by('writer', 'COLLABORATOR'), [by('app[bot]')])), app.account('app[bot]'), app.labels('app[bot]')], [true, false, false, false, false]);
});

test('issue trust: a label that starts work needs write access, an accept or a model label trustedAuthors or write access', () => {
  const { labels, account } = rule();
  assert.deepEqual(['writer', 'listed', 'stranger', null].map(labels), [true, false, false, false]);
  assert.deepEqual(['writer', 'listed', 'stranger', null].map(account), [true, true, false, false]);
});

test('issue trust: on a tracker with logins of its own, trustedAuthors alone decide on texts, answers and labels', () => {
  for (const { counts, answers, labels, account } of [rule({ issues: 'gitea', repository: 'github' }), rule({ home: 'PROJ' })]) {
    assert.equal(counts(item(by('listed'), [by('listed')])), true);
    for (const editor of [by('writer'), by('admin', 'OWNER'), by(null)]) assert.equal(counts(item(by('listed'), [editor])), false);
    assert.deepEqual([by('listed'), by('writer', 'COLLABORATOR'), by('admin', 'OWNER')].map((a) => [counts(item(a)), answers(item(a))]), [[true, true], [false, false], [false, false]]);
    assert.deepEqual(['listed', 'writer', null].map((l) => [labels(l), account(l)]), [[true, true], [false, false], [false, false]]);
  }
});

test('issue trust: a bot\'s edit waits while the App bot login is unread, then counts for the App\'s bot alone', () => {
  const edited = (bot: string) => item(by('listed'), [by(bot)]);
  assert.equal(rule({ issues: 'github', appBot: undefined }).waits(edited('app[bot]')), true);
  assert.equal(rule({ issues: 'github', trustedAuthors: ['app[bot]'] }).waits(item(by('app[bot]'))), false);
  const read = rule({ issues: 'github', appBot: 'app[bot]' });
  assert.deepEqual([read.waits(edited('app[bot]')), read.counts(edited('app[bot]')), read.counts(edited('other[bot]'))], [false, true, false]);
});

const OUTSIDE = 'Text of a customer.\n\n<!-- cedarloom: outside -->';

test('issue trust: a post with the outside line counts for nothing, whoever wrote or edited it, on each host', () => {
  const marked = (author: string, editors: Editor[] = [], body = OUTSIDE) => ({ ...item(by(author, 'OWNER'), editors), body });
  for (const issues of ['github', 'gitlab', 'azure', 'gitea', 'forgejo']) {
    const { author, edits, counts, answers, waits } = rule({ issues, appBot: undefined });
    for (const post of [marked('writer'), marked('listed', [by('writer')]), marked('writer', [], `<!-- cedarloom: outside -->\r\nx\r\n<!-- cedarloom: agent -->`)]) {
      assert.deepEqual([author, edits, counts, answers].map((of) => of(post)), [false, false, false, false], issues);
    }
    // It is no text of the App's either, which the next poll could tell.
    assert.equal(waits(marked('app[bot]')), false, issues);
    // A mention of the line marks nothing.
    assert.equal(counts(marked('writer', [], 'Add `<!-- cedarloom: outside -->` to it.\n> <!-- cedarloom: outside -->')), true, issues);
  }
});

test('issue trust: a ready issue with the outside line is not picked and takes no room, and one without it is', () => {
  const body = '**Goal:** Fix it.\n\n**Done when:**\n\n- [ ] It works. Check: `true`\n\n**Size:** S\n';
  const names = { session: 'cl:session', needsHuman: 'cl:needs-human', deferred: 'cl:deferred' } as Parameters<typeof pick>[1]['labels'];
  const ready = (number: number, text: string, queued?: number) => ({ number, labels: [{ name: 'cl:ready-for-agent' }], labeler: 'writer', blockers: [], files: [], body: text, ...(queued === undefined ? {} : { queued }) });
  const { picked, skipped } = pick([ready(1, `${body}\n<!-- cedarloom: outside -->\n`), ready(2, body), ready(3, `${body}\n<!-- cedarloom: outside -->\n`, 1)], { trusted: () => true, room: 1, labels: names, waits: 'room', now: 0, pull: () => 'merged', ticket: () => null });
  assert.deepEqual(picked, [2]);
  assert.deepEqual(skipped.map((s) => [s.number, s.problems, s.reason.includes('remove the line yourself')]), [[3, undefined, true], [1, undefined, true]]);
});

test('issue trust: a comment with the outside line stays out of the thread a brief quotes', () => {
  const { counts } = rule();
  const comments = [{ ...item(by('listed')), body: OUTSIDE }, { ...item(by('listed')), body: 'My own words.' }];
  const text = threadText(item(by('listed')), comments, counts);
  assert.doesNotMatch(text, /customer/);
  assert.match(text, /> My own words\.[^]*Comments left out: 1$/);
});
