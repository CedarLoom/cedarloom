// cedarloom project: the settings of one watched repository, each with the layer it comes from and the key that sets it for this repository alone;
// with --branch-rules, also the host's rules on its default branch beside CedarLoom's own. Without a repository, what each watched one
// holds on the host.
import { isDeepStrictEqual } from 'node:util';
import { levelOf } from '@cedarloom/config/action-rows';
import { type BranchRules, noRules, type ProjectFacts, REPOSITORY_PROVIDERS } from '@cedarloom/contracts/tracker';
import { BRANCH_RULE_NAMES, type BranchRuleName, inForce, type RuleSet, withLearned } from '@cedarloom/contracts/tracker-rules';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { areasOf, entryValue, priorityOf, weekLimitsOf, whoseWork } from '@cedarloom/shared/order';
import { repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { keyOf } from '../config-edit.mts';
import { hostRules, withoutRules } from '../doctor/branch-rules.mts';
import { configsOf, type Resolved, repoConfigOf, resolving } from '../plugin.mts';
import { readPolledPulls } from '../polled-pulls.mts';
import { cedarloomFile, refuseUndiscovered, watchedRepos } from '../repositories.mts';
import { reads, storedEach, takeStored } from '../stored.mts';
import { table } from '../table.mts';
import { userDoc } from '../user-config.mts';
import { isObject, printable, same, warn } from '../values.mts';
import { type Acts, whoActs } from '../who-acts.mts';

const USAGE = 'project [<owner/repo> [--branch-rules]] [--json]';
type Setting = { value: unknown; layer: string; key: string[] };

// The config of repo as the watcher reads it, with the cedarloom.json of its default branch. key: where the user config sets the value for
// repo: its watch entry, or its section of repos.
function settingsOf(repo: string, cfg: Resolved): Record<string, Setting> {
  const { watch, sources, limits } = cfg;
  const doc = userDoc(), login = Object.keys(watch.owners).find((o) => same(o, repo.split('/')[0] ?? ''));
  const own = login === undefined ? watch.repos : watch.owners[login]?.repos ?? {};
  const entry = ['watch', ...(login === undefined ? [] : ['owners', login]), 'repos', keyOf(own, repo)];
  const section = ['repos', keyOf(isObject(doc['repos']) ? doc['repos'] : {}, repo)];
  const at = (value: unknown, layer: string | undefined, key: string[]): Setting => ({ value, layer: layer ?? 'default', key });
  const set = entryValue(watch, repo, 'priority'), priority = priorityOf(watch, repo, cfg.priority);
  const areas = areasOf(watch, repo), week = weekLimitsOf(watch, repo).repo;
  // An entry that sets the default's value sets it all the same.
  const session = (sources['session'] ?? 'default') === 'default' && entryValue(watch, repo, 'session') !== undefined ? 'user' : sources['session'];
  return {
    workMode: at(cfg.workMode, sources['workMode'], [...entry, 'workMode']),
    whoseWork: at(whoseWork(watch, repo), entryValue(watch, repo, 'whoseWork') === undefined ? 'default' : 'user', [...entry, 'whoseWork']),
    priority: at(priority, priority !== (set ?? 'normal') ? 'project' : set === undefined ? 'default' : 'user', [...entry, 'priority']),
    'autonomy.level': at(cfg.autonomy.level, sources['autonomy.level'], [...entry, 'autonomy', 'level']),
    // The highest risk that merges by itself.
    'autonomy.actions.merge': at(levelOf(cfg.answers.merge), sources['autonomy.actions.merge'], [...entry, 'autonomy', 'actions', 'merge']),
    session: at(cfg.session, session, [...entry, 'session']),
    maxWorkers: at(limits?.maxWorkers, sources['limits.maxWorkers'], [...entry, 'maxWorkers']),
    maxOpenPullRequests: at(limits?.maxOpenPullRequests, sources['limits.maxOpenPullRequests'], [...entry, 'maxOpenPullRequests']),
    maxTokensPerWeek: at(week, week === false ? 'default' : 'user', [...entry, 'maxTokensPerWeek']),
    areas: at(Object.fromEntries(areas.map((a) => [a.name, { paths: a.paths, ...a.limits }])), areas.length ? 'user' : 'default', [...entry, 'areas']),
    'flow.default': at(cfg.flow.default, sources['flow.default'], [...section, 'flow', 'default']),
    'flow.select': at(cfg.flow.select, cfg.flow.select[0]?.layer, [...section, 'flow', 'select']),
  };
}

// The host's rules on repo's default branch, read now, beside those branchRules sets, a row for each rule the setting has. queue: the
// host's merge queue; unread: what this login may not read of the rules; other: the host's rule types CedarLoom does not know; changed:
// the rules that differ from the last read kept, which this read replaces, null for none kept; page: where the host shows its rules.
async function branchRulesOf(repo: string, cfg: Resolved) {
  const line = (await hostRules([repo])).get(repo) ?? { why: 'no answer' };
  if ('why' in line) throw new Error(withoutRules(repo, line.why) ?? `${repo}: branch rules not read: ${line.why}`);
  const { branch, pages, changed, rules: host, learned } = line as typeof line & { rules: BranchRules; learned: RuleSet };
  const own = cfg.branchRules, holds = inForce(host, withLearned(own, learned)), none = noRules();
  const provider = REPOSITORY_PROVIDERS[cfg.providers?.['repository'] ?? '']?.support ?? {};
  const isNone = (name: BranchRuleName, value: unknown) => isDeepStrictEqual(value, none[name]);
  // support: how the provider reads the host's rule: native; emulated, in part; unbuilt, not yet; host, the host has no such rule. off:
  // the host's counts for nothing here; added: checked beside it; learned: named by a refused merge; the last two null for none.
  // differs: null where the host's is not read or may be in a source that is not. notes: what the values leave open.
  const rules = BRANCH_RULE_NAMES.map((name) => {
    const support = provider[name]?.level ?? 'native', off = own.off.includes(name);
    // As checkPull of the watcher's branch-check.mts judges a pull request.
    const notes = [
      ...(!off && host.bypassable.includes(name) ? ["this login can always bypass the host's rule, in whole or in part"] : []),
      ...(provider[name] ? [`${support === 'emulated' ? 'read in part: ' : ''}${provider[name].note}`] : []),
      ...((name === 'branchPattern' || name === 'pathLimits') && !off && !isNone(name, host[name]) ? [`the host's holds for a push to ${branch}, not for a pull request`] : []),
      ...(name === 'linearHistory' && holds.linearHistory ? ["a pull request's merge commits break it only where its commits land as they are"] : []),
      ...((name === 'upToDate' || name === 'mergeMethods') && host.queue && !isNone(name, holds[name]) ? ['left to the merge queue'] : []),
    ];
    return {
      name, support, host: host[name], off, added: own.add[name] ?? null, learned: learned[name] ?? null, inForce: holds[name],
      differs: support === 'unbuilt' || (support !== 'host' && host.unread.length && isNone(name, host[name])) ? null : !isDeepStrictEqual(host[name], holds[name]), notes,
    };
  });
  return { branch, page: pages?.rules ?? null, rules, queue: host.queue, unread: host.unread, other: host.other, changed };
}
function printBranchRules({ branch, page, rules, queue, unread, other, changed }: Awaited<ReturnType<typeof branchRulesOf>>) {
  const none = noRules(), width = Math.max(...rules.map(({ name }) => name.length));
  const say = (text: string) => console.log(escaped(text));
  console.log('');
  say(`branch rules of ${branch}${page ? `, at the host: ${page}` : ''}`);
  for (const { name, support, host, off, added, learned, inForce: holds, differs, notes } of rules) {
    const shown = (value: unknown) => (isDeepStrictEqual(value, none[name]) ? 'none' : value === true ? 'on' : JSON.stringify(value));
    // With a source unread, a rule not found may be there.
    const atHost = support === 'unbuilt' ? 'not read' : support === 'host' ? 'has no such rule' : unread.length && shown(host) === 'none' ? 'none found' : shown(host);
    say(`${name.padEnd(width)}  ${[`host ${atHost}`, ...(off ? ['turned off here'] : []), ...(added === null ? [] : [`added ${shown(added)}`]), ...(learned === null ? [] : [`named by a refused merge ${shown(learned)}`]), `in force ${shown(holds)}${differs ? ' (differs)' : ''}`].join('; ')}${notes.map((note) => ` [${note}]`).join('')}`);
  }
  if (queue) say(`the host merges through a merge ${queue.kind}`);
  if (unread.length) say(`not readable: ${unread.join(', ')}`);
  if (other.length) say(`rule types of the host that CedarLoom does not know: ${other.join(', ')}`);
  if (changed?.length) say(`changed since the last read: ${changed.join(', ')}`);
}

const HELD: Record<Acts['holds'][number]['code'], (value: string) => string> = {
  mode: (mode) => `work mode ${mode}: a ready ticket does not start by itself`,
  off: (layer) => `the trigger implement is off (${layer}): a ready ticket does not start by itself`,
  hours: (hours) => `the trigger implement is outside its activeHours ${hours}`,
  held: (why) => `at the last poll: ${why}`,
};
function printActs({ holds, rows }: Acts) {
  for (const { code, value } of holds) console.log(escaped(HELD[code](value)));
  const who = ({ agent, model }: { agent: string | null; model: string | null }) => (model === null ? 'nobody' : agent === null ? `command ${model}` : `${agent} ${model}`);
  const reviewers = rows.map(({ review }) => `${who(review)}${review.varies ? ' (varies)' : ''}`);
  const head = ['RISK', 'STARTS', 'BUILDS', 'REVIEWS', 'MERGES'];
  const cells = rows.map(({ risk, start, build, merge }, i) => [risk, start.auto ? 'itself' : 'by you', who(build), reviewers[i]!, merge.auto ? 'CedarLoom' : 'you']);
  // A reviewer the table cuts follows its row in full.
  const lines = table(head, cells, 3).split('\n');
  console.log(table(head, cells, 3, reviewers.map((r, i) => (lines[i + 1]?.includes(printable(r)) ? '' : r))));
  console.log('');
}

async function project(repo: string, json: boolean, withBranchRules: boolean) {
  const cfg = await repoConfigOf(repo, await cedarloomFile(repo));
  const { owners, repos } = cfg.watch;
  if (![...Object.keys(owners), ...Object.keys(repos)].some((k) => same(k, repo) || same(k, repo.split('/')[0] ?? ''))) throw new Error(`${repo}: not watched; watch it first: cedarloom watch add ${repo} <path of its clone>`);
  await refuseUndiscovered(cfg, repo);
  const settings = settingsOf(repo, cfg);
  const branchRules = withBranchRules ? await branchRulesOf(repo, cfg) : undefined;
  const acts = whoActs(repo, cfg);
  if (json) return console.log(printableJson({ repo, acts, settings, branchRules }, 2));
  printActs(acts);
  const width = Math.max(...Object.keys(settings).map((name) => name.length));
  for (const [name, { value, layer }] of Object.entries(settings)) console.log(`${name.padEnd(width)}  ${typeof value === 'string' ? value : JSON.stringify(value)} (${layer})`);
  if (branchRules) printBranchRules(branchRules);
}

// Each watched repository on GitHub, whose provider alone gives these facts; one not read warns and is left out.
async function projects(json: boolean) {
  takeStored();
  const cfg = await resolving(), watched = await watchedRepos(cfg, readPolledPulls());
  const configs = await configsOf(new Map(watched.map((repo) => [repo, null])));
  const repos = watched.filter((repo) => {
    const own = configs.get(repo) ?? new Error(`${repo}: not read: no config printed`);
    if (own instanceof Error) warn(own.message);
    return !(own instanceof Error) && own.providers?.['repository'] === 'github';
  }).sort((a, b) => a.localeCompare(b));
  const read = await storedEach<(ProjectFacts | null)[]>('repository', 'projectFacts', repos.map((repo) => ({ repo, args: [[repo]] })));
  const found = repos.flatMap((repo, i) => {
    const answer = read[i], facts = answer instanceof Error ? null : answer?.[0];
    if (!facts) warn(`${repo}: not read: ${answer instanceof Error ? answer.message : 'GitHub found no such repository'}`);
    return facts ? [{ repo, ...facts }] : [];
  });
  if (json) return console.log(JSON.stringify({ projects: found, reads: reads() }, null, 2));
  if (!found.length) return console.log('no watched repositories on GitHub');
  const rows = found.map((p) => [p.repo, p.checks?.toLowerCase() ?? '-', p.release?.tag ?? '-', String(p.unreleased ?? '-')]);
  console.log(table(['REPOSITORY', 'CHECKS', 'RELEASE', 'SINCE'], rows, 0));
}

export default command({
  help: { order: 225, text: `  ${USAGE}   what CedarLoom does alone there per risk class, then its work mode, limits and flow settings, each with the config layer it comes from; with --branch-rules,
                                   the host's branch rules beside CedarLoom's own; without a repository, each watched one's checks, latest release and commits since on GitHub` },
  parse(args) {
    const flags = scan(args, { json: {}, 'branch-rules': {} }, USAGE, { max: 1 });
    const [repo] = flags.positionals;
    if (repo === undefined && flags.has('branch-rules')) throw new Usage(USAGE);
    return { name: 'project' as const, repo: repo === undefined ? null : repoArg(repo), json: flags.has('json'), branchRules: flags.has('branch-rules') };
  },
  run: (c) => (c.repo === null ? projects(c.json) : project(c.repo, c.json, c.branchRules)),
});
