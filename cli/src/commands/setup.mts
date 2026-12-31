// cedarloom setup: sets up CedarLoom for a repository and this machine.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { ORIGINS, originOf } from '@cedarloom/contracts/names';
import { inSession } from '@cedarloom/hosts/agents';
import { AGENTS, HOSTS } from '@cedarloom/hosts/registry';
import { shortAnswerSteps } from '@cedarloom/hosts/short-answers';
import { escaped } from '@cedarloom/shared/child';
import { originRepo } from '@cedarloom/config/origin';
import { Failure } from '@cedarloom/shared/failure';
import { entriesIn, entryOf, entryValue, isLeftAlone, modeOf, ownerOf, watchesRepo } from '@cedarloom/shared/order';
import { scan, Usage } from '../arguments.mts';
import { appOf, offerApproval, rightsOf } from '../approving-app.mts';
import { codexAgentsCurrent, codexAgentsFolder } from '../codex-agents.mts';
import { command } from '../command.mts';
import { hostRules, withoutRules } from '../doctor/branch-rules.mts';
import { type Edit, type SetKey } from '../config-edit.mts';
import { write } from '../config-write.mts';
import { extensionFindings } from '../extensions.mts';
import { answered, asked, offerRules } from '../host-offers.mts';
import { HANDED_HOSTS, HANDED_ON } from '../handed-on.mts';
import { configuredHosts, host, installOf, loaderPath, PLUGIN, PLUGIN_AGENTS, type PluginAgent, pluginFolder, pluginScript, type Resolved, SKILLS_PLUGIN, useAgent, useListedInstall, userFile, VERSION } from '../plugin.mts';
import { untrustedHooks } from '../plugin-update.mts';
import { onPath, run } from '../process.mts';
import { atHost, ownerRepositories } from '../repositories.mts';
import { SKILLS } from '../skills-bundle.mts';
import { userDoc } from '../user-config.mts';
import { type Doc, isObject, quoted, readJson, same } from '../values.mts';

const DOCS = 'https://github.com/CedarLoom/cedarloom/blob/main/docs/cli';
// An item of the plan, as its cedarloom command says it; the value of a model role only with models, beside the tables that explain it.
const valueText = ({ key, value }: SetKey, models: boolean) => (key[0] === 'agents' && Array.isArray(value) ? value.join(', ') : models ? JSON.stringify(value) : 'as proposed for these agents');
const itemText = (i: Edit, models: boolean) => (i.name === 'config set' ? `set ${i.key.join('.')} ${valueText(i, models)}` : i.name === 'mode' ? `mode ${i.target} ${i.mode}` : i.name === 'watch add' ? `watch add ${i.target} ${i.path ?? ''}` : i.name);

const providerSettings = (name: string) => `run cedarloom config set --scope local providers.repository ${name} and cedarloom config set --scope local providers.issues ${name}, then cedarloom setup again`;
// The provider whose host origin is on, where it is not GitHub and the config picks another for the repository, or leaves the issues at the
// default, GitHub: every call would then ask the wrong host.
function otherHost(origin: string, repo: string, { providers, issueMap, sources }: Resolved & { sources: Record<string, string> }): string | undefined {
  const provider = originOf(origin)?.provider;
  if (provider === undefined || provider === 'github') return undefined;
  const mapped = Object.values(issueMap ?? {}).some((t) => same(t.repo, repo));
  return !ORIGINS[providers?.['repository'] ?? 'github']?.(origin) || (!mapped && (sources['providers.issues'] ?? 'default') === 'default') ? provider : undefined;
}

// Installs the plugin and the skills plugin at this version in hosts, by the update this command runs.
function install(hosts: PluginAgent[]) {
  const installed = run(process.execPath, [realpathSync(process.argv[1] ?? ''), 'update'], { stdio: 'inherit', env: { ...process.env, [HANDED_ON]: VERSION, [HANDED_HOSTS]: hosts.join(',') } });
  if (installed.status !== 0) process.exitCode = 1;
}

