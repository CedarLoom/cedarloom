// The repository and issue provider contract (packages/contracts/src/tracker.mts) against a running host of each provider of HOSTS
// (live-hosts.mts), where CEDARLOOM_LIVE_<NAME>_HOST and CEDARLOOM_LIVE_<NAME>_TOKEN name one; it skips the others. The steps of a part
// build on each other in one test project, which is removed at the end. In CI the results go to the job summary.
import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { type IssueProvider, ISSUE_PROVIDERS, REPOSITORY_PROVIDERS, type RepositoryProvider } from '@cedarloom/contracts/tracker';
import type { Support } from '@cedarloom/contracts/names';
import type { EventFilter, EventReader, TriggerEvent } from '@cedarloom/contracts/trigger-events';
import { testFolder } from '../../shared/test/temp.mts';
import { hosted } from '../src/registry.mts';
import { type Forge, HOSTS, type Project } from './live-hosts.mts';

const LABEL = 'live: contract';
const numberOf = (url: string) => Number(/\/(\d+)$/.exec(url)?.[1]);
const numbers = (items: { number: number }[]) => items.map((i) => i.number).sort((a, b) => a - b);

// The steps of one provider's run: what passed, what failed with its error, the operations and events no step used, and those the
// provider declares its host lacks or it has not built (support), which no step asks for.
class Steps {
  private readonly passed: string[] = [];
  private readonly failed: string[] = [];
  private readonly unused = new Set<string>();
  private readonly declared: string[] = [];
  // What the edition of the running host has not (Project.lacks, live-hosts.mts).
  edition: string[] = [];
  private readonly t: TestContext;
  private readonly name: string;
  constructor(t: TestContext, name: string) {
    this.t = t;
    this.name = name;
    for (const event of [...ISSUE_PROVIDERS[name]?.supportedEvents ?? [], ...REPOSITORY_PROVIDERS[name]?.supportedEvents ?? []]) this.unused.add(event);
  }

  fail(name: string, error: unknown): void {
    this.failed.push(`${name}: ${(error as Error).message.replace(/\s+/g, ' ').replaceAll('`', "'").slice(0, 600)}`);
  }

  step(name: string, run: () => void | Promise<void>): Promise<void> {
    return this.t.test(name, async () => {
      try { await run(); } catch (e) { this.fail(name, e); throw e; }
      this.passed.push(name);
    });
  }

  lacks(capability: 'issues' | 'repository', operation: string): boolean {
    if (this.edition.includes(`${capability} ${operation}`)) return true;
    const support: Record<string, Support> = (capability === 'issues' ? ISSUE_PROVIDERS : REPOSITORY_PROVIDERS)[this.name]?.support ?? {};
    return ['host', 'unbuilt', 'none'].includes(support[operation]?.level ?? '');
  }

  // provider, noting each operation a step calls.
  watch<P extends object>(capability: 'issues' | 'repository', provider: P): P {
    for (const key of Object.keys(provider)) {
      if (this.lacks(capability, key)) this.declared.push(`${capability} ${key}`);
      else this.unused.add(`${capability} ${key}`);
    }
    return new Proxy(provider, { get: (p, key) => { this.unused.delete(`${capability} ${String(key)}`); return Reflect.get(p, key) as unknown; } });
  }

  // One step for each event: what the provider reads since then names the subject of that number (null for a subject without one).
  async events(provider: { triggerEvents: EventReader }, repo: string, since: string, cases: Partial<Record<TriggerEvent, [EventFilter, number | null]>>): Promise<void> {
    for (const [event, [filter, number]] of Object.entries(cases) as [TriggerEvent, [EventFilter, number | null]][]) {
      this.unused.delete(event);
      await this.step(event, () => {
        const found = provider.triggerEvents(repo, event, filter, since).map((m) => m.subject);
        assert.ok(found.some((s) => number === null || s.number === number), `no ${event} of ${number ?? 'any subject'}: ${JSON.stringify(found)}`);
      });
    }
  }

  summary(title: string): string {
    const unused = [...this.unused].filter((u) => !this.edition.includes(u));
    return [
      `### ${title}: ${this.passed.length} passed, ${this.failed.length} failed`, '',
      ...this.failed.map((f) => `- Failed: \`${f}\``), `- Passed: ${this.passed.join(', ') || 'none'}`, `- Not run: ${unused.join(', ') || 'none'}`,
      ...(this.edition.length ? [`- Not in this edition of the host: ${this.edition.join(', ')}`] : []), `- Declared as not supported: ${this.declared.join(', ') || 'none'}`, '', '',
    ].join('\n');
  }
}

// The host settles some state late, as its search index and whether a pull request merges: read until it holds, 30 seconds at most.
async function eventually(holds: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (holds()) return;
    await sleep(500);
  }
  assert.fail(`${what}: not within 30 seconds`);
}

