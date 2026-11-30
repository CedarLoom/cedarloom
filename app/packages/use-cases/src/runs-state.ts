import { createHash } from 'node:crypto';
import { Priority, type RunsState } from '@cedarloom/core';
import { z } from 'zod';
import { failed, type Output, parsedOutput, type Runner, runnerOf } from './process-output.ts';
import { Question, waitedOn, type Writes } from './question-holds.ts';
import { type RepositoriesRequest, repositoriesOf } from './repositories.ts';
import { type Answer, stopped } from './workflows.ts';

type Project = RunsState['projects'][number];
type PullRequest = Project['pullRequests'][number];

const QUESTION_LABEL = 'cl:needs-human';
// An owner question, a held issue and a parked one wait whatever their start label.
const HELD = new Set([QUESTION_LABEL, 'cl:in-progress', 'cl:deferred']);
// The CedarLoom labels the coordinator's policy reader refuses as startLabel.
const OTHER_LABELS = new Set(['cl:plan', QUESTION_LABEL, 'cl:deferred', 'cl:in-progress', 'cl:follow-up', 'cl:triage']);
// A member or collaborator may have only the Read role, so each counts as trusted only with write access.
const ASSOCIATED = new Set(['MEMBER', 'COLLABORATOR']);
const WRITERS = new Set(['admin', 'write']);
const LOGIN = /^[A-Za-z0-9_-]+$/;
// gh issue list reads the first 100 comments of each issue; gh issue view reads them all.
const COMMENTS_LIMIT = 100;
const QUESTION_FIELDS = 'number,comments,author,body';
// The comment that pins an approved goal card's title and body.
const CARD = /^Approved card: sha256 ([0-9a-f]{64})$/;
const RED = new Set(['FAILURE', 'ERROR']);
const FAILING = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);
const WAITING = new Set(['PENDING', 'EXPECTED']);
const REVIEW = new Map<string, PullRequest['review']>([
  ['APPROVED', 'approved'],
  ['CHANGES_REQUESTED', 'changes-requested'],
  ['REVIEW_REQUIRED', 'review-required'],
]);

const Branch = z.object({
  data: z.object({
    repository: z.object({
      defaultBranchRef: z.object({
        name: z.string(),
        target: z.object({ statusCheckRollup: z.object({ state: z.string() }).nullable() }),
      }),
      policy: z.object({ text: z.string().nullable() }).nullable(),
    }),
  }),
});
// The fields of cedarloom.json that decide which issues the coordinator picks.
// Like the coordinator's reader, it drops issues.repository and refuses sandbox and a start label that is another
// CedarLoom label.
const Policy = z.object({
  startLabel: z
    .string()
    .min(1)
    .refine((label) => !OTHER_LABELS.has(label.toLowerCase()))
    .optional(),
  trustedAuthors: z.array(z.string()).optional(),
  issues: z.object({ labels: z.array(z.string().min(1)).min(1).optional() }).optional(),
  sandbox: z.never().optional(),
});
type Policy = z.infer<typeof Policy>;
// gh api --paginate --slurp prints one array per page of the REST issues list.
const Issues = z.array(
  z.array(
    z.object({
      number: z.number().int().positive(),
      title: z.string(),
      html_url: z.string(),
      created_at: z.string(),
      labels: z.array(z.object({ name: z.string() })),
      user: z.object({ login: z.string() }).nullable(),
      author_association: z.string(),
      body: z.string().nullable(),
      comments: z.number().int(),
      pull_request: z.unknown().optional(),
    }),
  ),
);
type Issue = z.infer<typeof Issues>[number][number];
// gh api --paginate --slurp prints one array per page of the REST issue comments list.
const IssueComments = z.array(
  z.array(
    z.object({
      body: z.string().optional(),
      created_at: z.string(),
      user: z.object({ login: z.string() }).nullable(),
      author_association: z.string(),
    }),
  ),
);
const Branches = z.array(z.object({ headRefName: z.string(), state: z.string(), isCrossRepository: z.boolean() }));
const Permission = z.object({ permission: z.string() });
const Check = z.object({
  status: z.string().optional(),
  conclusion: z.string().nullable().optional(),
  state: z.string().optional(),
});
const PullRequests = z.array(
  z.object({
    number: z.number().int().positive(),
    title: z.string(),
    url: z.string(),
    isDraft: z.boolean(),
    reviewDecision: z.string().nullable(),
    statusCheckRollup: z.array(Check).nullable(),
  }),
);
const Fields = z.object({
  data: z.object({
    repository: z.record(
      z.string(),
      z.object({
        number: z.number(),
        issueFieldValues: z.object({
          nodes: z.array(z.object({ name: z.string().optional(), field: z.object({ name: z.string() }).optional() })),
        }),
      }),
    ),
  }),
});

