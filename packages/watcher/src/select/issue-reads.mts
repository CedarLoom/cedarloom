// What the watcher reads and writes of one issue before a run starts on it: its risk class, model override, labels, blockers and claim.
import type { Usage } from '@cedarloom/config/account-usage';
import { configFacts, type Facts, overrideLabel } from '@cedarloom/config/config';
import { labelRisk } from '@cedarloom/config/flow';
import { classModels, labelSources, type OverrideStep, resolveRunModels, type RunModels, shownIgnored, type Source, storedSources } from '@cedarloom/config/model-override';
import { ISSUE_PROVIDERS, type LabelHistory, type ListedIssue, type Post } from '@cedarloom/contracts/tracker';
import { fold } from '@cedarloom/shared/fold';
import type { AwaitedTicket } from '@cedarloom/shared/issue-text';
import { whoseWork } from '@cedarloom/shared/order';
import { authorLogin } from '@cedarloom/shared/precheck';
import { rankOf, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { fromOutside } from '@cedarloom/shared/thread';
import { issueLoginAt } from '../branch-rules.mts';
import { keysOf } from '../caps.mts';
import { type Config, dropLabel, key, labelsOf, message, namesOf, note, type Poll, repositoryOf, TASKS, trackerOf } from '../common.mts';
import { toOwner } from '../ends.mts';
import { OUTSIDE, startAnyway } from '../issue-trust.mts';
import type { AnyCandidate } from '../model-servers.mts';
import { clearExpired, readOverrides, type Stored, storedOf } from '../overrides.mts';
import { refOf } from '../queue.mts';
import type { Holding } from '../ready.mts';
import { issueHome, openFlowRuns } from '../runs/facts.mts';
import { read as readTasks } from '../tasks.mts';

// The config facts of a worker brief for the build candidate admitted() picked (config.mts configFacts), with the usage reading
// it picked by, none without one, as startWorker then starts nothing. cfg is the loader's JSON of the whole resolved config, of
// which Config types what the watcher reads. risk: the class of the worker's task.
export const factsOf = (cfg: Config, { candidate, usage }: { candidate: AnyCandidate | null; usage?: Usage }, risk: Risk) => (candidate && usage ? configFacts(cfg as unknown as Facts, candidate.agent, usage, risk) : '');
// The label roles beside ready whose label starts a flow run of an issue, each by its default trigger of the same name.
export const LABEL_RUNS = ['refine', 'shape'] as const;
export type LabelRun = (typeof LABEL_RUNS)[number];
// The branch such a run records, which it never pushes: a ready issue's branch starts with feat/ or fix/ (ready.mts branchOf), so it names
// the run's start (labelRunOf).
export const labelRunBranch = (role: LabelRun, n: number) => `${role}/${n}`;
// The role whose label started the run of issue n on branch, or null for a ready issue's and any other run.
export const labelRunOf = (branch: string | null, n: number): LabelRun | null => LABEL_RUNS.find((role) => branch === labelRunBranch(role, n)) ?? null;
// The newest 100 open issues of repo that carry label.
export const labelledIssues = (repo: string, label: string) => trackerOf(repo).list(repo, { state: 'open', label, limit: 100 });
// Those of labelledIssues the watcher may take, by whoseWork: all, or those assigned to its login, with mine-and-shared also those assigned to nobody.
export function takeableIssues(repo: string, label: string, cfg: Config, poll: Poll): ListedIssue[] {
  const issues = labelledIssues(repo, label);
  const whose = whoseWork(cfg, repo);
  if (whose === 'all') return issues;
  const me = authorLogin(issueLoginAt(repo, poll));
  return issues.filter((i) => i.assignees?.some((a) => authorLogin(a) === me) || (whose === 'mine-and-shared' && i.assignees?.length === 0));
}
// The issues of repo, a repository or an outside tracker, an open flow run holds, also one whose claim was not labelled: not read again.
export const takenIn = (repo: string) => new Set(openFlowRuns().flatMap((r) => (sameRepo(issueHome(r), repo) ? [r.issue, ...(r.batch?.issues ?? [])] : [])));
// The higher of two risk classes; b may be absent.
export const higher = (a: Risk, b?: Risk): Risk => (b !== undefined && rankOf(b, RISKS) > rankOf(a, RISKS) ? b : a);
// Who last added label to an issue, from the timeline, read again only once the issue changed.
// Whether a label of home is a model override label: of the model, effort or vendor prefix (labels.model, labels.effort, labels.vendor).
export const isOverrideLabel = (home: string, name: string) => {
  const { model, effort, vendor } = labelsOf(home);
  return overrideLabel({ model: [fold(model)], effort: [fold(effort)], vendor: [fold(vendor)] }, name);
};
// The model override of issue n of home, task as the queue writes it (model-override.mts): the owner's stored one (overrides.json),
// which replaces its labels, else its labels. Each label of the model, effort or vendor prefix counts where a
// login trusted accepts (write access, or trustedAuthors) added it last, while no job of the task ran (its ended jobs in tasks.jsonl,
// its jobs not handled); the rest are ignored, each logged. The label history is read only for an issue with such a label; null where
// it or overrides.json cannot be read, so the start waits for the next poll rather than lose the override.
export function runModels(home: string, n: number, task: string, labels: string[], risk: Risk, cfg: Config, trusted: (login: string) => boolean, poll: Poll): RunModels | null {
  const at = `${task} model override`;
  // The owner's override on this machine (overrides.json): above any label. A file that cannot be read holds the start.
  let stored: Stored | undefined;
  try {
    const gone = clearExpired();
    for (const g of gone) note(poll, `${g} model override`, 'expired and cleared');
    stored = storedOf(readOverrides(), task);
  } catch (e) {
    note(poll, at, `not read: ${message(e)}`, 'warn');
    return null;
  }
  const marked = labels.filter((l) => isOverrideLabel(home, l));
  let sources: Source[] = [];
  let ignored: { what: string; why: string }[] = [];
  if (stored) {
    // The stored override replaces the labels whole, so no label's step pick outranks it.
    const own = storedSources(stored.texts, stored.from);
    if ('problems' in own) ignored = own.problems.map((p) => shownIgnored({ what: `${stored.from}: ${p.what}`, why: p.why }));
    else sources = own;
    ignored = [...ignored, ...marked.map((l) => shownIgnored({ what: l, why: 'the override set with cedarloom model replaces the labels' }))];
  } else if (marked.length) {
    let added: LabelHistory['added'];
    try {
      const item = trackerOf(home).labelled([{ repo: home, number: n }])[0];
      // An item a partial answer lacks is no empty history: the start waits for the next poll.
      if (!item) { note(poll, at, 'not read: the label history has no entry for it', 'warn'); return null; }
      added = item.added;
    } catch (e) {
      note(poll, at, `not read: ${message(e)}`, 'warn');
      return null;
    }
    // The task's jobs: the issue's, and those of its pull requests (caps.mts keysOf), as the uncapped label's window takes them.
    const key = `${home.toLowerCase()}#${n}`;
    const ends = readTasks(TASKS).flatMap((e) => (e.event === 'ended' ? [e] : []));
    const ofIssue = (e: { repo: string; tracker?: string | undefined; issue?: number | null | undefined }) => sameRepo(e.tracker ?? e.repo, home) && e.issue === n;
    const prs = new Set([...ends.filter((e) => ofIssue(e) && e.pr !== null), ...poll.jobs.filter((j) => j.pr !== undefined && keysOf(j, poll.jobs).includes(key))].map((e) => `${e.repo.toLowerCase()}#${e.pr}`));
    const ran = [
      ...ends.filter((e) => ofIssue(e) || (e.pr !== null && prs.has(`${e.repo.toLowerCase()}#${e.pr}`))).map((e) => [Date.parse(e.start), Date.parse(e.at)]),
      ...poll.jobs.filter((j) => !j.handled && keysOf(j, poll.jobs).includes(key)).map((j) => [Date.parse(j.started), Infinity]),
    ];
    ({ sources, ignored } = labelSources(labels, labelsOf(home), added, trusted, (time) => ran.some(([from = 0, to = 0]) => Date.parse(time) >= from && Date.parse(time) <= to)));
  }
  if (!sources.length && !ignored.length) return {};
  const models = resolveClass(sources, cfg, risk);
  const all = [...ignored, ...(models.ignored ?? [])];
  if (all.length) note(poll, at, `ignored: ${all.map((i) => `${i.what}: ${i.why}`).join('; ')}`, 'warn');
  return all.length ? { ...models, ignored: all } : models;
}
// The models sources set at risk under cfg: the class's candidates of each step role are their base and floor. Review's are its
// reviewers' that run a worker, else build's (command reviewers only); verify's floor also counts review's, as a recheck merge step
// runs on them.
export function resolveClass(sources: Source[], cfg: Pick<Config, 'models' | 'agents' | 'grades'>, risk: Risk, steps?: readonly OverrideStep[]): RunModels {
  const { bases, floors } = classModels(cfg.models, risk);
  return resolveRunModels(sources, bases, risk, { agents: cfg.agents, grades: cfg.grades }, floors, steps);
}
// The class of an issue or pull request of home by its risk labels (labelRisk), high without one.
export const taskRisk = (home: string, labels: string[]): Risk => labelRisk(labels, [labelsOf(home).risk]) ?? 'high';
export const labelerOf = (repo: string, label: string, poll: Pick<Poll, 'labelers'>) => (n: number, updatedAt: string) => {
  const at = `${key(repo, n)} ${label.toLowerCase()}`;
  const known = poll.labelers.get(at);
  if (known?.updatedAt === updatedAt) return known.login;
  const login = trackerOf(repo).timeline(repo, n)
    .filter((e) => e.event === 'labeled' && e.label?.toLowerCase() === label.toLowerCase()).at(-1)?.actor ?? null;
  poll.labelers.set(at, { updatedAt, login });
  return login;
};
// Creates those of labels that repo lacks. Its labels are read once per watcher run, again after a failed creation, and one that is there
// stays as it is. A tracker where a label exists once an item carries it (createLabel emulated) needs neither.
export function createLabels(repo: string, labels: readonly (readonly [string, string])[], poll: Pick<Poll, 'labelled' | 'readyLabelled'>) {
  if (ISSUE_PROVIDERS[namesOf(repo).issues]?.support.createLabel?.level === 'emulated') return;
  const at = repo.toLowerCase(), labelKey = (name: string) => `${at} ${name.toLowerCase()}`;
  if (!poll.labelled.has(at)) {
    for (const name of trackerOf(repo).labelNames(repo) ?? []) poll.readyLabelled.add(labelKey(name));
    poll.labelled.add(at);
  }
  for (const [name, description] of labels) {
    if (poll.readyLabelled.has(labelKey(name))) continue;
    // Created since that read, or past what one read lists.
    try { trackerOf(repo).createLabel(repo, { name, description, color: 'ededed' }); } catch (e) {
      if (!/already exists/.test(String((e as { stderr?: string }).stderr ?? ''))) {
        poll.labelled.delete(at);
        for (const known of poll.readyLabelled) if (known.startsWith(`${at} `)) poll.readyLabelled.delete(known);
        throw e;
      }
    }
    poll.readyLabelled.add(labelKey(name));
  }
}
// Not picked again: an issue whose text does not count (issue-trust.mts) goes to the owner, without its text; one with the outside line keeps its labels, as it starts once the owner removed the line. Gives why, for the log.
export function textToOwner(repo: string, n: number, item: Post, ready: string, queued: boolean) {
  if (fromOutside(item.body)) return OUTSIDE;
  const why = `its body is by ${item.author ?? 'a deleted account'}, whose text does not count, or its title or body was edited by an account whose text does not`;
  // needs-human first: a failed call keeps the label, so the next poll tries again, and needs-human alone already holds it.
  toOwner(repo, n, `No CedarLoom worker started for this issue: ${why}`, ready, queued, null, undefined, startAnyway(repo, item, queued ? 'leave it queued' : `add \`${ready}\` again`));
  dropLabel(repo, n, 'issue', ready);
  return `${why}; labelled ${labelsOf(repo).needsHuman}`;
}
// How a blocker was closed without its work done, by the stateReason that says so. Any other reason, and none, frees what it blocked.
const DROPPED: Record<string, string> = { NOT_PLANNED: 'closed as not planned', DUPLICATE: 'closed as a duplicate' };
// The issues that hold issue n of repo back, the open and the dropped ones, each ref as owner/repo#number, read on every read: closing a
// blocker need not change the issue. key: the tracker writes its issues as KEY-number.
export const holdingBlockers = (repo: string, n: number, key = false): Holding[] => trackerOf(repo).blockers(repo, n, true).flatMap((b) => {
  const dropped = b.state === 'OPEN' ? null : DROPPED[b.stateReason ?? ''];
  return dropped === undefined ? [] : [{ ref: refOf(b.repo, b.number, key), dropped }];
});
// What a ticket item of a Starts after line still waits for, or null, read on every ready read. closed: the ticket was closed as holdingBlockers
// frees one. released: the newest merged pull request of its repository that closes it is in the newest release too. A failed read holds it
// with its error. The state comes first, so a ticket that is open costs one read.
export function ticketHold({ ref, until }: AwaitedTicket): string | null {
  const [, repo = '', number = ''] = /^(.+)#(\d+)$/.exec(ref) ?? [], n = Number(number);
  const waits = (why: string) => `${ref} ${until} (${why})`;
  try {
    const tracker = trackerOf(repo);
    const found = tracker.closing(repo, n);
    if (found === null) return waits('no such ticket, or the watcher cannot read it');
    if (found.state === 'OPEN') return waits('the ticket is open');
    const dropped = DROPPED[tracker.view(repo, n).stateReason ?? ''];
    if (dropped !== undefined) return waits(dropped);
    if (until === 'closed') return null;
    const { repo: name, issues } = tracker.solved(repo, [n]);
    const commit = issues.get(n)?.closedBy.filter((p) => p.merged && sameRepo(p.baseRepository, name)).toSorted((a, b) => (a.mergedAt ?? '').localeCompare(b.mergedAt ?? '')).at(-1)?.mergeCommit;
    if (!commit) return waits(`no merged pull request of ${repo} closed it`);
    const tag = repositoryOf(repo).latestRelease(repo);
    if (tag === null) return waits(`${repo} has no release`);
    return ['ahead', 'identical'].includes(repositoryOf(repo).compareStatus(repo, commit, tag, true)) ? null : waits(`its pull request is not in ${tag}, the newest release`);
  } catch (e) { return waits(`the watcher cannot read it: ${message(e)}`); }
}