async function issueContract(steps: Steps, issues: IssueProvider, { repo, other, assign }: Project, since: string, name: string): Promise<void> {
  let n = 0, blocker = 0, edited = 0;
  await steps.step('account', () => {
    assert.ok(issues.login(repo));
    assert.equal(issues.viewerPermission(repo), 'ADMIN');
  });
  await steps.step('create', () => {
    issues.createLabel(repo, { name: LABEL, description: 'Live contract', color: '0e8a16' });
    assert.ok(issues.labelNames(repo)?.includes(LABEL));
    n = numberOf(issues.create(repo, 'A live issue', [LABEL, 'made on the way'], 'The body\n\nwith `code`'));
    blocker = numberOf(issues.create(repo, 'A blocker', [], ''));
    assert.ok(n > 0 && blocker > n);
  });
  await steps.step('read', () => {
    const item = issues.read(repo, n);
    assert.deepEqual([item.number, item.title, item.body, item.state, item.repo, item.pullRequest, item.author], [n, 'A live issue', 'The body\n\nwith `code`', 'OPEN', repo, false, issues.login(repo)]);
    assert.deepEqual(item.labels.map((l) => l.name).sort(), [LABEL, 'made on the way']);
    assert.deepEqual(issues.read(repo, blocker).editors, []);
    assert.equal(issues.view(repo, n).title, 'A live issue');
    assert.notEqual(issues.id(repo, n), issues.id(repo, blocker));
    assert.equal(issues.issue(repo, n)?.state, 'OPEN');
    assert.equal(issues.issue(repo, 99_999), null);
    assert.deepEqual([...issues.origins(repo, [n, 99_999]).keys()], [n]);
  });
  await steps.step('list', async () => {
    const found = () => numbers(issues.list(repo, { state: 'open', search: '"A blocker" in:title', limit: 10 }));
    await eventually(() => found().length > 0, 'the issue in the search');
    assert.deepEqual(found(), [blocker]);
    assert.deepEqual(numbers(issues.list(repo, { state: 'open', label: LABEL, limit: 10 })), [n]);
    assert.deepEqual(numbers(issues.list(repo, { state: 'all', limit: 1 })), [blocker]);
    assert.deepEqual(numbers(issues.updatedSince(repo, since, 10)), [n, blocker]);
  });
  await steps.step('edit', async () => {
    await sleep(1100); // the hosts count in seconds, and an edit in the second of the creation shows on none
    issues.edit(repo, blocker, { title: 'An edited blocker', body: 'Edited', addLabels: ['added'] });
    issues.edit(repo, blocker, { removeLabels: ['added'] });
    const item = issues.read(repo, blocker);
    assert.deepEqual([item.title, item.body, item.labels], ['An edited blocker', 'Edited', []]);
    assert.ok(item.editors.length > 0, 'an edited issue names no editor');
  });
  await steps.step('edit in the second of the creation', () => {
    edited = numberOf(issues.create(repo, 'Edited at once', [], 'one'));
    issues.edit(repo, edited, { body: 'two' });
    const { createdAt, updatedAt } = issues.view(repo, edited);
    // Forgejo counts no body edit, so its update time alone tells one, as the provider matrix says.
    assert.equal(issues.read(repo, edited).editors.length === 0, name === 'forgejo' && createdAt === updatedAt);
  });
  await steps.step('label', () => {
    issues.addLabel(repo, n, 'late label');
    issues.removeLabel(repo, n, 'late label');
    assert.throws(() => { issues.removeLabel(repo, n, 'late label'); }, /HTTP 404/);
    assert.deepEqual(issues.events(repo, n, false).filter((e) => e.label === 'late label').map((e) => e.event).sort(), ['labeled', 'unlabeled']);
    assert.equal(issues.timeline(repo, n).length, issues.events(repo, n, false).length);
    const [history, absent] = issues.labelled([{ repo, number: n }, { repo, number: 99_999 }]);
    assert.deepEqual([history?.labels.toSorted(), absent], [[LABEL, 'made on the way'], null]);
    assert.ok(history?.added.some((a) => a.label === 'late label'));
  });
  await steps.step('comment', () => {
    const url = issues.comment(repo, n, 'First comment'), me = issues.login(repo);
    issues.comment(repo, n, 'Second comment');
    const comments = issues.comments(repo, n, false);
    assert.deepEqual(comments.map((c) => [c.author, c.body, c.editors]), [[me, 'First comment', []], [me, 'Second comment', []]]);
    assert.equal(comments[0]?.url, url);
    assert.equal(issues.lastComment(repo, n), 'Second comment');
    const question = issues.questionRead(repo, n, LABEL);
    assert.deepEqual([question.repo, question.viewerPermission, question.comments.length], [repo, 'ADMIN', 2]);
    assert.ok(question.needsHuman.labelled);
  });
  if (!steps.lacks('issues', 'addBlocker')) await steps.step('blockers', () => {
    issues.addBlocker(repo, n, issues.id(repo, blocker));
    assert.deepEqual(issues.blockers(repo, n, false), [{ repo, number: blocker, state: 'OPEN', stateReason: null }]);
    assert.deepEqual(issues.blocking(repo, blocker), [{ repo, number: n, state: 'OPEN', stateReason: null }]);
    issues.removeBlocker(repo, n, issues.id(repo, blocker));
    assert.deepEqual(issues.blockers(repo, n, false), []);
  });
  await steps.step('close and reopen', () => {
    issues.close(repo, n, { reason: 'completed', comment: 'Closed' });
    assert.deepEqual([issues.view(repo, n).state, issues.view(repo, n).stateReason, issues.lastComment(repo, n)], ['CLOSED', 'COMPLETED', 'Closed']);
    issues.reopen(repo, n);
    assert.equal(issues.view(repo, n).state, 'OPEN');
    if (!issues.canCloseAsDuplicate()) return;
    issues.close(repo, blocker, { duplicateOf: n });
    assert.equal(issues.view(repo, blocker).stateReason, 'DUPLICATE');
    assert.deepEqual(numbers(issues.list(repo, { state: 'closed', limit: 10 })), [blocker]);
  });
  await assign(n, other);
  await steps.events(issues, repo, since, {
    'issue.opened': [{}, n], 'issue.labeled': [{ labels: [LABEL] }, n], 'issue.unlabeled': [{ labels: ['late label'] }, n], 'issue.assigned': [{ assignees: [other] }, n],
    'issue.commented': [{}, n], 'issue.closed': [{}, n], 'issue.reopened': [{}, n], 'issue.matched': [{ query: [name === 'gitlab' ? '{"search":"live"}' : 'live'] }, n],
  });
  await steps.step('list past one page', () => {
    const more = Array.from({ length: 55 }, (_, i) => numberOf(issues.create(repo, `Page filler ${i}`, [], '')));
    assert.deepEqual(numbers(issues.list(repo, { state: 'all', limit: 100 })).filter((i) => i !== edited), [n, blocker, ...more]);
    assert.equal(issues.updatedSince(repo, since, 100).length, 58);
  });
  // n is the oldest issue here, far past the 30 newest by creation.
  await sleep(1100);
  const later = new Date().toISOString();
  await sleep(1100);
  await steps.step('events of an old issue', async () => {
    issues.addLabel(repo, n, 'old news');
    issues.removeLabel(repo, n, 'old news');
    issues.comment(repo, n, 'Late comment');
    issues.close(repo, n, { reason: 'completed' });
    issues.reopen(repo, n);
    await assign(n, issues.login(repo));
    assert.equal(issues.updatedSince(repo, later, 10)[0]?.number, n);
  });
  await steps.events(issues, repo, later, {
    'issue.unlabeled': [{ labels: ['old news'] }, n], 'issue.commented': [{}, n], 'issue.closed': [{}, n], 'issue.reopened': [{}, n], 'issue.assigned': [{ assignees: [issues.login(repo)] }, n],
  });
  await steps.step('inventory', () => {
    const { complete, failures, issues: all } = issues.inventory(repo, 'all');
    assert.deepEqual([complete, failures, all.length], [true, [], 58]);
  });
}