// The command that plans this setup again.
const again = (c: Setup) => `cedarloom setup ${quoted(c.path)}${c.rules ? ' --rules' : ''}${c.agents ? ` --agents ${c.agents.join(',')}` : ''}`;

// A plan --plan saved: what --apply compares (items, labels, hosts), and what it names for a reader.
type Plan = { path: string; agents: string[] | null; repo: string; workMode: string; items: Edit[]; labels: string[]; hosts: PluginAgent[]; steps: string[]; warnings: string[] };
// Saves the plan where --plan asks; --json prints it too.
function save(c: Setup, plan: Plan) {
  const text = JSON.stringify(plan, null, 2);
  if (c.plan !== undefined) writeFileSync(c.plan, `${text}\n`);
  if (c.json) console.log(text);
}

const originOfFolder = (path: string) => run('git', ['-C', path, 'remote', 'get-url', 'origin']).stdout.trim();
const notAClone = (path: string, why: string) => new Failure(`${path}: ${why}`, { code: 'folder.not-a-clone', params: { path } });
// Why no repository is known for the clone at path.
const noRepository = (path: string, origin: string) => (origin
  ? new Failure(`${path}: its origin is on no host CedarLoom knows. For a host of your own, set the variable that names it (GH_HOST, GITLAB_HOST, GITEA_HOST, FORGEJO_HOST or AZURE_DEVOPS_ORG_URL), then ${providerSettings('<provider>')}`, { code: 'host.unknown', params: {} })
  : notAClone(path, 'no origin names a supported repository; add its remote first: git remote add origin <url>'));

// The plan is made by the plugin's scripts: where no agent has the plugin, installs it in the agents found after one yes. Where nothing
// can ask, --plan saves a plan that lists the install alone, which --apply applies. false: no further plan now.
async function firstInstall(c: Setup, approved?: Pick<Plan, 'items' | 'labels' | 'hosts'>): Promise<boolean> {
  const all = Object.keys(PLUGIN_AGENTS) as PluginAgent[];
  if (all.some((h) => installOf(h) !== undefined)) return true;
  const found = all.filter((h) => (c.agents?.includes(h) ?? true) && onPath(PLUGIN_AGENTS[h].program));
  // No agent that takes the plugin: the loader names the install by hand.
  if (!found.length) return true;
  const intro = `cedarloom setup: no agent has the plugin yet; to install ${PLUGIN} and ${SKILLS_PLUGIN} ${VERSION} in: ${found.map((h) => PLUGIN_AGENTS[h].name).join(', ')}`;
  if (approved) {
    if (JSON.stringify([approved.items, approved.labels, approved.hosts]) !== JSON.stringify([[], [], found])) {
      console.error(`nothing applied: this plan differs from the plan in ${c.apply ?? ''}; approve a new one and apply it`);
      process.exitCode = 1;
      return false;
    }
    console.log(intro);
    install(found);
    console.log(`next: ${again(c)} --plan ${quoted(c.apply ?? '')}`);
    return false;
  }
  if (c.plan !== undefined && (c.json || (!c.yes && !process.stdin.isTTY))) {
    const origin = originOfFolder(c.path), repo = originRepo(c.path);
    if (!repo) throw noRepository(c.path, origin);
    const next = `once the plugin is installed, plan the rest: ${again(c)} --plan ${quoted(c.plan)}`;
    save(c, { path: c.path, agents: c.agents ?? null, repo, workMode: modeOf(entriesIn(userDoc()), repo), items: [], labels: [], hosts: found, steps: [next], warnings: [] });
    if (!c.json) console.log(`${intro}\nplan: ${c.plan}; cedarloom setup --apply ${c.plan} installs it`);
    return false;
  }
  console.log(intro);
  if (!c.yes && !process.stdin.isTTY) {
    console.log(`nothing applied: no terminal to ask; ${inSession(process.env) ? 'the user runs in their own terminal' : 'run in a terminal'}: ${again(c)}`);
    return false;
  }
  if (!c.yes && !(await asked('Install it? [y/N] '))) {
    console.log(`nothing applied\nnext: ${again(c)}`);
    return false;
  }
  install(found);
  const installed = found.find((h) => installOf(h) !== undefined);
  if (installed) useAgent(installed);
  return true;
}