// A GraphQL query over one repository, as gh api graphql arguments.
const graphql = (repository: string, selection: string): string[] => {
  const [owner = '', name = ''] = repository.split('/');
  const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${selection} } }`;
  return ['api', 'graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`];
};

const FIELDS =
  'issueFieldValues(first: 50) { nodes { ... on IssueFieldSingleSelectValue { name field { ... on IssueFieldSingleSelect { name } } } } }';

const levelsOf = (fields: z.infer<typeof Fields>): Map<number, Priority> => {
  const found = new Map<number, Priority>();
  for (const { number, issueFieldValues } of Object.values(fields.data.repository)) {
    const value = issueFieldValues.nodes.find(({ field }) => field?.name.toLowerCase() === 'priority');
    const level = Priority.safeParse(value?.name?.toLowerCase());
    if (level.success) found.set(number, level.data);
  }
  return found;
};

// GitHub's Priority issue field of each numbered issue, read through GraphQL as REST issues carry no issue fields; an API
// without issue fields gives none, so the order stays oldest first.
const priorities = (run: Runner, repository: string, numbers: number[]): Output<Map<number, Priority>> => {
  if (numbers.length === 0) return { value: new Map() };
  const args = graphql(repository, numbers.map((n) => `i${n}: issue(number: ${n}) { number ${FIELDS} }`).join(' '));
  const ran = run.exec('gh', args);
  if (ran.status !== 0) {
    return /issueField/i.test(ran.stderr) ? { value: new Map() } : { refusal: failed('gh', args, ran) };
  }
  const parsed = parsedOutput(ran.stdout, Fields, 'gh api graphql');
  return 'refusal' in parsed ? parsed : { value: levelsOf(parsed.value) };
};

const rank = (priority: Priority | null): number =>
  priority === null ? Priority.options.length : Priority.options.indexOf(priority);

// Whether a login has write access to the repository (maintain reads as write); a failed lookup refuses, so nobody
// counts on a guess.
const writersOf = (run: Runner, repository: string): Writes => {
  const known = new Map<string, boolean>();
  return (login) => {
    if (login === undefined || !LOGIN.test(login)) return { value: false };
    const had = known.get(login);
    if (had !== undefined) return { value: had };
    const found = run.json('gh', ['api', `repos/${repository}/collaborators/${login}/permission`], Permission);
    if ('refusal' in found) return found;
    const writes = WRITERS.has(found.value.permission);
    known.set(login, writes);
    return { value: writes };
  };
};

// The issue numbers that open owner questions still wait on. An answer takes cl:needs-human off its question, so the
// questions whose body names an issue of the repository count too. Only a trusted asker's question holds, since anyone
// can open an issue that names one.
const heldOf = (run: Runner, repository: string, policy: Policy, writes: Writes): Output<Set<number>> => {
  const asked: Question[] = [];
  for (const filter of [
    ['--label', QUESTION_LABEL],
    ['--search', `"Issue: ${repository}#" in:body`],
  ]) {
    const args = ['issue', 'list', '-R', repository, ...filter, '--state', 'open', '--limit', '1000'];
    const listed = run.json('gh', [...args, '--json', QUESTION_FIELDS], z.array(Question));
    if ('refusal' in listed) return listed;
    for (const question of listed.value) {
      const asks = trustedAsker(question.author?.login, policy, writes);
      if ('refusal' in asks) return asks;
      if (!asks.value) continue;
      if (question.comments.length < COMMENTS_LIMIT) {
        asked.push(question);
        continue;
      }
      const viewed = ['issue', 'view', String(question.number), '-R', repository, '--json', QUESTION_FIELDS];
      const read = run.json('gh', viewed, Question);
      if ('refusal' in read) return read;
      asked.push(read.value);
    }
  }
  return waitedOn(repository, asked, writes);
};

// A question's author is trusted as a trustedAuthors login or with write access; gh prints an App as app/<slug>, which
// trustedAuthors names as <slug>[bot].
const trustedAsker = (author: string | undefined, policy: Policy, writes: Writes): Output<boolean> => {
  const login = author?.replace(/^app\/(.+)$/, '$1[bot]');
  return login !== undefined && policy.trustedAuthors?.includes(login) === true ? { value: true } : writes(login);
};

