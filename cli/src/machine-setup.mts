// cedarloom setup --machine, which needs no repository, and the parts it shares with setup in a clone: what the machine lacks of the
// plugin and the user config.
import { readFileSync, realpathSync } from 'node:fs';
import { inSession, INSTALL_PAGES } from '@cedarloom/hosts/agents';
import { type Agent, AGENTS, HOSTS } from '@cedarloom/hosts/registry';
import { printableJson } from '@cedarloom/shared/child';
import { codexAgentsCurrent, codexAgentsFolder } from './codex-agents.mts';
import { type Edit, type SetKey } from './config-edit.mts';
import { write } from './config-write.mts';
import { HANDED_HOSTS, HANDED_ON } from './handed-on.mts';
import { asked } from './host-offers.mts';
import { installOf, PLUGIN_AGENTS, type PluginAgent, pluginFolder, scriptIn, useAgent, userFile, VERSION } from './plugin.mts';
import { untrustedHooks } from './plugin-update.mts';
import { onPath, run } from './process.mts';
import { SKILLS } from './skills-bundle.mts';
import { userDoc } from './user-config.mts';
import { type Doc, warn } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// Where to get each program the setup needs.
const FROM: Record<Agent | 'git' | 'gh', string> = {
  ...INSTALL_PAGES,
  git: 'https://git-scm.com/downloads',
  gh: 'https://cli.github.com/',
};
// The token of a repository host that has no program of its own.
const TOKENS: Record<string, string> = { gitlab: 'GITLAB_TOKEN', gitea: 'GITEA_TOKEN', forgejo: 'FORGEJO_TOKEN', azure: 'AZURE_DEVOPS_EXT_PAT' };

// An item of the plan, as its cedarloom command says it; the value of a model role only with models, beside the tables that explain it.
const valueText = ({ key, value }: SetKey, models: boolean) => (key[0] === 'agents' && Array.isArray(value) ? value.join(', ') : models ? JSON.stringify(value) : 'as proposed for these agents');
export const itemText = (i: Edit, models: boolean) => (i.name === 'config set' ? `set ${i.key.join('.')} ${valueText(i, models)}` : i.name === 'mode' ? `mode ${i.target} ${i.mode}` : i.name === 'watch add' ? `watch add ${i.target} ${i.path ?? ''}` : i.name);

// Whether the agent has the plugin at this command's version, Codex its review agents too.
export const current = (h: PluginAgent) => {
  const install = installOf(h);
  return install?.version === VERSION && (h !== 'codex' || codexAgentsCurrent(install.folder));
};

// Installs the plugin and the skills plugin at this version in hosts, by the update this command runs.
export function install(hosts: PluginAgent[]) {
  const installed = run(process.execPath, [realpathSync(process.argv[1] ?? ''), 'update'], { stdio: 'inherit', env: { ...process.env, [HANDED_ON]: VERSION, [HANDED_HOSTS]: hosts.join(',') } });
  if (installed.status !== 0) process.exitCode = 1;
}

// The keys the user config, whose bytes are planned, lacks of those agents.mts (script) prints after "balanced:"; a step where setting
// them would change what the user's models run on; and the tables before it.
export function proposedRoles(script: string, agents: string[], planned: Buffer | null) {
  const proposal = run(process.execPath, [script, ...agents]);
  if (proposal.status !== 0) throw new Error(proposal.stderr || 'the setup agents script failed');
  const balanced = /\nbalanced:(?: unchanged|\n(\{[\s\S]*?\n\}))\n/.exec(proposal.stdout);
  if (!balanced) throw new Error(`the setup agents script printed no balanced roles:\n${proposal.stdout}`);
  const proposed = (balanced[1] ? JSON.parse(balanced[1]) : {}) as { agents?: string[]; models?: Doc };
  const items: Edit[] = [];
  const steps: string[] = [];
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
  return { items, steps, tables: proposal.stdout.slice(0, balanced.index).trimEnd() };
}

// The skills plugin of each of agents that lacks it and that no install of hosts brings.
export function skillsSteps(agents: readonly string[], hosts: PluginAgent[]): string[] {
  const steps: string[] = [];
  for (const [host, skills] of Object.entries(SKILLS) as [PluginAgent, (typeof SKILLS)[PluginAgent]][]) {
    if (!agents.includes(host) || hosts.includes(host)) continue;
    const label = `skills plugin (${PLUGIN_AGENTS[host].name})`;
    try { if (!skills.installed()) steps.push(`${label}: ${skills.install()}`); } catch (e) { steps.push(`${label}: not checked, fix this first: ${(e as Error).message}`); }
  }
  return steps;
}

