// cedarloom setup: sets up CedarLoom for a repository and this machine.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { type Edit, type SetKey } from '../config-edit.mts';
import { write } from '../config-write.mts';
import { extensionFindings } from '../extensions.mts';
import { HANDED_HOSTS, HANDED_ON } from '../handed-on.mts';
import { agySkillsInstall, configuredHosts, host, installOf, loaderPath, PLUGIN_AGENTS, type PluginAgent, pluginFolder, pluginScript, readSkillsPin, skillsTag, type Resolved, userFile, VERSION } from '../plugin.mts';
import { onPath, run } from '../process.mts';
import { ownerRepositories } from '../repositories.mts';
import { agySkillsInstalled, claudeSkillsInstalled, codexSkillsInstalled, copilotSkillsInstalled } from '../skills-bundle.mts';
import { type Doc, isObject, readJson, same } from '../values.mts';

// Whether the user answers yes in the terminal.
async function asked(question: string): Promise<boolean> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await terminal.question(question)).trim()); } finally { terminal.close(); }
}

// The basic setup of a repository and this machine, by the plugin's setup scripts: the keys the user config lacks (agents and the model
// roles agents.mts proposes as balanced, and with Claude Code, whose sessions the watcher starts, the repository's watch entry where
// owner discovery misses it) and the labels the repository lacks. Prints one plan, applies it after one yes, then the warnings.
async function setupCommand(command: Setup) {
  // --apply: the plan --plan saved, whose path and agents this plan takes.
  let approved: { path: string; agents: string[] | null; items: unknown; labels: unknown; hosts: unknown } | undefined;
  if (command.apply !== undefined) {
    try { approved = JSON.parse(readFileSync(command.apply, 'utf8')) as typeof approved; } catch (e) { throw new Error(`${command.apply}: no plan of cedarloom setup --plan: ${(e as Error).message}`); }
    if (!isObject(approved) || typeof approved.path !== 'string') throw new Error(`${command.apply}: no plan of cedarloom setup --plan`);
  }
  const c = approved ? { ...command, path: approved.path, ...(approved.agents ? { agents: approved.agents } : {}) } : command;
  // The repository's top folder, as --scope project needs it: the watch entry's path.
  if (!existsSync(join(c.path, '.git'))) throw new Error(`${c.path}: not the top folder of a git repository`);
  const here = run(process.execPath, [loaderPath(), c.path, '--json']);
  if (here.status !== 0) throw new Error(`nothing planned: the config here is refused, fix it first:\n${here.stderr}`);
  const cfg = JSON.parse(here.stdout) as Resolved & { repo?: string | null; features: Record<string, boolean> };
  const repo = cfg.repo;
  if (!repo) throw new Error(`${c.path}: no origin names a supported repository`);
  const agents = (Object.keys(AGENTS) as (keyof typeof AGENTS)[]).filter((a) => (c.agents?.includes(AGENTS[a]) ?? true) && onPath(AGENTS[a]));
  if (!agents.length) throw new Error(`no agent found on PATH: ${(c.agents ?? Object.values(AGENTS)).join(', ')}`);
  const script = (name: string) => pluginScript(`skills/setup/scripts/${name}`);
  const items: Edit[] = [];
  const steps: string[] = [];

  // The keys agents.mts prints after "balanced:", each only where the user config sets none.
  const proposal = run(process.execPath, [script('agents.mts'), ...agents]);
  if (proposal.status !== 0) throw new Error(proposal.stderr || 'the setup agents script failed');
  const balanced = /\nbalanced:(?: unchanged|\n(\{[\s\S]*?\n\}))\n/.exec(proposal.stdout);
  if (!balanced) throw new Error(`the setup agents script printed no balanced roles:\n${proposal.stdout}`);
  const proposed = (balanced[1] ? JSON.parse(balanced[1]) : {}) as { agents?: string[]; models?: Doc };
  // The bytes the plan is made from, which the write checks.
  let planned: Buffer | null = null;
  try { planned = readFileSync(userFile()); } catch { /* none yet */ }
  let user: unknown;
  try { user = JSON.parse(planned?.toString('utf8') ?? ''); } catch { /* none, or not JSON: the write refuses it */ }
  const own: Doc = isObject(user) ? user : {};
  const models = isObject(own['models']) ? own['models'] : undefined;
  // A written agents key would move where the file's grade roles run, and a new grade role without it would run on Claude Code alone.
  if (proposed.agents && models && !Object.hasOwn(own, 'agents')) steps.push(`agents: your models run on Claude Code alone; to run them on ${proposed.agents.join(', ')}, set agents and models with cedarloom config set`);
  else {
    if (proposed.agents && !models && !Object.hasOwn(own, 'agents')) items.push({ name: 'config set', scope: 'user', key: ['agents'], value: proposed.agents });
    for (const [role, value] of Object.entries(proposed.models ?? {})) if (!models || !Object.hasOwn(models, role)) items.push({ name: 'config set', scope: 'user', key: ['models', role], value });
  }

  if (agents.includes('claude')) {
    // An owner entry covers its repositories but a fork, which discovery skips; a switched-off one stays off.
    const named = [...Object.values(cfg.watch.owners).flatMap((o) => Object.keys(o.repos ?? {})), ...Object.keys(cfg.watch.repos)].some((r) => same(r, repo));
    const owner = Object.entries(cfg.watch.owners).find(([login]) => same(login, repo.split('/')[0] ?? ''))?.[1];
    if (!named && (!owner || (owner.enabled !== false && (await ownerRepositories(repo.split('/')[0] ?? '')).some((r) => same(r.nameWithOwner, repo) && r.isFork)))) items.push({ name: 'watch add', target: repo, path: c.path });
    const settingsFile = join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'settings.json');
    const settings = readJson(settingsFile) as Doc | undefined;
    if (cfg.features['rules'] && settings?.['outputStyle'] === undefined) steps.push(`output style: add "outputStyle": "cedarloom:CedarLoom" to ${settingsFile}, the plugin's style with the working rules' section Write for the reader`);
    if (settings?.['statusLine'] === undefined) steps.push(`status line: add "statusLine": { "type": "command", "command": "cedarloom statusline" } to ${settingsFile}, the watcher's running jobs and your open steps`);
  }

  // Check @cedarloom/skills plugin presence across detected hosts (keeping copilot out of agents.mts).
  const skillsPin = readSkillsPin(pluginFolder());
  if (agents.includes('claude') && !claudeSkillsInstalled(skillsPin)) {
    steps.push(`skills plugin (Claude Code): claude plugin marketplace add ${skillsPin.repo}#${skillsTag(skillsPin)} && claude plugin install ${skillsPin.bundle}@${skillsPin.marketplace} --scope user`);
  }
  if (agents.includes('codex') && !codexSkillsInstalled(skillsPin)) {
    steps.push(`skills plugin (Codex): codex plugin marketplace add ${skillsPin.repo}@${skillsTag(skillsPin)} && codex plugin add ${skillsPin.bundle}@${skillsPin.marketplace}`);
  }
  if (agents.includes('antigravity') && !agySkillsInstalled(skillsPin)) {
    steps.push(`skills plugin (Antigravity): ${agySkillsInstall(skillsTag(skillsPin), skillsPin.repo)}`);
  }
  if (onPath('copilot') && !copilotSkillsInstalled(skillsPin)) {
    steps.push(`skills plugin (Copilot CLI): copilot plugin marketplace add ${skillsPin.repo}#${skillsTag(skillsPin)} && copilot plugin install ${skillsPin.bundle}@${skillsPin.marketplace}`);
  }

  if (cfg.extensions?.length) {
    const extChecks = await extensionFindings(pluginFolder(), cfg.extensions);
    for (const check of extChecks) steps.push(check.text);
  }

  const missing = run(process.execPath, [script('labels.mts'), 'missing', repo], { input: JSON.stringify(await host<string[] | null>('issues', 'labelNames', repo, repo)) });
  if (missing.status !== 0) throw new Error(missing.stderr || 'the setup labels script failed');
  const labels = missing.stdout.split('\n').filter(Boolean);

  console.log(`cedarloom setup: ${repo} in ${c.path}; agents: ${agents.join(', ')}`);
  // The agents with their room and both proposals; write strict's lists with config set.
  console.log(proposal.stdout.slice(0, balanced.index).trimEnd());
  if (items.length) console.log([`user config ${userFile()}:`, ...items.map((i) => `  ${i.name === 'config set' ? `set ${i.key.join('.')} ${JSON.stringify(i.value)}` : `watch add ${repo} ${c.path}`}`)].join('\n'));
  if (labels.length) console.log([`labels to create in ${repo}:`, ...labels.map((l) => `  ${l}`)].join('\n'));
  // The hosts the agents name, once this plan's agents are set, with their CLI and no install of this version: a worker loads its
  // host's own install, which applying brings, as cedarloom update at this version does.
  const agentsSet = items.find((i): i is SetKey => i.name === 'config set' && i.key.join('.') === 'agents')?.value;
  const named = Array.isArray(agentsSet) ? (Object.keys(PLUGIN_AGENTS) as PluginAgent[]).filter((h) => agentsSet.includes(h)) : configuredHosts();
  const hosts = named.filter((h) => onPath(PLUGIN_AGENTS[h].program) && installOf(h)?.version !== VERSION);
  if (hosts.length) console.log(`plugin to install at ${VERSION} in: ${hosts.map((h) => PLUGIN_AGENTS[h].name).join(', ')}`);
  if (steps.length) console.log(['your steps:', ...steps.map((s) => `  ${s}`)].join('\n'));
  const plan = { path: c.path, agents: c.agents ?? null, items, labels, hosts };
  if (c.plan !== undefined) {
    writeFileSync(c.plan, `${JSON.stringify(plan, null, 2)}\n`);
    console.log(`plan: ${c.plan}; cedarloom setup --apply ${c.plan} applies it while a new plan is the same`);
  }
  // The approved plan applies as it is, without a question, and only while a plan made now is the same: what changed since is the user's to approve.
  const unchanged = approved && JSON.stringify([items, labels, hosts]) === JSON.stringify([approved.items, approved.labels, approved.hosts]);
  if (!items.length && !labels.length && !hosts.length) console.log('nothing to change');
  else if (approved && !unchanged) {
    console.error(`nothing applied: this plan differs from the plan in ${c.apply ?? ''}; approve this one and apply it`);
    process.exitCode = 1;
  } else if (!approved && !c.yes && !process.stdin.isTTY) console.log('nothing applied: no terminal to ask; run it again with --yes to apply this plan');
  else if (approved || c.yes || (await asked('Apply this plan? [y/N] '))) {
    if (items.length) write(items, planned);
    if (hosts.length) {
      const installed = run(process.execPath, [realpathSync(process.argv[1] ?? ''), 'update'], { stdio: 'inherit', env: { ...process.env, [HANDED_ON]: VERSION, [HANDED_HOSTS]: hosts.join(',') } });
      if (installed.status !== 0) process.exitCode = 1;
    }
    if (labels.length) {
      const created = run(process.execPath, [script('labels.mts'), 'create', repo, ...labels.map((l) => l.split('\t')[0] ?? '')]);
      process.stdout.write(created.stdout);
      if (created.status !== 0) {
        console.error(created.stderr || 'the setup labels script failed');
        process.exitCode = 1;
      }
    }
  } else console.log('nothing applied');

  const warned = run(process.execPath, [script('warnings.mts'), repo]);
  const warnings = warned.status === 0 ? warned.stdout.split('\n').filter(Boolean) : [`the warnings were not read: ${warned.stderr.split('\n')[0] ?? ''}`];
  console.log(['warnings:', ...[...warnings, 'On a machine other people use too, run agents in a sandbox or under a separate OS user.'].map((w) => `  ${w}`)].join('\n'));
}