// The author of an issue or comment is trusted as the repository owner, a trustedAuthors login, or a member or
// collaborator with write access.
const trustedAuthor = (
  written: Pick<Issue, 'author_association' | 'user'>,
  policy: Policy,
  writes: Writes,
): Output<boolean> => {
  if (written.author_association === 'OWNER') return { value: true };
  if (written.user !== null && policy.trustedAuthors?.includes(written.user.login) === true) return { value: true };
  return ASSOCIATED.has(written.author_association) ? writes(written.user?.login) : { value: false };
};

type Trusts = (written: Pick<Issue, 'author_association' | 'user'>) => Output<boolean>;

const cardHashOf = (body: string | undefined): string | undefined => CARD.exec(body?.trim() ?? '')?.[1];

// The hash that the newest Approved card comment of a trusted author pins, if any.
const pinnedHash = (comments: z.infer<typeof IssueComments>[number], trusts: Trusts): Output<string | undefined> => {
  let pinned: { hash: string; at: string } | undefined;
  for (const comment of comments) {
    const hash = cardHashOf(comment.body);
    if (hash === undefined) continue;
    const trusted = trusts(comment);
    if ('refusal' in trusted) return trusted;
    if (trusted.value && (pinned === undefined || comment.created_at >= pinned.at)) {
      pinned = { hash, at: comment.created_at };
    }
  }
  return { value: pinned?.hash };
};

// Whether an issue still holds the title and body that its approval pinned; a card edited after its approval waits for
// a new one.
const cardHolds = (run: Runner, repository: string, issue: Issue, trusts: Trusts): Output<boolean> => {
  if (issue.comments === 0) return { value: true };
  const args = ['api', '--paginate', '--slurp', `repos/${repository}/issues/${issue.number}/comments?per_page=100`];
  const listed = run.json('gh', args, IssueComments);
  if ('refusal' in listed) return listed;
  const pinned = pinnedHash(listed.value.flat(), trusts);
  if ('refusal' in pinned) return pinned;
  const text = `${issue.title}\n${issue.body ?? ''}`;
  return { value: pinned.value === undefined || pinned.value === createHash('sha256').update(text).digest('hex') };
};

// The candidates written by a trusted author whose card, if approved, is unchanged.
const approvedOf = (run: Runner, repository: string, candidates: Issue[], trusts: Trusts): Output<Issue[]> => {
  const approved: Issue[] = [];
  for (const issue of candidates) {
    const trusted = trusts(issue);
    if ('refusal' in trusted) return trusted;
    if (!trusted.value) continue;
    const card = cardHolds(run, repository, issue, trusts);
    if ('refusal' in card) return card;
    if (card.value) approved.push(issue);
  }
  return { value: approved };
};

// The head branches of the merged pull requests and of the open ones from the repository itself: anyone can open one
// from a fork.
const branchesOf = (run: Runner, repository: string): Output<string[]> => {
  const args = ['pr', 'list', '-R', repository, '--state', 'all', '--limit', '1000'];
  const pulls = run.json('gh', [...args, '--json', 'headRefName,state,isCrossRepository'], Branches);
  if ('refusal' in pulls) return pulls;
  return {
    value: pulls.value
      .filter(({ state, isCrossRepository }) => state === 'MERGED' || (state === 'OPEN' && !isCrossRepository))
      .map(({ headRefName }) => headRefName),
  };
};

// The issues the coordinator may pick, as its precheck filters them: open, with the start label and every issues.labels
// entry, no held label, named by no open owner question that waits on it, no merged pull request or open one from the
// repository with a <type>/<number>-<slug> branch, written by a trusted author, and no card edited after its approval.
const pickableOf = (run: Runner, repository: string, policy: Policy): Output<Issue[]> => {
  if (policy.startLabel === undefined) return { value: [] };
  const labels = [policy.startLabel, ...(policy.issues?.labels ?? [])];
  const query = `state=open&per_page=100&labels=${labels.map(encodeURIComponent).join(',')}`;
  const listed = run.json('gh', ['api', '--paginate', '--slurp', `repos/${repository}/issues?${query}`], Issues);
  if ('refusal' in listed) return listed;
  const branches = branchesOf(run, repository);
  if ('refusal' in branches) return branches;
  const writes = writersOf(run, repository);
  const held = heldOf(run, repository, policy, writes);
  if ('refusal' in held) return held;
  // GitHub compares label names without case.
  const names = (issue: Issue) => issue.labels.map(({ name }) => name.toLowerCase());
  const candidates = listed.value
    .flat()
    .filter(
      (issue) =>
        issue.pull_request === undefined &&
        labels.every((label) => names(issue).includes(label.toLowerCase())) &&
        !names(issue).some((name) => HELD.has(name)) &&
        !held.value.has(issue.number) &&
        !branches.value.some((branch) => branch.includes(`/${issue.number}-`)),
    );
  return approvedOf(run, repository, candidates, (written) => trustedAuthor(written, policy, writes));
};

