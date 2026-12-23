// Whose text of an issue counts (issue-trust.mts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { issueTrust, startAnyway } from '../src/issue-trust.mts';

const by = (author, association = 'NONE') => ({ author, association });
const item = (author, editors = []) => ({ ...author, editors, body: 'Goal.', at: '2026-12-01T00:00:00Z', url: 'u' });
const rule = ({ home = 'o/r', issues = 'gitlab', repository = issues, appBot } = {}) => issueTrust({
  repo: 'o/r', home, cfg: { trustedAuthors: ['listed'], providers: { issues, repository } }, appBot, writes: (login) => login === 'writer',
});

test('issue trust: in a repository\'s own tracker every editor needs write access or trustedAuthors, on each host', () => {
  for (const issues of ['github', 'gitlab', 'azure', 'gitea', 'forgejo']) {
    const { issue } = rule({ issues });
    assert.equal(issue(item(by('listed'))), true, issues);
    assert.equal(issue(item(by('listed'), [by('writer'), by('listed')])), true, issues);
    assert.equal(issue(item(by('listed'), [by('writer'), by('reporter')])), false, issues);
    assert.equal(issue(item(by('listed'), [by(null)])), false, issues);
    assert.equal(issue(item(by('stranger'), [by('writer')])), false, issues);
  }
});

test('issue trust: an own tracker on another host than the repository\'s asks no write access for a login of the same name', () => {
  const { issue } = rule({ issues: 'jira', repository: 'github' });
  assert.equal(issue(item(by('listed'), [by('writer')])), false);
  assert.equal(issue(item(by('listed'), [by('listed')])), true);
  assert.equal(issue(item(by('listed'), [by('admin', 'OWNER')])), true);
});

test('issue trust: an outside tracker\'s texts count by trustedAuthors alone, an edited comment by its editors too', () => {
  const { issue, post } = rule({ home: 'PROJ' });
  assert.equal(issue(item(by('listed', 'OWNER'), [by('listed')])), true);
  for (const editor of [by('writer'), by('admin', 'OWNER'), by(null)]) {
    assert.equal(issue(item(by('listed'), [editor])), false);
    assert.equal(post(item(by('listed'), [editor])), false);
  }
  assert.equal(issue(item(by('admin', 'OWNER'))), false);
  assert.equal(post({ ...item(by('listed')), editors: undefined }), false);
});

test('issue trust: a bot\'s edit waits while the App bot login is unread, then counts for the App\'s bot alone', () => {
  const edited = (bot) => item(by('listed'), [by(bot)]);
  assert.equal(rule({ issues: 'github', appBot: undefined }).waits(edited('app[bot]')), true);
  const read = rule({ issues: 'github', appBot: 'app[bot]' });
  assert.deepEqual([read.waits(edited('app[bot]')), read.issue(edited('app[bot]')), read.issue(edited('other[bot]'))], [false, true, false]);
});

test('issue trust: the owner is told to list the accounts only where the tracker names them', () => {
  assert.match(startAnyway('o/r', item(by('listed'), [by('reporter')]), 'leave it queued'), /session of your own, or, .*`trustedAuthors`, remove `cl:needs-human` and leave it queued\.$/);
  assert.doesNotMatch(startAnyway('o/r', item(by('listed'), [by(null)]), 'leave it queued'), /trustedAuthors/);
});