// A pull request from its opening to its merge, under the branch rules the provider sets.
async function mergeContract(steps: Steps, on: RepositoryProvider, issues: IssueProvider, { repo, other }: Project, forge: Forge, since: string, name: string): Promise<void> {
  const gitlab = name === 'gitlab';
  const base = on.branchTip(repo, 'main');
  const head = await forge.commit('feature', { 'src/new.txt': 'one\ntwo\n' });
  let n = 0, issue = 0;
  await steps.step('account and repository', () => {
    const me = on.login();
    assert.deepEqual([on.viewerPermission(repo), on.permission(repo, me), on.permission(repo, other), on.permission(repo, 'nobody-of-this-name')], ['ADMIN', 'admin', 'write', 'none']);
    assert.ok(!on.admins(repo).includes(other));
    assert.equal(on.ownerAccount(repo).type, gitlab ? 'Organization' : 'User');
    assert.deepEqual(on.repository(repo), { admin: true, defaultBranch: 'main' });
    assert.equal(on.visibility(repo), 'public');
    assert.ok(on.ownerRepositories(repo.split('/')[0]!).some((o) => o.nameWithOwner === repo && o.viewerPermission === 'ADMIN'));
    assert.deepEqual([on.parseRepository(on.cloneUrl(repo)), on.latestRelease(repo)], [repo, null]);
    if (!steps.lacks('repository', 'repositorySettings')) assert.deepEqual(on.repositorySettings(repo), { mergeNeedsPipeline: false });
    if (!steps.lacks('repository', 'alerts')) assert.deepEqual(on.alerts(repo, 'dependabot'), []);
  });
  await steps.step('commits and files', () => {
    assert.deepEqual([on.branchHead(repo, 'feature'), on.branchHead(repo, 'absent'), on.defaultBranchHead(repo)], [head, null, base]);
    assert.match(on.commit(repo, head).message, /^Write src\/new\.txt/);
    assert.ok(Date.parse(on.commitDate(repo, head)) >= Date.parse(since));
    assert.deepEqual(on.commitParents(repo, head), [base]);
    assert.deepEqual([on.compareStatus(repo, base, head, true), on.compareStatus(repo, head, base, true), on.compareStatus(repo, head, head, true)], ['ahead', 'behind', 'identical']);
    if (!steps.lacks('repository', 'comparedFiles')) assert.deepEqual(on.comparedFiles(repo, base, head)?.map((f) => [f.path, f.status]), [['src/new.txt', 'added']]);
    assert.deepEqual(on.treeFiles(repo, 'feature').sort(), ['README.md', 'src/new.txt']);
    assert.deepEqual(on.treeLinks(repo, head), { truncated: false, links: [] });
    assert.deepEqual(on.treeBlobs(repo, head, 'NEW.txt').blobs.map(([path, sha]) => [path, on.blobText(repo, sha)]), [['src/new.txt', 'one\ntwo\n']]);
    assert.deepEqual(on.folderFiles(repo, ''), ['README.md']);
    assert.match(on.rawFile(repo, 'README.md'), /cl-live/);
    const main = on.defaultBranch(repo, ['README.md', 'absent.md']);
    assert.deepEqual([main?.name, main?.head?.oid, main?.head?.history.length, typeof main?.files[0], main?.files[1]], ['main', base, 1, 'string', null]);
  });
  await steps.step('pull request open', async () => {
    issue = numberOf(issues.create(repo, 'Closed by a merge', [], ''));
    n = numberOf(on.createPullRequest(repo, 'feature', 'main', 'A live pull request', on.closingLine(repo, issue)));
    await eventually(() => on.pullRequest(repo, n).mergeStateStatus === 'CLEAN', 'a mergeable pull request');
    const pull = on.pullRequest(repo, n);
    assert.deepEqual([pull.state, pull.title, pull.headRefName, pull.headRefOid, pull.baseRefName, pull.isDraft, pull.isCrossRepository, pull.author?.login], ['OPEN', 'A live pull request', 'feature', head, 'main', false, false, on.login()]);
    assert.deepEqual(on.parseWebUrl(pull.url), { repo, kind: 'pullRequest', number: n });
    assert.deepEqual([on.pullRequestState(repo, n), on.testMerge(repo, n).head], [{ state: 'open', merged: false }, head]);
    assert.deepEqual(on.closingIssues(repo, n), [{ repo, number: issue }]);
    assert.deepEqual(numbers(on.pullRequests(repo, { state: 'open', head: 'feature', author: on.login() })), [n]);
    assert.deepEqual(on.openPullRequestList(repo, 10).map((p) => [p.number, p.mergeable, p.files]), [[n, 'MERGEABLE', [{ path: 'src/new.txt' }]]]);
    assert.deepEqual(on.openPullRequests([{ repo, list: 5 }]).map((o) => [o?.count, o?.prs?.length, o?.head?.oid]), [[1, 1, base]]);
    assert.deepEqual([on.pullRequestFiles(repo, n), on.pullRequestCommits(repo, n), on.commitVerifications(repo, n).length], [['src/new.txt'], [head], 1]);
    assert.deepEqual(on.headFiles(repo, [n, 99_999]), [{ number: n, head, files: ['src/new.txt'] }]);
  });
  await steps.step('pull request edit, label and comment', () => {
    const body = `Edited\n\n${on.closingLine(repo, issue)}`, me = on.login();
    on.editPullRequestBody(repo, n, body);
    assert.equal(on.pullRequest(repo, n).body, body);
    on.addPullRequestLabel(repo, n, 'pull label');
    assert.deepEqual(on.pullRequest(repo, n).labels, [{ name: 'pull label' }]);
    on.removePullRequestLabel(repo, n, 'pull label');
    assert.throws(() => { on.removePullRequestLabel(repo, n, 'pull label'); }, /HTTP 404/);
    assert.deepEqual(on.pullRequestLabelEvents(repo, n, false).map((e) => `${e.event} ${e.label} ${e.by}`).sort(), [`labeled pull label ${me}`, `unlabeled pull label ${me}`]);
    const url = on.commentPullRequest(repo, n, 'A comment');
    assert.deepEqual(on.pullRequestComments(repo, n, false).map((c) => [c.body, c.url]), [['A comment', url]]);
  });
  await steps.step('pull request images', () => {
    const folder = testFolder('live-'), body = join(folder, 'body.md'), image = join(folder, 'one.png');
    writeFileSync(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    writeFileSync(body, `![One](one.png)\n\n${on.closingLine(repo, issue)}`);
    on.uploadPullRequestImages(repo, n, body, [image]);
    // GitLab names an upload by its path in the project.
    assert.match(on.pullRequest(repo, n).body, gitlab ? /^!\[One\]\(\/uploads\/[^)]+\)/ : /^!\[One\]\(http[^)]+\)/);
  });
  await steps.step('pull request draft', () => {
    assert.equal(on.pullRequestDraftedAt(repo, n), null);
    on.setPullRequestDraft(repo, n, true);
    assert.equal(on.pullRequest(repo, n).mergeStateStatus, 'DRAFT');
    assert.ok(on.pullRequestDraftedAt(repo, n));
    on.setPullRequestDraft(repo, n, false);
    assert.deepEqual([on.pullRequest(repo, n).isDraft, on.pullRequest(repo, n).title], [false, 'A live pull request']);
  });
  await steps.step('reviews', async () => {
    on.requestReviewers(repo, n, { users: [other], teams: [] });
    assert.deepEqual(on.requestedReviewers(repo, n), { users: [other], teams: [] });
    await forge.review(n, head, 'commented', 'A remark', 'src/new.txt');
    await forge.review(n, head, 'approved', 'Good');
    assert.deepEqual(on.reviews(repo, n, false).map((v) => [v.author, v.state, v.body, v.editors]), gitlab ? [[other, 'APPROVED', '', []]] : [[other, 'COMMENTED', 'A remark', []], [other, 'APPROVED', 'Good', []]]);
    assert.deepEqual(on.reviewersAt(repo, n, head), [other]);
    // GitLab says no more than what a rule still asks for, and none does.
    assert.equal(on.pullRequest(repo, n).reviewDecision, gitlab ? '' : 'APPROVED');
    on.reviewPullRequest(repo, n, head, 'A review', [{ path: 'src/new.txt', line: 2, body: 'On line 2' }]);
  });
  await steps.step('review threads', () => {
    const [thread, ...rest] = on.unresolvedThreads(repo, n);
    assert.deepEqual([thread?.author, thread?.path, thread?.line, thread?.outdated, thread?.body, rest.length], [other, 'src/new.txt', 1, false, 'A remark, on a line', 0]);
    assert.deepEqual(on.reviewComments(repo, n, false).map((c) => [c.thread, c.path, c.line, c.commit]), [[thread!.comment, 'src/new.txt', 1, head]]);
  });
  await steps.step('reply in a review thread', () => {
    const [thread] = on.unresolvedThreads(repo, n);
    on.replyInThread(repo, n, thread!.comment!, 'An answer');
    assert.deepEqual(on.reviewComments(repo, n, false).map((c) => c.thread), [thread!.comment, thread!.comment]);
  });
  if (!steps.lacks('repository', 'resolveThread')) {
    await steps.step('resolve a review thread', () => {
      on.resolveThread(on.unresolvedThreads(repo, n)[0]!.id);
      assert.deepEqual(on.unresolvedThreads(repo, n), []);
    });
  }
  await steps.step('branch rules', () => {
    assert.deepEqual([on.branchRules(repo, 'main').noDeletion, on.rulesets(repo)], [false, []]);
    // A protected branch of GitLab takes no push of anyone's and no deletion in one, and it requires no check by name.
    for (const rule of gitlab ? ['pull', 'force'] as const : ['pull', 'checks', 'force', 'deletion'] as const) {
      const offer = on.ruleOffer(repo, rule, { branch: 'main', tag: null, check: { name: 'build', app: null } });
      assert.ok('change' in offer, JSON.stringify(offer));
      on.applyRuleChange(repo, offer.change);
    }
    const rules = on.branchRules(repo, 'main');
    assert.deepEqual([rules.requiredChecks, rules.noDeletion, rules.noForcePush, rules.approvals, rules.signedCommits, rules.upToDate], [gitlab ? [] : ['build'], true, true, 0, false, false]);
    assert.equal(on.branchRules(repo, 'feature').noDeletion, false);
    assert.deepEqual(on.rulesets(repo).map((s) => [s.include, s.rules.toSorted()]), [[['refs/heads/main'], ['deletion', 'non_fast_forward', 'pull_request', ...(gitlab ? [] : ['required_status_checks'])]]]);
  });
  await steps.step('checks', async () => {
    assert.deepEqual(on.pullRequestChecks(String(n), repo), []);
    const digest = on.pullRequestDigest(repo, [n]);
    await forge.check(head, 'build', 'pending');
    assert.deepEqual(on.commitChecks(repo, head).map((c) => [c.name, c.state, c.conclusion]), [['build', 'pending', null]]);
    await forge.check(head, 'build', 'failure');
    assert.deepEqual(on.pullRequestChecks(String(n), repo).map((c) => [c.name, c.state, c.conclusion]), [['build', 'completed', 'FAILURE']]);
    assert.notEqual(on.pullRequestDigest(repo, [n]), digest);
  });
  await steps.events(on, repo, since, { 'pr.checks-failed': [{}, n] });
  await forge.check(head, 'build', 'success');
  await steps.step('checks after a second try', () => {
    assert.deepEqual(on.commitChecks(repo, head).map((c) => [c.name, c.conclusion]), [['build', 'SUCCESS']]);
  });
  await steps.events(on, repo, since, {
    'pr.opened': [{ branches: ['main'] }, n], 'pr.ready': [{}, n], 'pr.review-requested': [{ reviewers: [other] }, n], 'pr.reviewed': [{ states: ['approved'] }, n],
    'pr.checks-passed': [{}, n], 'branch.pushed': [{ branches: ['feature'] }, null],
  });
  await steps.step('merge', async () => {
    assert.deepEqual(on.mergeQueue(repo, n), { required: false, queued: false, removed: null });
    on.disableAutoMerge(repo, n);
    assert.throws(() => { on.mergePullRequest(repo, n, base); }, /HTTP 4\d\d/, 'a merge pinned to another head went through');
    on.mergePullRequest(repo, n, head);
    const pull = on.pullRequest(repo, n);
    assert.deepEqual([pull.state, on.pullRequestState(repo, n), pull.mergeCommit], ['MERGED', { state: 'closed', merged: true }, on.branchTip(repo, 'main')]);
    // GitLab's merge method, a merge commit by default, holds for a squash too.
    assert.deepEqual(on.commitParents(repo, pull.mergeCommit!).slice(0, gitlab ? 1 : undefined), [base]);
    assert.deepEqual(numbers(on.pullRequests(repo, { state: 'merged' })), [n]);
    assert.ok(on.recentPullRequestChecks(repo).some((c) => c.name === 'build'));
  });
  await steps.step('issue closed by the merge', async () => {
    await eventually(() => issues.view(repo, issue).state === 'CLOSED', 'the close');
    assert.deepEqual(issues.closing(repo, issue)?.closedBy.map((p) => [p.number, p.state, p.headRefOid]), [[n, 'MERGED', head]]);
    assert.deepEqual(issues.solved(repo, [issue]).issues.get(issue)?.closedBy.map((p) => [p.merged, p.mergeCommit, p.files]), [[true, on.pullRequest(repo, n).mergeCommit, [{ path: 'src/new.txt', deleted: false }]]]);
  });
  await steps.events(on, repo, since, { 'pr.merged': [{}, n] });
}