// Why a repository's host rules were not read.
const unreadRules = (repo: string, why: string) => withoutRules(repo, why) ?? `the host's rules were not read: ${escaped(why.split('\n')[0] ?? '')}`;
// The rules and settings the host lacks, those of its release tag and the branch stable among them.
const gapsOf = ({ missing, refs = {} }: { missing: string[]; refs?: Record<string, string> }) => [...missing, ...Object.values(refs)].map((m) => `  ${escaped(m)}`);

// setup --rules: what the repository's host lacks, as doctor names it, each offered in a terminal of the user alone: an agent's session is
// never asked. Then, where a sandbox keeps the user's login from the workers, the GitHub App whose pull requests the watcher approves.
async function rulesCommand(c: Setup, repo: string, cfg: Resolved) {
  const interactive = process.stdin.isTTY && !inSession(process.env);
  const rules = (await hostRules([repo], interactive)).get(repo) ?? { why: 'no answer' };
  if ('why' in rules) {
    if (withoutRules(repo, rules.why) === null) process.exitCode = 1;
    console.log(unreadRules(repo, rules.why));
    return;
  }
  const gaps = gapsOf(rules);
  if (gaps.length) console.log([`missing at the host${rules.pages ? ` (rules: ${rules.pages.rules}, settings: ${rules.pages.settings})` : ''}:`, ...gaps].join('\n'));
  if (rules.uncertain.length) console.log(`not found, but may be in what this login cannot read: ${escaped(rules.uncertain.join('; '))}`);
  if (!gaps.length && !rules.uncertain.length) console.log('the host has every rule CedarLoom relies on');
  if (!interactive) {
    if (gaps.length) console.log(`to be offered each rule with its exact change, run in your own terminal: ${again(c)}`);
    return;
  }
  const terminal = { say: (text: string) => console.log(text), ask: answered, send: (change: unknown) => host<null>('repository', 'applyRuleChange', repo, repo, change) };
  const { sent, failed } = await offerRules(rules.offers ?? [], terminal);
  // Asked after the rules above, of a GitHub repository alone.
  const app = appOf(cfg), asks = rules.rules !== undefined && (rules.approval !== undefined || !app?.approve) && cfg.providers?.['repository'] === 'github';
  const sandboxed = (cfg.sandbox ?? 'none') !== 'none';
  if (asks && !sandboxed && app?.approve) console.log('not offered: the rule that asks for your approval, as a worker without a sandbox has your login: set sandbox in the user config first');
  const approval = asks && sandboxed ? await offerApproval({ repo, app, token: !app && cfg.workers?.tokens?.['github'] !== undefined, rule: rules.approval }, { ...terminal, rights: (named) => rightsOf([repo], named), set: (edit) => { write(edit); } }) : { sent: 0, failed: 0 };
  if (failed || approval.failed) process.exitCode = 1;
  // The host is read again, which also keeps the new rules for the watcher.
  if (!sent && !approval.sent) return;
  const now = (await hostRules([repo])).get(repo) ?? { why: 'no answer' };
  if ('why' in now) console.log(`the host's rules were not read again: ${escaped(now.why.split('\n')[0] ?? '')}`);
  else {
    const left = gapsOf(now);
    console.log(left.length ? ['still missing at the host:', ...left].join('\n') : 'the host has every rule CedarLoom relies on');
  }
}

