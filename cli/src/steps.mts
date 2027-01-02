// The owner's open steps across the watched repositories: pull requests to merge or to look at, owner issues and the machine's own.
import { isAbsolute } from 'node:path';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { REPOSITORY } from '@cedarloom/hosts/host';
import { entryOf, refOf } from '@cedarloom/watcher/queue';
import { Usage } from './arguments.mts';
import { below, configuredHosts, host, hostEach, installRead, itemAt, type Labels, labelsFor, labelsOf, MARKETPLACE, otherIssueHosts, PLUGIN, pluginScript, PLUGIN_AGENTS, type PluginAgent, pluginInstall, resolving, scriptIn, VERSION, versionOf, watcherAsync } from './plugin.mts';
import { takenByMerge } from './open-pulls.mts';
import { readPolledPulls } from './polled-pulls.mts';
import { onPath, started } from './process.mts';
import { backText, blocked, comesBack, labelled, mergeable, mergesHere, openPrs, ownersMerge, prOf, prs, readPolledOnly, scriptGate, UNMERGEABLE } from './pulls.mts';
import { releasedTag } from './release.mts';
import { problems, watchedRepos } from './repositories.mts';
import { queuedIssues } from './starts.mts';
import { storedAnswer, storedEach, storedLogin } from './stored.mts';
import { type Doc, printable, same, warn } from './values.mts';
import { endedByUpdate, watcherNotes } from './watcher-state.mts';
import { listsAll, ownIssues } from './whose.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The owner's steps: each kind finds its open steps from live state and checks one again when the script runs it. A kind with a
// command runs in the script after a y/N, one of the merge kind in cedarloom merge instead; one with a page is printed at the script's
// end. A new kind is one entry of TODO_KINDS; local, a kind whose steps the files of this machine give.
type OpenQuestion = { id: string; text?: string; recommended?: string; options: { letter: string; label: string; recommended?: boolean }[] };
export type Step = { kind: string; target: string; reason: string; command?: string[]; page?: string; sensitive?: string[]; unblocks?: number; createdAt?: string | null } & Asked;
// When a step last asked for the owner, where its read gives a time, and the open question of its issue or pull request, or the text of its plan.
type Asked = { at?: string; question?: OpenQuestion; title?: string; text?: string; textHash?: string; risk?: string };
type Kind = { id: string; targets: (notRead: (text: string) => void, refresh?: boolean) => Promise<string[]>; open: (target: string) => Promise<string | null>; command?: (target: string) => Promise<string[] | null>; page?: (target: string) => Promise<string | null>; sensitive?: (target: string) => Promise<string[]>; createdAt?: (target: string) => Promise<string | null>; asked?: (target: string) => Promise<Asked>; local?: true };