// What needs pushes to main, which the branch rules of mergeContract refuse: a conflict, a release and workflow runs.
async function pushContract(steps: Steps, on: RepositoryProvider, { repo }: Project, forge: Forge, since: string, name: string): Promise<void> {
  await forge.commit('left', { 'both.txt': 'left\n' });
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join('');
  const written = await forge.commit('main', { 'both.txt': 'right\n', ...forge.workflow('runs'), 'gone ä.txt': 'bye\n', 'edit.txt': 'a\n', 'moved.txt': lines });
  await steps.step('comparison', async () => {
    const first = await forge.rewrite('changed', ['gone ä.txt'], [{ path: 'edit.txt', text: 'b\n' }, { path: 'there.txt', from: 'moved.txt', text: `${lines}more\n` }]);
    const read = (head: string) => on.comparedFiles(repo, written, head)?.map((f) => [f.path, f.previousPath, f.status, f.additions, f.patch?.replace(/^(@@[^@]*@@).*$/gm, '$1').replace(/\n$/, '') ?? null]).sort();
    const files = [
      ['edit.txt', null, 'modified', 1, '@@ -1 +1 @@\n-a\n+b'],
      ['gone ä.txt', null, 'removed', 0, '@@ -1 +0,0 @@\n-bye'],
      ['there.txt', 'moved.txt', 'renamed', 1, '@@ -18,3 +18,4 @@\n line 17\n line 18\n line 19\n+more'],
    ];
    assert.deepEqual(read(first), files);
    const second = await forge.rewrite('changed', [], [{ path: 'edit.txt', text: 'c\n' }]);
    const both = [['edit.txt', null, 'modified', 1, '@@ -1 +1 @@\n-a\n+c'], ...files.slice(1)];
    // Forgejo serves the diff of two commits only through a pull request.
    if (name === 'forgejo') {
      assert.equal(read(second), undefined);
      on.createPullRequest(repo, 'changed', 'main', 'Changed files', '');
    }
    assert.deepEqual(read(second), both);
    // Forgejo moves a pull request's own ref after a push has ended: until then it gives no files, never those of the head before.
    const third = await forge.rewrite('changed', [], [{ path: 'edit.txt', text: 'd\n' }]);
    let last: ReturnType<typeof read>;
    await eventually(() => (last = read(third)) !== undefined, 'the comparison after a push');
    assert.deepEqual(last, [['edit.txt', null, 'modified', 1, '@@ -1 +1 @@\n-a\n+d'], ...files.slice(1)]);
  });
  const n = numberOf(on.createPullRequest(repo, 'left', 'main', 'A conflict', ''));
  // The provider gives a host minutes to test the merge before it calls a conflict one: its clock runs ahead of them.
  const now = Date.now;
  Date.now = () => now() + 10 * 60_000;
  try {
    await steps.step('pull request in conflict', () => eventually(() => on.pullRequest(repo, n).mergeStateStatus === 'DIRTY', 'the conflict'));
    await steps.events(on, repo, since, { 'pr.conflicted': [{}, n] });
  } finally { Date.now = now; }
  await steps.step('release', async () => {
    await forge.release('v1.0.0');
    assert.equal(on.latestRelease(repo), 'v1.0.0');
  });
  await steps.step('workflow runs', async () => {
    const pushed = await forge.commit('runs', { 'pushed.txt': '1\n' });
    await eventually(() => on.headRuns(repo, pushed).length === 1, 'the run of a push');
    const [waiting] = on.headRuns(repo, pushed);
    assert.deepEqual([waiting?.name, waiting?.path, waiting?.event, waiting?.status, waiting?.conclusion], ['live.yml', name === 'gitlab' ? '.gitlab-ci.yml' : 'live.yml', 'push', 'queued', null]);
    assert.deepEqual(on.activeWorkflows(repo), [waiting?.workflowId]);
    await forge.cancel(waiting!.id);
    await eventually(() => on.completedRuns(repo, 'runs').length === 1, 'the cancelled run');
    const [run] = on.completedRuns(repo, 'runs');
    assert.deepEqual([run?.id, run?.headSha, run?.status, run?.conclusion, run?.headRepository], [waiting!.id, pushed, 'completed', 'cancelled', repo]);
    assert.deepEqual(on.branchRuns(repo, 'runs').map((r) => r.id), [run!.id]);
    assert.equal(on.webUrl(repo, { kind: 'run', number: run!.id }), run!.url);
    assert.ok([undefined, run!.id].includes(on.parseWebUrl(run!.url)?.number), `${run!.url} names another run than ${run!.id}`);
    assert.equal(on.runHeadRepository(repo, run!.id), repo);
    assert.deepEqual(on.runJobs(repo, run!.id).map((job) => [job.name, job.conclusion]), [['wait', 'cancelled']]);
    if (!steps.lacks('repository', 'stoppedJobs')) assert.deepEqual(on.stoppedJobs(repo, run!.id).map((job) => [job.name, job.by]), [['wait', 'person']]);
  });
  await steps.events(on, repo, since, { 'workflow.completed': [{ workflows: ['live.yml'], branches: ['runs'], conclusions: ['cancelled'] }, null] });
  await steps.step('workflow rerun', async () => {
    on.rerunFailed(repo, on.branchRuns(repo, 'runs')[0]!.id);
    // GitLab calls a retried pipeline running while its job waits.
    await eventually(() => on.branchRuns(repo, 'runs')[0]?.status === (name === 'gitlab' ? 'in_progress' : 'queued'), 'the rerun');
  });
  await steps.step('pull request close', async () => {
    await forge.close(n);
    assert.deepEqual(on.pullRequestState(repo, n), { state: 'closed', merged: false });
  });
  await steps.events(on, repo, since, { 'release.published': [{}, null], 'pr.closed': [{}, n] });
  if (!steps.lacks('repository', 'stackPullRequest')) await steps.step('stacked pull requests', async () => {
    const head = await forge.commit('lower', { 'lower.txt': '1\n' });
    await forge.commit('upper', { 'upper.txt': '2\n' });
    const lower = numberOf(on.createPullRequest(repo, 'lower', 'main', 'The lower part', '')), upper = numberOf(on.createPullRequest(repo, 'upper', 'lower', 'The upper part', ''));
    on.stackPullRequest(repo, lower, upper);
    await eventually(() => on.pullRequest(repo, lower).mergeStateStatus === 'CLEAN', 'a mergeable lower part');
    assert.throws(() => { on.mergeStack(repo, upper, on.pullRequest(repo, upper).headRefOid); }, /the one below it merges first/);
    assert.equal(on.mergeStack(repo, lower, head), 'merged');
    await eventually(() => on.pullRequest(repo, upper).baseRefName === 'main', 'the upper part on the default branch');
    await eventually(() => on.branchHead(repo, 'lower') === null, 'the removal of the merged branch');
  });
}