// The agents setup selects by their programs on PATH, under the names the plugin's skills/setup/scripts/agents.mts takes.
const AGENTS = { claude: 'claude', codex: 'codex', antigravity: 'agy', opencode: 'opencode' } as const;

// The logs arguments; the plugin's watcher script checks the --since and --level values.
// setup's options, each at most once, in any order; --apply alone, since the plan file names the path and the agents.
function setupArgs(argv: string[]): Setup {
  const usage = 'setup [<path>] [--yes] [--agents <claude,codex,agy,opencode>] [--plan <file>] | setup --apply <file>';
  const s = scan(argv, { yes: {}, agents: { value: 'plain' }, plan: { value: 'plain' }, apply: { value: 'plain' } }, usage, { max: 1 });
  const agents = s.one('agents')?.split(','), [path] = s.positionals;
  if (agents && !agents.every((a) => (Object.values(AGENTS) as string[]).includes(a))) throw new Usage(usage);
  const c: Setup = { name: 'setup', path: path === undefined ? process.cwd() : resolve(path), yes: s.has('yes') };
  if (agents) c.agents = agents;
  for (const key of ['plan', 'apply'] as const) { const file = s.one(key); if (file !== undefined) c[key] = resolve(file); }
  if (c.apply !== undefined && (path !== undefined || c.yes || c.agents || c.plan !== undefined)) throw new Usage(usage);
  return c;
}

type Setup = { name: 'setup'; path: string; yes: boolean; agents?: string[]; plan?: string; apply?: string };
export default command({
  help: { order: 270, text: `  setup [<path>] [--yes] [--agents <list>] [--plan <file>]
                                   set up CedarLoom for a repository (the current folder) and this machine: the user config keys it
                                   lacks (agents and model roles of the agents found, or of those --agents names of claude, codex,
                                   agy and opencode, the watch entry) and the labels the repository lacks; prints the plan, applies it
                                   after one yes (--yes: without asking), then the warnings; --plan also saves the plan in a file
  setup --apply <file>             apply the plan setup --plan saved, without asking, only while a plan made now is the same` },
  parse: setupArgs,
  run: setupCommand,
  action: (c) => (c.plan === undefined ? { command: c.name, target: c.path } : undefined),
});
