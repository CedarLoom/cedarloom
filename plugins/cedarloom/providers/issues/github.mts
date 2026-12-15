// The GitHub issue provider (contract.mts), through gh. It owns no runner and no budget: it runs on a runner of
// providers/repository/github.mts. In the watcher that is the one budget, which counts and gates issue and repository calls alike.
import { conditional, parsed, type Run } from '../repository/github.mts';
import type { IssueProvider } from './contract.mts';

// The path of an issue's or pull request's list of comments, events or blockers.
const LIST = (repo: string, n: number, list: string) => `repos/${repo}/issues/${n}/${list}`;

// The provider over run, a runner or the budget.
export const githubIssues = (run: Run): IssueProvider => {
  const gh = (...args: string[]) => run(args);
  const read = <T,>(repo: string, n: number, list: string, jq: string, cached: boolean) => (cached ? conditional<T>(run, LIST(repo, n, list), jq) : parsed<T>(gh('api', LIST(repo, n, list), '--paginate', '--jq', jq)));
  return {
    list: (repo, { state, label, search, limit }, fields) => JSON.parse(gh('issue', 'list', '-R', repo, ...(label === undefined ? [] : ['--label', label]), '--state', state, ...(search === undefined ? [] : ['--search', search]), '--limit', String(limit), '--json', fields)),
    updatedSince: (repo, since, limit) => JSON.parse(gh('api', `repos/${repo}/issues?state=all&since=${since}&per_page=${limit}`, '--jq', '[.[] | {title, user: {login: .user.login}, labels: [.labels[].name]}]')),
    view: (repo, n, fields) => JSON.parse(gh('issue', 'view', String(n), '-R', repo, '--json', fields)),
    read: (repo, n) => JSON.parse(gh('api', `repos/${repo}/issues/${n}`)),
    id: (repo, n) => gh('api', `repos/${repo}/issues/${n}`, '--jq', '.id').trim(),
    lastComment: (repo, n) => gh('issue', 'view', String(n), '-R', repo, '--json', 'comments', '--jq', '.comments[-1].body // ""'),

    create: (repo, title, labels, body) => run(['issue', 'create', '-R', repo, '--title', title, ...labels.flatMap((l) => ['--label', l]), '--body-file', '-'], body).trim(),
    edit: (repo, n, { title, body, addLabels = [], removeLabels = [], milestone }) => {
      run(['issue', 'edit', String(n), '-R', repo, ...(title === undefined ? [] : ['--title', title]), ...addLabels.flatMap((l) => ['--add-label', l]), ...removeLabels.flatMap((l) => ['--remove-label', l]),
        ...(milestone === undefined ? [] : milestone === null ? ['--remove-milestone'] : ['--milestone', milestone]), ...(body === undefined ? [] : ['--body-file', '-'])], body);
    },
    close: (repo, n, { reason, duplicateOf, comment }) => {
      gh('issue', 'close', String(n), '-R', repo, ...(duplicateOf !== undefined ? ['--duplicate-of', String(duplicateOf)] : reason !== undefined ? ['--reason', reason] : []), ...(comment === undefined ? [] : ['--comment', comment]));
    },
    reopen: (repo, n) => { gh('issue', 'reopen', String(n), '-R', repo); },
    // An older gh lacks --duplicate-of.
    canCloseAsDuplicate: () => gh('issue', 'close', '--help').includes('--duplicate-of'),

    addLabel: (repo, n, name) => { gh('api', '-X', 'POST', `repos/${repo}/issues/${n}/labels`, '-f', `labels[]=${name}`); },
    removeLabel: (repo, n, name) => { gh('api', '-X', 'DELETE', `repos/${repo}/issues/${n}/labels/${encodeURIComponent(name)}`); },
    createLabel: (repo, { name, description, color }, force = false) => { gh('label', 'create', name, '-R', repo, ...(force ? ['--force'] : []), ...(color === undefined ? [] : ['--color', color]), '--description', description); },

    comments: (repo, n, jq, cached) => read(repo, n, 'comments', jq, cached),
    comment: (repo, n, body) => run(['issue', 'comment', String(n), '-R', repo, '--body-file', '-'], body).trim(),
    commentPullRequest: (repo, n, body) => run(['pr', 'comment', String(n), '-R', repo, '--body-file', '-'], body).trim(),
    events: (repo, n, jq, cached) => read(repo, n, 'events', jq, cached),
    timeline: (repo, n, jq) => read(repo, n, 'timeline', jq, false),

    blockers: (repo, n, jq, cached) => read(repo, n, 'dependencies/blocked_by', jq, cached),
    addBlocker: (repo, n, id) => { gh('api', '-X', 'POST', LIST(repo, n, 'dependencies/blocked_by'), '-F', `issue_id=${id}`); },
    removeBlocker: (repo, n, id) => { gh('api', '-X', 'DELETE', `${LIST(repo, n, 'dependencies/blocked_by')}/${id}`); },
  };
};