// The issues the coordinator may pick, in pick order: by Priority, then oldest first.
const readyOf = (run: Runner, repository: string, policy: Policy): Output<Project['ready']> => {
  const startable = pickableOf(run, repository, policy);
  if ('refusal' in startable) return startable;
  const levels = priorities(
    run,
    repository,
    startable.value.map(({ number }) => number),
  );
  if ('refusal' in levels) return levels;
  const ordered = startable.value
    .map((issue) => ({ issue, priority: levels.value.get(issue.number) ?? null, at: Date.parse(issue.created_at) }))
    .toSorted((a, b) => rank(a.priority) - rank(b.priority) || a.at - b.at);
  return {
    value: ordered.map(({ issue: { number, title, html_url: url }, priority }) => ({ number, title, url, priority })),
  };
};

// cedarloom.json on the default branch; without one, the defaults name no start label, so nothing is ready.
const policyOf = (repository: string, file: { text: string | null } | null): Output<Policy> => {
  if (file === null) return { value: {} };
  const invalid: Output<never> = { refusal: { code: 'policy.invalid', params: { repository } } };
  if (file.text === null) return invalid;
  let value: unknown;
  try {
    value = JSON.parse(file.text);
  } catch {
    return invalid;
  }
  const parsed = Policy.safeParse(value);
  return parsed.success ? { value: parsed.data } : invalid;
};

const checksOf = (checks: z.infer<typeof Check>[]): PullRequest['checks'] => {
  if (checks.length === 0) return 'none';
  if (checks.some(({ conclusion, state }) => FAILING.has(conclusion ?? state ?? ''))) return 'failing';
  const waiting = checks.some(
    ({ status, state }) => (status !== undefined && status !== 'COMPLETED') || WAITING.has(state ?? ''),
  );
  return waiting ? 'pending' : 'passing';
};

const pullRequestsOf = (run: Runner, repository: string): Output<PullRequest[]> => {
  const args = ['pr', 'list', '-R', repository, '--state', 'open', '--limit', '100'];
  const listed = run.json(
    'gh',
    [...args, '--json', 'number,title,url,isDraft,reviewDecision,statusCheckRollup'],
    PullRequests,
  );
  if ('refusal' in listed) return listed;
  return {
    value: listed.value.map(({ number, title, url, isDraft, reviewDecision, statusCheckRollup }) => ({
      number,
      title,
      url,
      draft: isDraft,
      checks: checksOf(statusCheckRollup ?? []),
      review: REVIEW.get(reviewDecision ?? '') ?? 'none',
    })),
  };
};

const projectOf = (run: Runner, repository: string): Output<Project> => {
  // On GitHub, HEAD is the default branch, so the policy comes from the head whose checks are read.
  const selection =
    'defaultBranchRef { name target { ... on Commit { statusCheckRollup { state } } } } policy: object(expression: "HEAD:cedarloom.json") { ... on Blob { text } }';
  const branch = run.json('gh', graphql(repository, selection), Branch);
  if ('refusal' in branch) return branch;
  const { defaultBranchRef, policy: file } = branch.value.data.repository;
  const { name, target } = defaultBranchRef;
  const policy = policyOf(repository, file);
  if ('refusal' in policy) return policy;
  const ready = readyOf(run, repository, policy.value);
  if ('refusal' in ready) return ready;
  const pullRequests = pullRequestsOf(run, repository);
  if ('refusal' in pullRequests) return pullRequests;
  const defaultBranchRed = RED.has(target.statusCheckRollup?.state ?? '');
  return {
    value: { repository, defaultBranch: name, defaultBranchRed, ready: ready.value, pullRequests: pullRequests.value },
  };
};

/** Per repository, a project of its own: ready issues in pick order, open pull requests and the default branch's checks. */
export const runsState = (request: RepositoriesRequest): Answer<RunsState> => {
  const run = runnerOf(request.exec, request.cwd);
  const repositories = repositoriesOf(run, request.repositories);
  if ('refusal' in repositories) return stopped([repositories.refusal]);
  const projects: Project[] = [];
  for (const repository of repositories.value) {
    const project = projectOf(run, repository);
    if ('refusal' in project) return stopped([project.refusal]);
    projects.push(project.value);
  }
  return { result: { projects }, findings: [], refusals: [] };
};