// Codex runs no hook of the plugin until its user trusts the files as they are, which an install changes.
export function codexHooksSteps(agents: readonly string[], hosts: PluginAgent[]): string[] {
  const fix = codexHooksFix(agents, hosts);
  return fix === undefined ? [] : [`Codex hooks: ${fix}`];
}
function codexHooksFix(agents: readonly string[], hosts: PluginAgent[]): string | undefined {
  if (!agents.includes('codex')) return;
  return hosts.includes('codex') && installOf('codex')?.version !== VERSION ? 'after this install, trust the CedarLoom hooks in Codex: /hooks' : untrustedHooks();
}

export const userBytes = (): Buffer | null => { try { return readFileSync(userFile()); } catch { return null; } };

const takesPlugin = (a: Agent): a is Agent & PluginAgent => Object.hasOwn(PLUGIN_AGENTS, a);
const PROBE = { timeout: 15_000, killSignal: 'SIGKILL' } as const;
// Whether the agent's CLI says it is signed in; null where it has no command that tells.
function signedIn(agent: Agent): boolean | null {
  const { program, signIn: { state } } = HOSTS[agent], file = onPath(program);
  if (!state || !file) return null;
  const out = run(file, state.args, PROBE), said = `${out.stdout}\n${out.stderr}`;
  return state.signedIn.test(said) ? true : state.signedOut.test(said) ? false : null;
}

// The repository host the user config names, GitHub by default: the program it needs, and whether its login works. Another host than
// GitHub takes a token from a variable, which only a repository's call checks.
function repositoryHost() {
  const providers = userDoc()['providers'];
  const named = isObject(providers) ? providers['repository'] : undefined;
  const provider = typeof named === 'string' ? named : 'github';
  if (provider === 'github') {
    const gh = onPath('gh');
    return { provider, program: 'gh', found: gh !== undefined, login: gh ? run(gh, ['auth', 'status', '--hostname', process.env['GH_HOST'] || 'github.com'], PROBE).status === 0 : false };
  }
  const token = TOKENS[provider];
  return { provider, program: null, found: null, login: token && !process.env[token] ? false : null };
}