// The page of the watcher's note key: of a config file it cannot read, whose errors may quote an example link, the page on the config; of a
// red fix, the last link, as its worker's words come before the checks page; else the first link. A line without a link gets the page on the config too.
const CONFIG_PAGE = 'https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/config.md';
function notePage(key: string, text: string): string {
  const links = isAbsolute(key) ? [] : text.match(/https?:\/\/[^\s,<>"`{}|\\^]+/g) ?? [];
  // The mark after a link belongs to the line.
  return links.at(key.endsWith(' red fix') ? -1 : 0)?.replace(/[.:;]+$/, '') ?? CONFIG_PAGE;
}

// Why the watcher waits for the owner's start, by its status; null while it runs.
export function watcherStep(status: Doc): string | null {
  if (status['running'] === true) return null;
  return endedByUpdate(status) ? 'the watcher is not running: an update ended it and did not start it again' : 'the watcher is not running';
}

export const TODO_KINDS: Kind[] = [
  {
    // The repository host's login, as doctor checks it; the user logs in with the host's own CLI, as the page of the providers says.
    id: 'login', targets: async () => [''],
    open: async () => { try { await storedLogin(); return null; } catch (e) { return printable((e as Error).message); } },
    page: async () => 'https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/index.md#support',
  },
  {
    // The login of each issue provider whose host is not the repository provider's, by its providers.issueMap key where it has one; doctor checks it too.
    id: 'issue-login', targets: async () => (otherIssueHosts(await resolving())).map(({ name, key }) => key ?? name),
    open: async (t) => { try { await host<string>('issues', 'login', (await resolving()).issueMap?.[t] ? t : null); return null; } catch (e) { return printable((e as Error).message); } },
    page: async () => 'https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/index.md#support',
  },
  {
    // A plugin that is not installed is doctor's.
    id: 'plugin-update', targets: async () => (pluginInstall() ? [''] : []), command: async () => ['cedarloom', 'update'],
    open: async () => {
      const own = pluginInstall();
      const kept = storedAnswer('page', 'release', null, [])?.value;
      const latest = versionOf(typeof kept === 'string' ? kept : await releasedTag(60_000));
      if (!own || !latest) throw new Error(own ? `no version in the latest release tag of ${REPOSITORY}` : `${PLUGIN}@${MARKETPLACE} is not installed`);
      const have = versionOf(own.version);
      return !have || below(have, latest) ? `${PLUGIN} ${own.version} is installed, ${latest.join('.')} is released` : null;
    },
  },
  {
    // A host the user config's agents name, with its CLI, whose install is missing or at another version: its workers load it.
    id: 'host-plugin', local: true, targets: async () => configuredHosts().filter((h) => onPath(PLUGIN_AGENTS[h].program)), command: async () => ['cedarloom', 'update'],
    open: async (h) => {
      if (!Object.hasOwn(PLUGIN_AGENTS, h)) throw new Usage(`no host ${printable(h)}: one of ${Object.keys(PLUGIN_AGENTS).join(', ')}`);
      const at = (await installRead(h as PluginAgent))?.version; return at === VERSION ? null : `${PLUGIN} ${VERSION} is not installed in ${PLUGIN_AGENTS[h as PluginAgent].name}${at ? ` (${at} is)` : ''}, which the agents of your config name`;
    },
  },
  {
    id: 'watcher', local: true, targets: async () => (pluginInstall() ? [''] : []), command: async () => ['cedarloom', 'start'],
    open: async () => watcherStep(await watcherAsync('status')),
  },
  {
    // A green pull request the watcher leaves to the owner: cedarloom merge merges it, or, with the needs-human label for more than the
    // merge itself, the owner by hand.
    id: 'merge', local: true, targets: openPrs,
    open: async (t) => {
      const [repo, , pr] = await prOf(t);
      const l = await labelsFor(repo);
      const bots = await mergeable(repo, pr, l);
      const why = !bots ? null : ownersMerge(pr, l) ?? ((await mergesHere(repo)) ? null : 'nothing merges by itself there');
      return why && printable(`${bots?.length ? `green but for the review bot check(s) ${bots.join(', ')}` : pr.checks.length ? 'green and clean' : 'clean, no checks'}, ${why}${await backText(repo, pr)}: ${pr.url}`);
    },
    sensitive: async (t) => { const [repo, , pr] = await prOf(t); return (await comesBack(repo, pr)) ?? []; },
    command: async (t) => { const [repo, , pr] = await prOf(t); return takenByMerge(pr, t, (await labelsFor(repo)).needsHuman) ? ['cedarloom', 'merge'] : null; },
    page: async (t) => { const [repo, , pr] = await prOf(t); return takenByMerge(pr, t, (await labelsFor(repo)).needsHuman) ? null : pr.url; },
    createdAt: async (t) => { const [, , pr] = await prOf(t); return typeof pr.createdAt === 'string' && pr.createdAt ? pr.createdAt : null; },
    asked: async (t) => { const [repo, , pr] = await prOf(t); return labelled(pr, (await labelsFor(repo)).needsHuman) ? pullAsked(t) : {}; },
  },
  {
    id: 'needs-human', local: true, targets: openPrs,
    open: async (t) => {
      const [repo, n, pr] = await prOf(t);
      const l = await labelsFor(repo);
      if (pr.state !== 'OPEN' || !labelled(pr, l.needsHuman) || labelled(pr, l.session) || await mergeable(repo, pr, l)) return null;
      return `labelled ${printable(l.needsHuman)}: ${pr.mergeStateStatus === 'BLOCKED' ? await blocked(repo, n) : UNMERGEABLE[pr.mergeStateStatus] ?? 'not mergeable yet'}${printable(await backText(repo, pr))}`;
    },
    sensitive: async (t) => { const [repo, , pr] = await prOf(t); return (await comesBack(repo, pr)) ?? []; },
    page: async (t) => { const [, , pr] = await prOf(t); return pr.url; },
    createdAt: async (t) => { const [, , pr] = await prOf(t); return typeof pr.createdAt === 'string' && pr.createdAt ? pr.createdAt : null; },
    asked: (t) => pullAsked(t),
  },
  {
    // A step the running watcher left to the owner (its note held for the owner), as a failed push-only run on a default branch.
    id: 'owner', local: true, targets: async () => [...watcherNotes().values()].filter((n) => n.hold === 'owner' && !PLAN_NOTE.test(n.key)).map((n) => n.key),
    open: async (t) => { const n = watcherNotes().get(t.toLowerCase()); return n?.hold === 'owner' ? n.text : null; },
    page: async (t) => notePage(t, watcherNotes().get(t.toLowerCase())?.text ?? ''),
    asked: async (t) => askedAt(watcherNotes().get(t.toLowerCase())?.at),
  },
  {
    // A ticket whose text waits for the owner's yes before its build, as the watcher's last poll noted it and the ticket says now.
    id: 'plan', local: true, targets: async () => [...watcherNotes().values()].flatMap((n) => { const [, home, number] = (n.hold === 'owner' && PLAN_NOTE.exec(n.key)) || []; return home ? [refOf(home, Number(number), !home.includes('/'))] : []; }),
    open: async (t) => { const plan = await planOf(t); return plan && printable(`its text waits for your yes, risk ${plan.risk}: ${plan.title}; once you read it: cedarloom gate approve ${t} --head ${plan.textHash}`); },
    page: async (t) => (await planOf(t))?.url ?? null,
    asked: async (t) => { const plan = await planOf(t); return plan ? { ...askedAt(plan.at), title: plan.title, text: plan.text, textHash: plan.textHash, risk: plan.risk } : {}; },
  },
  {
    // An open issue that waits for the owner's answer, with its page; one with the deferred label the owner put off.
    id: 'owner-issue', targets: (notRead) => (listedIssues ??= readOwnerIssues(notRead)),
    open: async (t) => {
      const [repo, issue] = await issueOf(t);
      const l = await labelsFor(repo);
      const on = ownerIssueLabels(l).filter((name) => issue.labels.includes(name.toLowerCase()));
      return issue.state === 'OPEN' && on.length && !issue.labels.includes(l.deferred.toLowerCase()) ? printable(`labelled ${on.join(', ')}: ${issue.title}`) : null;
    },
    page: async (t) => (await issueOf(t))[1].url,
    createdAt: async (t) => (await issueOf(t))[1].createdAt,
    asked: async (t) => { const [repo, issue] = await issueOf(t); const l = await labelsFor(repo); return readAsked(t, !issue.labels.includes(l.needsHuman.toLowerCase())); },
  },
];

// The key of the watcher's note on a ticket whose text waits for the owner's yes (readySteps in the plugin's packages/watcher/src/select/ready-issues.mts).
const PLAN_NOTE = /^(.+)#(\d+) plan$/;
// The plan of a ticket that waits, as the watcher's plan command reads it once per run; null where none waits now.
type Plan = { title: string; text: string; url: string; textHash: string; risk: string; at: string };
const plans = new Map<string, Promise<Plan | null>>();
function planOf(target: string): Promise<Plan | null> {
  const read = plans.get(target) ?? watcherAsync<Plan | null>('plan', target);
  plans.set(target, read);
  return read;
}
// The plan step by the watcher's note alone.
const planNote = (target: string) => { const entry = entryOf(target), n = entry && watcherNotes().get(`${entry.tracker}#${entry.n} plan`.toLowerCase()); return n?.hold === 'owner' ? n : undefined; };
// The newest of times that parses, as an ISO time.
function askedAt(...times: (string | null | undefined)[]): Asked {
  const newest = Math.max(...times.map((t) => Date.parse(t ?? '')).filter(Number.isFinite));
  return Number.isFinite(newest) ? { at: new Date(newest).toISOString() } : {};
}
type OpenAsked = OpenQuestion & { at: string };
// The newest of when the label that holds an item was added and when its open question was asked, with that question.
function askedOf(labelled: string | null, open: OpenAsked | null): Asked {
  if (!isObject(open) || typeof open['id'] !== 'string' || !Array.isArray(open['options'])) return askedAt(labelled);
  const { at, ...question } = open;
  return { ...askedAt(at, labelled), question };
}
// readAsked of a pull request: only on GitHub do pull requests share the numbers of the issues, whose provider reads the question.
const pullAsked = async (target: string) => ((await resolving()).providers?.['issues'] === 'github' ? readAsked(target) : {});
// Best-effort read of target: its active structured CedarLoom question through the installed plugin's question.mts open, and the newest
// of that question and the last addition of the label that holds target. decides: that label is the decision label, whose issue
// cedarloom answer takes no letter for, so it has no question.
async function readAsked(target: string, decides = false): Promise<Asked> {
  const folder = pluginInstall()?.folder;
  if (!folder) return {};
  try {
    const { home, n, repo } = await itemAt(target);
    const l = await labelsFor(repo);
    const held = decides ? l.decision : l.needsHuman;
    const kept = storedAnswer('page', 'asked', home, [home, n, held])?.value as { labelled: string | null; open: OpenAsked | null } | undefined;
    if (kept) return askedOf(kept.labelled, decides ? null : kept.open);
    const read = await host<{ needsHuman: { labelled: string | null } }>('issues', 'questionRead', home, home, n, held);
    const label = askedOf(read.needsHuman.labelled, null);
    if (decides) return label;
    const out = await scriptGate(() => started(process.execPath, [scriptIn(folder, 'packages/shared/src/question.mts'), 'open'], { input: JSON.stringify(read) }));
    if (out.status !== 0 || !out.stdout.trim()) return label;
    return askedOf(read.needsHuman.labelled, JSON.parse(out.stdout) as OpenAsked | null);
  } catch {
    return {};
  }
}
// The labels of an issue that waits for the owner.
const ownerIssueLabels = (l: Labels) => [l.needsHuman, l.decision];
type Issue = { title: string; state: string; labels: string[]; url: string; createdAt: string | null };
type ListedIssue = { number: number; title: string; state: string; url: string; labels: { name: string }[]; createdAt?: string | null; assignees?: string[]; author?: string | null };
// Issues by owner/repo#number or KEY-number: the listing's, read once per run.
const issues = new Map<string, Issue>();
let listedIssues: Promise<string[]> | undefined;
// The open issues of the watched repositories labelled with one of ownerIssueLabels, newest first, in the repositories' order, then
// those of the outside trackers providers.issueMap maps to them, whose labels are their repository's: one
// read per repository or tracker and label, the reads at once. One not read is named to notRead and left out.
// Where whoseWork is not all, only the user's own (ownIssues) and those the watcher here works on (heldHere), whoever they are assigned to.
// shortcut: the newest 100 issues of a repository with each label; page when one holds more.
async function readOwnerIssues(notRead: (text: string) => void): Promise<string[]> {
  const cfg = await resolving(), watched = await watchedRepos(cfg, readPolledPulls());
  // The read of the pull requests finds the missing and archived ones, whose issues are no owner step; a failure of it is its own kinds'.
  await openPrs(notRead).catch(() => {});
  const repos = watched.filter((repo) => !problems.has(repo.toLowerCase()));
  const resolvedLabels = await labelsOf(repos);
  const ok: { repo: string; home: string; labels: string[] }[] = [], trackers: typeof ok = [];
  for (const repo of repos) {
    const own = resolvedLabels.get(repo);
    if (!own || own instanceof Error) { notRead(`${repo}: owner issues not read: ${own instanceof Error ? own.message : 'no config printed'}`); continue; }
    ok.push({ repo, home: repo, labels: ownerIssueLabels(own) });
    // A watched repository that is a key too is read once, as itself.
    for (const [key, t] of Object.entries(cfg.issueMap ?? {})) if (same(t.repo, repo) && !watched.some((r) => same(r, key))) trackers.push({ repo, home: key, labels: ownerIssueLabels(own) });
  }
  const asks = (of: typeof ok) => of.flatMap(({ home, labels }) => labels.map((label) => ({ repo: home, args: [home, { state: 'open', label, limit: 100 }] })));
  // The watcher stores no answer of an outside tracker, and a key is no repository whose read todo --json names.
  const [own, outside] = await Promise.all([storedEach<ListedIssue[]>('issues', 'list', asks(ok)), trackers.length ? hostEach<ListedIssue[]>('issues', 'list', asks(trackers)) : []]);
  const read = [...own, ...outside], all = [...ok, ...trackers];
  const held = all.some(({ repo }) => !listsAll(cfg, repo)) ? await heldHere() : new Set<string>();
  const owns = await Promise.all(all.map(({ repo, home }) => ownIssues(repo, home).catch((e: Error) => e)));
  return all.flatMap(({ home, labels }, r) => {
    const lists = labels.map((_, l) => read[r * labels.length + l]);
    const failed = lists.find((list) => list instanceof Error || list === undefined);
    if (failed !== undefined) {
      notRead(`${home}: owner issues not read: ${(failed as Error | undefined)?.message ?? 'no answer'}`);
      return [];
    }
    const found = new Map((lists as ListedIssue[][]).flat().map((i) => [i.number, i])), isOwn = owns[r]!;
    if (isOwn instanceof Error) {
      notRead(`${home}: your owner issues not told from others: ${isOwn.message}`);
      return [];
    }
    return [...found.values()].filter((i) => isOwn(i) || held.has(refOf(home, i.number, !home.includes('/')).toLowerCase())).sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')).map((i) => {
      const target = refOf(home, i.number, !home.includes('/'));
      issues.set(target, issueIn(i));
      return target;
    });
  });
}
// The issues the owner's queue and the open flow runs of this machine hold, in lower case as refOf writes them.
async function heldHere(): Promise<Set<string>> {
  const out = await scriptGate(() => started(process.execPath, [pluginScript('packages/watcher/src/run-show.mts'), 'list', '--json']));
  if (out.status !== 0) throw new Error(`flow runs not read: ${out.stderr.trim()}`);
  const { runs } = JSON.parse(out.stdout) as { runs: { repo: string | null; tracker: string | null; issue: number | null }[] };
  const refs = runs.flatMap(({ repo, tracker, issue }) => { const home = tracker ?? repo; return home && issue !== null ? [refOf(home, issue, !home.includes('/'))] : []; });
  return new Set([...queuedIssues(), ...refs].map((ref) => ref.toLowerCase()));
}
const issueIn = (i: Omit<ListedIssue, 'number'>): Issue => ({ title: i.title, state: i.state, url: i.url, labels: i.labels.map((l) => l.name.toLowerCase()), createdAt: typeof i.createdAt === 'string' && i.createdAt ? i.createdAt : null });
// An issue as owner/repo#number or KEY-number, with the repository whose labels it takes: the listing's, or the one the script checks.
async function issueOf(target: string): Promise<[string, Issue]> {
  const { home, n, repo } = await itemAt(target);
  return [repo, issues.get(target) ?? issueIn(await host<ListedIssue>('issues', 'read', home, home, n))];
}
const isItemTarget = (target: string) => { const m = /^(.+)#(\d+)$/.exec(target); return Boolean(m?.[1] && REPO_NAME.test(m[1])); };
// Every kind of kinds and target reads at once; the steps keep the order of TODO_KINDS and of each kind's targets.
export async function openSteps(notRead = warn, refresh = false, kinds = TODO_KINDS, includeQuestions = false): Promise<Step[]> {
  const found = await Promise.all(kinds.map(async (kind): Promise<Step[]> => {
    let targets: string[];
    try { targets = await kind.targets(notRead, refresh); } catch (e) { notRead(`${kind.id}: not read: ${(e as Error).message}`); return []; }
    const steps = await Promise.all(targets.map(async (target): Promise<Step[]> => {
      try {
        const reason = await kind.open(target);
        if (reason === null) return [];
        const sensitive = (await kind.sensitive?.(target)) ?? [];
        const command = (await kind.command?.(target)) ?? null, page = (await kind.page?.(target)) ?? null;
        const createdAt = kind.createdAt ? await kind.createdAt(target) : undefined;
        const asked = includeQuestions ? await kind.asked?.(target) : undefined;
        return [{ kind: kind.id, target, reason, ...(command ? { command } : {}), ...(page ? { page } : {}), ...(sensitive.length ? { sensitive } : {}), ...(createdAt !== undefined ? { createdAt } : {}), ...asked }];
      } catch (e) { notRead(`${kind.id} ${target}: not read: ${(e as Error).message}`); return []; }
    }));
    return steps.flat();
  }));
  // Resolve createdAt for item targets of kinds without their own createdAt callback after all concurrent listings settle.
  const cachedCreated = new Map<string, string | null>();
  for (const [k, pr] of prs) cachedCreated.set(k.toLowerCase(), typeof pr.createdAt === 'string' && pr.createdAt ? pr.createdAt : null);
  for (const [k, issue] of issues) if (!cachedCreated.has(k.toLowerCase())) cachedCreated.set(k.toLowerCase(), issue.createdAt);
  return found.flat().map((step) => (step.createdAt === undefined && isItemTarget(step.target)
    ? { ...step, createdAt: cachedCreated.get(step.target.toLowerCase()) ?? null }
    : step));
}
// The steps the watcher's last poll and the other files of this machine give, without what a read of the host adds to them: their question, the text of a
// plan, and the issues they unblock.
export function localSteps(): Promise<Step[]> {
  readPolledOnly();
  const kinds = TODO_KINDS.filter((kind) => kind.local).map((kind) => (kind.id !== 'plan' ? kind
    : { ...kind, open: async (t: string) => (planNote(t) ? 'its text waits for your yes' : null), page: async (t: string) => notePage(t, planNote(t)?.text ?? '') }));
  return openSteps(warn, false, kinds);
}
// steps with the open issues each one's issue or pull request blocks (unblocks: an issue's own, a pull request's summed over the issues
// it closes), those that unblock the most first; steps without a target (setup) stay ahead, and equal ones keep their order. The reads
// run at once; an item not read is named to notRead and its step counts none.
export async function byUnblocked(steps: Step[], notRead: (text: string) => void): Promise<Step[]> {
  const items = new Map<string, { repo: string; n: number; pr: boolean }>();
  for (const s of steps) {
    const m = /^(.+)#(\d+)$/.exec(s.target);
    if (m?.[1] && REPO_NAME.test(m[1])) items.set(s.target, { repo: m[1], n: Number(m[2]), pr: s.kind === 'merge' || s.kind === 'needs-human' });
  }
  const prs = [...items].filter(([, i]) => i.pr);
  const closing = await storedEach<{ repo: string; number: number }[]>('repository', 'closingIssues', prs.map(([, i]) => ({ repo: i.repo, args: [i.repo, i.n] })));
  // Each step's issues: its own, or those its pull request closes.
  const owned = new Map<string, { repo: string; number: number }[]>();
  for (const [target, i] of items) if (!i.pr) owned.set(target, [{ repo: i.repo, number: i.n }]);
  prs.forEach(([target], k) => {
    const found = closing[k];
    if (found instanceof Error || found === undefined) notRead(`${target}: blocked issues not read: ${found?.message ?? 'no answer'}`);
    else owned.set(target, found);
  });
  const asked = [...owned.values()].flat();
  const read = await storedEach<{ state: string }[]>('issues', 'blocking', asked.map((i) => ({ repo: i.repo, args: [i.repo, i.number] })));
  const blocking = new Map(asked.map((i, k) => [`${i.repo}#${i.number}`.toLowerCase(), read[k]]));
  const blocks = new Map<string, number>();
  for (const [target, list] of owned) {
    let sum = 0;
    for (const i of list) {
      const found = blocking.get(`${i.repo}#${i.number}`.toLowerCase());
      if (found instanceof Error || found === undefined) notRead(`${target}: blocked issues not read: ${found?.message ?? 'no answer'}`);
      else sum += found.filter((b) => b.state === 'OPEN').length;
    }
    blocks.set(target, sum);
  }
  const rank = (s: Step) => (s.target ? s.unblocks ?? 0 : Number.MAX_SAFE_INTEGER);
  return steps.map((s) => { const n = blocks.get(s.target) ?? 0; return n ? { ...s, unblocks: n } : s; }).sort((a, b) => rank(b) - rank(a));
}
// A step that cedarloom merge takes, not the script.
export const forMergeCommand = (s: Step) => s.kind === 'merge' && s.command !== undefined;