// The basic setup of a repository and this machine, by the plugin's setup scripts: the keys the user config lacks (agents and the model
// roles agents.mts proposes as balanced, and the repository's entry where owner discovery misses it, in the work mode the user
// picks) and the labels the repository lacks. Prints one plan, applies it after one yes, then the warnings.
async function setupCommand(command: Setup) {
  useListedInstall();
  // --apply: the plan --plan saved, whose path and agents this plan takes.
  let approved: Plan | undefined;
  if (command.apply !== undefined) {
    try { approved = JSON.parse(readFileSync(command.apply, 'utf8')) as typeof approved; } catch (e) { throw new Error(`${command.apply}: no plan of cedarloom setup --plan: ${(e as Error).message}`); }
    if (!isObject(approved) || typeof approved.path !== 'string') throw new Error(`${command.apply}: no plan of cedarloom setup --plan`);
  }
  const c = approved ? { ...command, path: approved.path, ...(approved.agents ? { agents: approved.agents } : {}) } : command;
  // The repository's top folder, as --scope project needs it: its entry's path.
  if (!existsSync(join(c.path, '.git'))) throw notAClone(c.path, 'not the top folder of a git repository; run it there, or name that folder: cedarloom setup <path>');
  const agents: string[] = AGENTS.filter((a) => (c.agents?.includes(a) ?? true) && onPath(HOSTS[a].program));
  if (!c.rules && !agents.length) throw new Failure(`no agent found on PATH: ${AGENTS.filter((a) => c.agents?.includes(a) ?? true).map((a) => HOSTS[a].program).join(', ')}`, { code: 'agent.missing', params: {} });
  if (!(await firstInstall(c, approved))) return;
  // The bytes the plan is made from, which the write checks: read before the loader reads them, so no later change is missed.
  let planned: Buffer | null = null;
  try { planned = readFileSync(userFile()); } catch { /* none yet */ }
  const here = run(process.execPath, [loaderPath(), c.path, '--json']);
  if (here.status !== 0) throw new Error(`nothing planned: the config here is refused, fix it first:\n${here.stderr}`);
  const cfg = JSON.parse(here.stdout) as Resolved & { repo?: string | null; features: Record<string, boolean>; sources: Record<string, string> };
  const repo = cfg.repo;
  const origin = originOfFolder(c.path);
  if (!repo) throw noRepository(c.path, origin);
  const other = otherHost(origin, repo, cfg);
  if (other) throw new Error(`${c.path}: its origin is on a ${other} host, and its providers are ${cfg.providers?.['repository']} for the repository and ${cfg.providers?.['issues']} for the issues. In that folder, ${providerSettings(other)}`);
  if (c.rules) return rulesCommand(c, repo, cfg);
  const script = (name: string) => pluginScript(`skills/setup/scripts/${name}`);
  const items: Edit[] = [];
  const steps: string[] = [];

  // The keys agents.mts prints after "balanced:", each only where the user config sets none.
  const proposal = run(process.execPath, [script('agents.mts'), ...agents]);
  if (proposal.status !== 0) throw new Error(proposal.stderr || 'the setup agents script failed');
  const balanced = /\nbalanced:(?: unchanged|\n(\{[\s\S]*?\n\}))\n/.exec(proposal.stdout);
  if (!balanced) throw new Error(`the setup agents script printed no balanced roles:\n${proposal.stdout}`);
  const proposed = (balanced[1] ? JSON.parse(balanced[1]) : {}) as { agents?: string[]; models?: Doc };
  let user: unknown;
  try { user = JSON.parse(planned?.toString('utf8') ?? ''); } catch { /* none, or not JSON: the write refuses it */ }
  const own: Doc = isObject(user) ? user : {};
  const models = isObject(own['models']) ? own['models'] : undefined;
  // A written agents key would move where the file's grade roles run, and a new grade role without it would run on Claude Code alone.
  // Without Claude Code on this machine nothing runs there to keep.
  const keeps = models !== undefined && onPath(HOSTS.claude.program);
  if (proposed.agents && keeps && !Object.hasOwn(own, 'agents')) steps.push(`agents: your models run on Claude Code alone; to run them on ${proposed.agents.join(', ')}, set agents and models with cedarloom config set`);
  else {
    if (proposed.agents && !keeps && !Object.hasOwn(own, 'agents')) items.push({ name: 'config set', scope: 'user', key: ['agents'], value: proposed.agents });
    for (const [role, value] of Object.entries(proposed.models ?? {})) if (!models || !Object.hasOwn(models, role)) items.push({ name: 'config set', scope: 'user', key: ['models', role], value });
  }

  // An owner entry covers its repositories but a fork, which discovery skips; one left alone stays so.
  const watched = watchesRepo(entryOf(cfg, repo)), leftAlone = isLeftAlone(cfg, repo);
  if (!watched && !leftAlone && (!ownerOf(cfg, repo) || (await atHost(ownerRepositories(repo.split('/')[0] ?? ''))).some((r) => same(r.nameWithOwner, repo) && r.isFork))) items.push({ name: 'watch add', target: repo, path: c.path });
  // Building tickets is the user's own yes: asked while no entry sets a mode, and --yes or a saved plan never gives it.
  if (!leftAlone && entryValue(cfg, repo, 'workMode') === undefined) {
    if (approved || c.yes || c.plan !== undefined || !process.stdin.isTTY) steps.push(`work mode: CedarLoom works on open pull requests and a red default branch of ${repo}, merges where the level of autonomy allows it and fixes security alerts only with the trigger alerts; to have it build tickets marked ready too: cedarloom mode ${repo} active`);
    else {
      const build = await asked(`May CedarLoom build tickets marked ready here (${repo})? No sets mode maintain, which repairs open pull requests. [y/N] `);
      items.push({ name: 'mode', target: repo, mode: build ? 'active' : 'maintain' });
      if (!build) steps.push(`work mode maintain: CedarLoom repairs open pull requests and a red default branch of ${repo}, merges where the level of autonomy allows it and fixes security alerts only with the trigger alerts; to have it build tickets marked ready too: cedarloom mode ${repo} active`);
    }
  }
  if (agents.includes('claude')) {
    const settingsFile = join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'settings.json');
    const settings = readJson(settingsFile) as Doc | undefined;
    if (settings?.['statusLine'] === undefined) steps.push(`status line: Claude Code can show the watcher's running jobs and your open steps: ${DOCS}/statusline.md`);
    if (settings?.['attribution'] === undefined && settings?.['includeCoAuthoredBy'] === undefined) steps.push(`attribution: Claude Code names itself in commits and pull requests; for none: ${DOCS}/setup.md#attribution`);
  }

  steps.push(...AGENTS.filter((a) => agents.includes(a)).flatMap((a) => shortAnswerSteps(a, c.path)));

  for (const check of await extensionFindings(pluginFolder(), cfg.extensions ?? [])) steps.push(check.text);

  const names = JSON.stringify(await atHost(host<string[] | null>('issues', 'labelNames', repo, repo)));
  const missing = run(process.execPath, [script('labels.mts'), 'missing', repo], { input: names });
  if (missing.status !== 0) throw new Error(missing.stderr || 'the setup labels script failed');
  const labels = missing.stdout.split('\n').filter(Boolean);
  // The selected hosts the agents name, once this plan's agents are set, with no install of this version, or Codex without its review agents: a worker loads its host's own
  // install, which applying brings with the skills plugin, as cedarloom update at this version does.
  const agentsSet = items.find((i): i is SetKey => i.name === 'config set' && i.key.join('.') === 'agents')?.value;
  const named = Array.isArray(agentsSet) ? (Object.keys(PLUGIN_AGENTS) as PluginAgent[]).filter((h) => agentsSet.includes(h)) : configuredHosts();
  const current = (h: PluginAgent) => {
    const install = installOf(h);
    return install?.version === VERSION && (h !== 'codex' || codexAgentsCurrent(install.folder));
  };
  const hosts = named.filter((h) => agents.includes(h) && !current(h));
  for (const [host, skills] of Object.entries(SKILLS) as [PluginAgent, (typeof SKILLS)[PluginAgent]][]) {
    if (!agents.includes(host) || hosts.includes(host)) continue;
    const label = `skills plugin (${PLUGIN_AGENTS[host].name})`;
    try { if (!skills.installed()) steps.push(`${label}: ${skills.install()}`); } catch (e) { steps.push(`${label}: not checked, fix this first: ${(e as Error).message}`); }
  }
  // Codex runs no hook of the plugin until its user trusts the files as they are, which an install changes.
  if (agents.includes('codex')) {
    const fix = hosts.includes('codex') && installOf('codex')?.version !== VERSION ? 'after this install, trust the CedarLoom hooks in Codex: /hooks' : untrustedHooks();
    if (fix !== undefined) steps.push(`Codex hooks: ${fix}`);
  }
  const warnings = () => {
    const warned = run(process.execPath, [script('warnings.mts'), repo]);
    const read = warned.status === 0 ? warned.stdout.split('\n').filter(Boolean) : [`the warnings were not read: ${warned.stderr.split('\n')[0] ?? ''}`];
    return [...read, 'On a machine other people use too, run agents in a sandbox or under a separate OS user.'];
  };
  // The work mode once this plan is applied.
  const workMode = items.find((i) => i.name === 'mode')?.mode ?? modeOf(cfg, repo);
  const plan: Plan = { path: c.path, agents: c.agents ?? null, repo, workMode, items, labels, hosts, steps, warnings: c.plan === undefined ? [] : warnings() };
  save(c, plan);
  // --json is the plan alone, and applies nothing.
  if (c.json) return;

  console.log(`cedarloom setup: ${repo} in ${c.path}\nagents found: ${agents.join(', ')}${c.models ? '' : `; their models: ${again(c)} --models`}`);
  // The agents with their room and both proposals; write strict's lists with config set.
  if (c.models) console.log(proposal.stdout.slice(0, balanced.index).trimEnd());
  if (items.length) console.log([`user config ${userFile()}:`, ...items.map((i) => `  ${itemText(i, c.models)}`)].join('\n'));
  if (labels.length) console.log([`labels to create in ${repo}:`, ...labels.map((l) => `  ${l}`)].join('\n'));
  if (hosts.length) console.log(`plugin to install at ${VERSION} in: ${hosts.map((h) => PLUGIN_AGENTS[h].name).join(', ')}`);
  if (hosts.includes('codex')) console.log(`review agents to put in ${codexAgentsFolder()}: cedarloom-*.toml`);
  if (steps.length) console.log(['your steps:', ...steps.map((s) => `  ${s}`)].join('\n'));
  if (c.plan !== undefined) console.log(`plan: ${c.plan}; cedarloom setup --apply ${c.plan} applies it while a new plan is the same`);
  // The approved plan applies as it is, without a question, and only while a plan made now is the same: what changed since is the user's to approve.
  const unchanged = approved && JSON.stringify([items, labels, hosts]) === JSON.stringify([approved.items, approved.labels, approved.hosts]);
  let next = 'cedarloom start';
  if (!items.length && !labels.length && !hosts.length) console.log('nothing to change');
  else if (approved && !unchanged) {
    console.error(`nothing applied: this plan differs from the plan in ${c.apply ?? ''}; approve this one and apply it`);
    process.exitCode = 1;
    next = `${again(c)} --plan ${quoted(c.apply ?? '')}`;
  } else if (!approved && !c.yes && !process.stdin.isTTY) {
    // The guard refuses --yes and --apply to a session, so its user runs the command.
    const own = c.plan === undefined ? again(c) : `cedarloom setup --apply ${quoted(c.plan)}`;
    next = inSession(process.env) || c.plan !== undefined ? own : `${own} --yes`;
    console.log(`nothing applied: no terminal to ask; ${inSession(process.env) ? `to apply this plan, the user runs in their own terminal: ${own}` : 'run it again with --yes to apply this plan'}`);
  } else if (approved || c.yes || (await asked('Apply this plan? [y/N] '))) {
    if (items.length) write(items, planned);
    if (hosts.length) {
      install(hosts);
    }
    if (labels.length) {
      const created = run(process.execPath, [script('labels.mts'), 'create', repo, ...labels.map((l) => l.split('\t')[0] ?? '')]);
      process.stdout.write(created.stdout);
      if (created.status !== 0) {
        console.error(created.stderr || 'the setup labels script failed');
        process.exitCode = 1;
      }
    }
    // What failed to apply is planned again.
    if (process.exitCode) next = again(c);
  } else {
    // No ends setup: no warnings and no line on the host's rules.
    console.log(`nothing applied\nnext: ${again(c)}`);
    return;
  }

  console.log(['warnings:', ...warnings().map((w) => `  ${w}`)].join('\n'));
  const rules = (await hostRules([repo])).get(repo) ?? { why: 'no answer' };
  if ('why' in rules) console.log(unreadRules(repo, rules.why));
  else {
    const gaps = gapsOf(rules).length;
    if (gaps) console.log(`missing at the host: ${gaps} ${gaps === 1 ? 'rule or setting' : 'rules and settings'}; to see and be offered them: cedarloom setup ${quoted(c.path)} --rules`);
  }
  console.log(`next: ${next}`);
}