export type Machine = { agents?: string[]; yes: boolean; models: boolean; json: boolean };
// Names the agents, their plugin and sign-in, git and the repository host's login; then, after a yes, installs the plugin where an agent
// lacks it and sets the models the user config lacks. The models come from the plugin's script, so where no agent has the plugin yet,
// they are proposed and asked about after the install.
export async function setupMachine(c: Machine) {
  const wanted = AGENTS.filter((a) => c.agents?.includes(a) ?? true);
  const found = wanted.filter((a) => onPath(HOSTS[a].program));
  const agents = found.map((a) => ({ agent: a, plugin: takesPlugin(a) ? installOf(a)?.version ?? null : null, signedIn: signedIn(a), signIn: [HOSTS[a].program, ...HOSTS[a].signIn.args].join(' ') }));
  const git = onPath('git') !== undefined;
  const repository = repositoryHost();
  const hosts = found.filter(takesPlugin).filter((h) => !current(h));
  // Where no agent is found, any one will do; a named one that is missing is named either way.
  const missing = wanted.filter((a) => !found.includes(a) && (c.agents !== undefined || !found.length));
  const codexHooks = codexHooksFix(found, hosts) ?? null;
  const steps = [
    ...missing.map((a) => `install ${HOSTS[a].name} (${HOSTS[a].program}): ${FROM[a]}`),
    ...(git ? [] : [`install git: ${FROM.git}`]),
    ...(repository.program === 'gh' && !repository.found ? [`install the GitHub CLI (gh): ${FROM.gh}`] : []),
    ...(repository.found && !repository.login ? ['log in to GitHub: gh auth login'] : []),
    ...(!repository.program && repository.login === false ? [`log in to ${repository.provider}: set ${TOKENS[repository.provider] ?? ''}`] : []),
    ...agents.filter((a) => a.signedIn !== true).map(({ agent, signedIn: state }) => {
      return `sign in to ${HOSTS[agent].name}${state === false ? '' : ', where you have not'}: ${[HOSTS[agent].program, ...HOSTS[agent].signIn.args].join(' ')}`;
    }),
    ...(found.includes('opencode') ? [`OpenCode takes the plugin by its own steps: ${HOSTS.opencode.install('stable').join(' && ')}`] : []),
    ...skillsSteps(found, hosts),
    ...(codexHooks === null ? [] : [`Codex hooks: ${codexHooks}`]),
  ];

  // The models, once an agent has the plugin at this version; undefined before.
  const planModels = () => {
    const at = found.filter(takesPlugin).find(current);
    if (!at) return undefined;
    const planned = userBytes();
    // The write checks the config with the plugin agent's loader: at's where the config names no agent.
    useAgent(at);
    try { return { planned, ...proposedRoles(scriptIn(pluginFolder(at), 'skills/setup/scripts/agents.mts'), found, planned) }; } catch (e) {
      const step = `models: not proposed, fix this first: ${(e as Error).message.trim()}`;
      if (c.yes) warn(step);
      return { planned, items: [], tables: '', steps: [step] };
    }
  };
  let plan = planModels();
  if (!plan && !hosts.length && found.length) steps.push('models: proposed once Claude Code, Codex, Antigravity or Copilot CLI has the plugin');
  if (c.json) {
    console.log(printableJson({ agents, git, repository, hosts, codexHooks, items: plan?.items ?? [], steps: [...steps, ...plan?.steps ?? []] }));
    return;
  }

  const said = (state: boolean | null) => (state === null ? 'not checked' : state ? 'yes' : 'no');
  console.log(['cedarloom setup: this machine',
    ...agents.map((a) => `  ${HOSTS[a.agent].name}: plugin ${takesPlugin(a.agent) ? a.plugin ?? 'none' : 'not checked'}, signed in: ${said(a.signedIn)}`),
    ...(found.length ? [] : ['  no agent found']),
    `  git: ${git ? 'found' : 'missing'}`,
    `  ${repository.provider}: ${repository.program ? `${repository.program} ${repository.found ? 'found' : 'missing'}, ` : ''}login works: ${said(repository.login)}`,
  ].join('\n'));
  const show = () => {
    if (c.models && plan?.tables) console.log(plan.tables);
    if (plan?.items.length) console.log([`user config ${userFile()}:`, ...plan.items.map((i) => `  ${itemText(i, c.models)}`)].join('\n'));
  };
  show();
  if (hosts.length) console.log(`plugin to install at ${VERSION} in: ${hosts.map((h) => PLUGIN_AGENTS[h].name).join(', ')}`);
  if (hosts.includes('codex')) console.log(`review agents to put in ${codexAgentsFolder()}: cedarloom-*.toml`);
  const all = [...steps, ...plan?.steps ?? []];
  if (all.length) console.log(['your steps:', ...all.map((s) => `  ${s}`)].join('\n'));

  const again = `cedarloom setup --machine${c.agents ? ` --agents ${c.agents.join(',')}` : ''}`;
  const done = 'next: cedarloom setup in the folder of your project';
  if (!hosts.length && !plan?.items.length) {
    console.log(process.exitCode ? `next: ${again}` : found.length ? `nothing to change\n${done}` : `next: ${again}, once an agent is installed`);
    return;
  }
  if (!c.yes && !process.stdin.isTTY) {
    const own = inSession(process.env);
    console.log(`nothing applied: no terminal to ask; ${own ? `the user runs in their own terminal: ${again}` : `run it again with --yes to apply this plan\nnext: ${again} --yes`}`);
    return;
  }
  const declined = () => console.log(`nothing applied\nnext: ${again}`);
  if (!c.yes && !(await asked('Apply this plan? [y/N] '))) return declined();
  if (hosts.length) install(hosts);
  if (plan) { if (plan.items.length) write(plan.items, plan.planned); }
  else if ((plan = planModels())) {
    show();
    if (plan.steps.length) console.log(['your steps:', ...plan.steps.map((s) => `  ${s}`)].join('\n'));
    if (plan.items.length) {
      if (!c.yes && !(await asked('Set these models? [y/N] '))) return declined();
      write(plan.items, plan.planned);
    }
  }
  console.log(process.exitCode ? `next: ${again}` : done);
}