for (const [name, open] of Object.entries(HOSTS)) {
  const vars = `CEDARLOOM_LIVE_${name.toUpperCase()}`;
  const url = process.env[`${vars}_HOST`]?.replace(/\/+$/, '') ?? '', token = process.env[`${vars}_TOKEN`] ?? '';
  test(`${name}: the provider contract on a running host`, { skip: url && token ? false : `no instance given: set ${vars}_HOST and ${vars}_TOKEN (docs/providers/index.md)` }, async (t) => {
    const { env } = ISSUE_PROVIDERS[name]!;
    process.env[env.host] = url;
    process.env[env.token(url)] = token;
    const steps = new Steps(t, name), since = new Date(Date.now() - 60_000).toISOString();
    const made = hosted({ repository: Object.hasOwn(REPOSITORY_PROVIDERS, name) ? name : 'github', issues: name });
    const issues = steps.watch('issues', made.issues);
    let title = name;
    // Runs part in a project of its own, which is removed whatever happens.
    const within = async (part: (project: Project) => Promise<void>) => {
      const project = await open({ url, token });
      title = `${name} ${project.version}`;
      steps.edition = project.lacks ?? [];
      try { await part(project); } finally { await project.remove(); }
    };
    try {
      let forged = false;
      await within(async (project) => {
        forged = project.forge !== undefined;
        await issueContract(steps, issues, project, since, name);
      });
      if (forged) {
        const on = steps.watch('repository', made.repository);
        await within((project) => mergeContract(steps, on, issues, project, project.forge!, since, name));
        // A run of another project first, so a run's id is not the number its page has on Forgejo.
        await within(async (first) => {
          const sha = await first.forge!.commit('main', first.forge!.workflow('main'));
          await eventually(() => on.headRuns(first.repo, sha).length === 1, 'the run of the other project');
          await within((project) => pushContract(steps, on, project, project.forge!, since, name));
        });
      }
    } catch (e) {
      steps.fail('outside a step', e);
      throw e;
    } finally {
      const summary = steps.summary(title);
      t.diagnostic(summary);
      if (process.env['GITHUB_STEP_SUMMARY']) appendFileSync(process.env['GITHUB_STEP_SUMMARY'], summary);
    }
  });
}