// setup's options, each at most once, in any order; --rules with a path alone, and --apply alone, since the plan file names the path and
// the agents.
function setupArgs(argv: string[]): Setup {
  const usage = `setup [<path>] [--yes] [--models] [--agents <${AGENTS.join(',')}>] [--plan <file> [--json]] | setup [<path>] --rules | setup --apply <file>`;
  const s = scan(argv, { yes: {}, models: {}, rules: {}, json: {}, agents: { value: 'plain' }, plan: { value: 'plain' }, apply: { value: 'plain' } }, usage, { max: 1 });
  const agents = s.one('agents')?.split(','), [path] = s.positionals;
  const other = agents?.find((a) => !(AGENTS as readonly string[]).includes(a));
  if (other !== undefined) throw new Usage(`not an agent: ${other || '(none)'}; ${usage}`);
  const c: Setup = { name: 'setup', path: path === undefined ? process.cwd() : resolve(path), yes: s.has('yes'), models: s.has('models'), rules: s.has('rules'), json: s.has('json') };
  if (agents) c.agents = agents;
  for (const key of ['plan', 'apply'] as const) { const file = s.one(key); if (file !== undefined) c[key] = resolve(file); }
  const planning = c.yes || c.models || c.agents || c.plan !== undefined;
  // --json prints the plan, so it needs --plan and takes no --yes.
  if (c.json && (c.plan === undefined || c.yes)) throw new Usage(usage);
  if ((c.rules && (planning || c.apply !== undefined)) || (c.apply !== undefined && (path !== undefined || planning))) throw new Usage(usage);
  return c;
}

