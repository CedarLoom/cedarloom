// What the watcher reads and writes of one issue before a run starts on it: its risk class, model override, labels, blockers and claim.
import type { Usage } from '@cedarloom/config/account-usage';
import { configFacts, type Facts, overrideLabel } from '@cedarloom/config/config';
import { issueRisk } from '@cedarloom/config/flow';
import { classModels, labelSources, type OverrideStep, resolveRunModels, type RunModels, shownIgnored, type Source, storedSources } from '@cedarloom/config/model-override';
import type { Editor, LabelHistory, Post } from '@cedarloom/contracts/tracker';
import { fold } from '@cedarloom/shared/fold';
import { rankOf, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { keysOf } from '../caps.mts';
import { type Config, dropLabel, key, labelsOf, message, note, ownRepository, type Poll, TASKS, trackerOf } from '../common.mts';
import { toOwner } from '../ends.mts';
import type { AnyCandidate } from '../model-servers.mts';
import { clearExpired, readOverrides, type Stored, storedOf } from '../overrides.mts';
import { labelRisk } from '../ready.mts';
import { issueHome, openFlowRuns } from '../runs/facts.mts';
import { read as readTasks } from '../tasks.mts';

// The config facts of a worker brief for the build candidate admitted() picked (config.mts configFacts), with the usage reading
// it picked by, none without one, as startWorker then starts nothing. cfg is the loader's JSON of the whole resolved config, of
// which Config types what the watcher reads.
export const factsOf = (cfg: Config, { candidate, usage }: { candidate: AnyCandidate | null; usage?: Usage }) => (candidate && usage ? configFacts(cfg as unknown as Facts, candidate.agent, usage) : '');
// The branch a shape run records, which it never pushes: a ready issue's branch starts with feat/ or fix/ (ready.mts branchOf), so it names
// the run's start (flowEnded).
export const shapeBranch = (n: number) => `shape/${n}`;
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
// The class of issue n of home over its Risk line by its risk labels (labelRisk): a lower one counts only on the repository's own
// tracker (inside), where the watcher's login added it last (ownerAdded); an outside tracker's accounts are never the watcher's.
export const taskRisk = (home: string, inside: boolean, n: number, body: string, labels: string[], poll: Pick<Poll, 'self'>) =>
  labelRisk(issueRisk(body), labels, labelsOf(home).risk, (label) => inside && ownerAdded(home, n, label, poll));
// Whether the watcher's login added label to issue or pull request n of repo last, the label unchanged since, as a rename to it would
// change it; a provider that cannot date a label's change never says so (packages/contracts/src/tracker.mts LabelHistory).
export function ownerAdded(repo: string, n: number, label: string, poll: Pick<Poll, 'self'>) {
  const last = trackerOf(repo).labelled([{ repo, number: n }])[0]?.added.filter((e) => e.label.toLowerCase() === label.toLowerCase()).at(-1);
  return last !== undefined && Date.parse(last.labelUpdatedAt) <= Date.parse(last.at) && last.actor?.toLowerCase() === (poll.self ||= ownRepository().login()).toLowerCase();
}
export const labelerOf = (repo: string, label: string, poll: Poll) => (n: number, updatedAt: string) => {
  const at = `${key(repo, n)} ${label.toLowerCase()}`;
  const known = poll.labelers.get(at);
  if (known?.updatedAt === updatedAt) return known.login;
  const login = trackerOf(repo).timeline(repo, n)
    .filter((e) => e.event === 'labeled' && e.label?.toLowerCase() === label.toLowerCase()).at(-1)?.actor ?? null;
  poll.labelers.set(at, { updatedAt, login });
  return login;
};
// Each label, once per watcher run, without --force, so an owner's color and description stay.
export function createLabels(repo: string, labels: (readonly [string, string])[], poll: Poll) {
  const labelKey = `${repo.toLowerCase()} ${labels[0]![0].toLowerCase()}`;
  if (poll.readyLabelled.has(labelKey)) return;
  for (const [name, description] of labels) try { trackerOf(repo).createLabel(repo, { name, description, color: 'ededed' }); } catch (e) {
    if (!/already exists/.test(String((e as { stderr?: string }).stderr ?? ''))) throw e;
  }
  poll.readyLabelled.add(labelKey);
}
// Not picked again: an issue whose body's author is not trusted goes to the owner, without its text. Gives why, for the log.
export function bodyToOwner(repo: string, n: number, item: Post & { editors?: Editor[] }, ready: string, queued: boolean) {
  const by = item.author ?? 'a deleted account';
  const why = `its body is by ${by}, whose text does not count, or its title or body was edited by an account whose text does not`;
  // needs-human first: a failed call keeps the label, so the next poll tries again, and needs-human alone already holds it.
  toOwner(repo, n, `No CedarLoom worker started for this issue: ${why}`, ready, queued, null);
  dropLabel(repo, n, 'issue', ready);
  return `${why}; labelled ${labelsOf(repo).needsHuman}`;
}
// The open issues that block issue n of repo, as owner/repo#number, read on every read: closing a blocker need not change the issue.
// key: the tracker writes its issues as KEY-number.
export const openBlockers = (repo: string, n: number, key = false) => trackerOf(repo).blockers(repo, n, true).filter((b) => b.state === 'OPEN')
  .map((b) => (key ? `${b.repo}-${b.number}` : `${b.repo}#${b.number}`));