type Setup = { name: 'setup'; path: string; yes: boolean; models: boolean; rules: boolean; json: boolean; agents?: string[]; plan?: string; apply?: string };
export default command({
  help: { order: 270, text: `  setup [<path>] [--yes] [--models] [--agents <list>] [--plan <file> [--json]]
                                   set up CedarLoom for a repository (the current folder) and this machine: the user config keys it
                                   lacks (agents and model roles of the agents found, or of those --agents names of claude, codex,
                                   antigravity, opencode and copilot, the repository's entry) and the labels the repository lacks; prints the plan,
                                   applies it after one yes (--yes: without asking), then the warnings and how many rules the
                                   repository's host lacks; --models also prints the models of each role and each agent's room; --plan
                                   also saves the plan in a file (--json: also prints it, and applies nothing); where no agent has
                                   the plugin yet, it first installs it in the agents found, after one yes
  setup [<path>] --rules           name the rules and settings the repository's host lacks and, in your own terminal, offer each it can
                                   set, one yes per rule; on GitHub with a sandbox set, then an App of your own whose pull requests the
                                   watcher approves for you
  setup --apply <file>             apply the plan setup --plan saved, without asking, only while a plan made now is the same` },
  parse: setupArgs,
  run: setupCommand,
  action: (c) => (c.plan === undefined ? { command: c.name, target: c.path } : undefined),
});
