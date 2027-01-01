// Models and servers: the models each agent lists, which a config's candidates are held to, and the model servers of extensions (modelServers).
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { EXTENSION_PROVIDER, isExtensionProvider } from '@cedarloom/contracts/names';
import { agent } from '@cedarloom/hosts/agent/contract';
import { EFFORTS, MODELS } from '@cedarloom/hosts/claude';
import { CODEX_EFFORTS } from '@cedarloom/hosts/codex';
import { COPILOT_EFFORTS } from '@cedarloom/hosts/copilot';
import { LOW, VENDOR_MODEL } from '@cedarloom/hosts/host';
import { OPENCODE_MODEL } from '@cedarloom/hosts/opencode';
import { type Agent, HOSTS, runsOpenModels } from '@cedarloom/hosts/registry';
import { escaped } from '@cedarloom/shared/child';
import { program } from '@cedarloom/shared/git';
import { belowHigh, RISKS } from '@cedarloom/shared/ranks';
import { AGENT_NAMES } from './agent-names.mts';
import { candidatesOf, GRADES, type Grades, gradeTable, rowsOf } from './settings-roles.mts';
import { entries, type Env, type Found, inCode, keyed, named, pattern, Refused, type Schema } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The model a role without a candidate on agent runs there, as the model line and review.mts name it.
export const defaultModel = (agent: Agent) => `the ${AGENT_NAMES[agent]} default model`;
const AGENT_RUN = fileURLToPath(new URL('../../hosts/src/agent/run.mts', import.meta.url));
// An OpenCode provider id that modelServers maps to an extension's model server.
const MODEL_SERVER_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export type ModelSettings = {
  // The model servers of approved extensions, <extension id>/<provider>, by the OpenCode provider id whose candidates run on them.
  modelServers: Record<string, string>;
};

// The model names agent lists, or undefined where the list cannot be read: its program is missing, or the call fails or times out.
// Claude Code, OpenCode and Copilot CLI have no list.
export function listedModels(name: Agent, env: Env, timeoutMs = 15_000): string[] | undefined {
  const provider = agent(name);
  const file = provider.models && program(provider.program, env['PATH'] ?? '');
  if (!file) return undefined;
  try {
    const parsed: unknown = JSON.parse(execFileSync(process.execPath, [AGENT_RUN, 'models', name, file], { env, cwd: homedir(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: timeoutMs, killSignal: 'SIGKILL', windowsHide: true }));
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every((m) => typeof m === 'string' && m.length > 0) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

// The agents' model lists read already, which a lookup adds to.
export type Lists = Map<Agent, string[] | undefined>;
// Refuses a model of the layers found that its agent does not list: only the user and local config name another agent, so it is that
// file's error.
export function refuseUnlisted(found: Found[], defaults: Grades, lists: Lists, env: Env): void {
  const unlisted: string[] = [];
  for (const { path, at, models } of found) {
    for (const [key, c] of candidatesOf(models, at)) {
      if (!lists.has(c.agent)) lists.set(c.agent, listedModels(c.agent, env));
      const known = lists.get(c.agent);
      if (known && known.length > 0 && !known.includes(c.model)) unlisted.push(`${path}: ${key}.model: ${AGENT_NAMES[c.agent]} lists no model ${c.model}`);
    }
  }
  // The grade rows of the user config's other agents.
  const userFound = found.find(({ layer }) => layer === 'user');
  const { agents, grades } = (userFound?.settings ?? {}) as { agents?: Agent[]; grades?: unknown };
  const table = gradeTable(defaults, grades);
  for (const agent of agents ?? []) {
    // Its grades name open models, which run on the route a pick finds.
    if (HOSTS[agent].grade === 'openModels') continue;
    for (const grade of GRADES) {
      if (!lists.has(agent)) lists.set(agent, listedModels(agent, env));
      const known = lists.get(agent);
      const listForm = Array.isArray(table[agent]?.[grade]);
      for (const [i, { model }] of rowsOf(table, agent, grade).entries()) {
        if (known && known.length > 0 && !known.includes(model)) unlisted.push(`${userFound?.path}: grades.${agent}.${grade}${listForm ? `[${i}]` : ''}.model: ${AGENT_NAMES[agent]} lists no model ${model}; set that row in the user config`);
      }
    }
  }
  if (unlisted.length) throw new Refused(unlisted.join('\n'), 'user');
}

export function modelServerErrors(servers: unknown): string[] {
  if (servers === undefined) return [];
  const found: string[] = [];
  if (!isObject(servers)) found.push('modelServers: must map an OpenCode provider id to a model server of an approved extension, <extension id>/<provider>');
  else for (const [id, ref] of entries(servers)) {
    if (!MODEL_SERVER_ID.test(id)) found.push(`modelServers: ${escaped(id.slice(0, 80))} is no OpenCode provider id`);
    else if (!isExtensionProvider(ref)) found.push(`modelServers.${id}: must be a model server of an approved extension, <extension id>/<provider>`);
  }
  return found;
}

// The errors of the build lists of a user config's models section at path that high or critical work takes, a list for every class among
// them: such work never runs on a model server (packages/watcher/src/model-servers.mts planServer), so none names a model of servers, the modelServers.
export function serverBuildErrors(models: unknown, path: string, servers: unknown): string[] {
  const build = isObject(models) ? models['build'] : undefined;
  if (!isObject(servers)) return [];
  const lists: [string, unknown][] = isObject(build) ? RISKS.filter((risk) => !belowHigh(risk)).map((risk) => [`${path}.build.${risk}`, build[risk]]) : [[`${path}.build`, build]];
  return lists.flatMap(([at, list]) => (Array.isArray(list) ? list as unknown[] : []).flatMap((c, i) => {
    const id = isObject(c) && runsOpenModels(c['agent']) && typeof c['model'] === 'string' ? c['model'].split('/')[0]! : '';
    return Object.hasOwn(servers, id) ? [`${at}[${i}]: runs on modelServers.${id}, and high and critical work never runs on a model server: list it in ${path}.build.low and ${path}.build.medium only`] : [];
  }));
}

export const resolveModels = (user: Record<string, unknown>): ModelSettings => ({
  modelServers: Object.fromEntries(entries((user['modelServers'] as Record<string, string> | undefined) ?? {})) as Record<string, string>,
});

export const modelForms = (): Record<string, Schema> => ({
  modelServers: named('Extension model servers', inCode('a key that is no provider id is named by a text of its own', keyed(MODEL_SERVER_ID, pattern(EXTENSION_PROVIDER, 'A model server of an approved extension, <extension id>/<provider>.'), 'The model servers of approved extensions by the OpenCode provider id whose candidates run on them: a low or medium job\'s candidate <provider id>/<model> starts its server.'))),
});

// VENDOR_MODEL excluding LOW suffixes (minimal, low, ignoring case), as modelOnAgent checks Antigravity models and OpenCode efforts.
const VENDOR_MODEL_NOT_LOW = `^(?!(?:.*-)?(?:[Mm][Ii][Nn][Ii][Mm][Aa][Ll]|[Ll][Oo][Ww])$)${VENDOR_MODEL.source.slice(1)}`;

// Known models, valid effort levels and accepted name patterns per supported agent, as modelOnAgent checks them.
// For codex and antigravity, models takes the agent's live list when already read and non-empty (excluding low-effort antigravity
// slugs), else the default grades' models from models.json, as for copilot.
type AgentModels = { models: string[]; efforts: string[] | null; modelPattern?: string; effortPattern?: string };
export function agentModelsOf(defaults: Grades, lists?: Map<Agent, string[] | undefined>): Record<Agent, AgentModels> {
  const gradeModels = (a: 'codex' | 'antigravity' | 'copilot') => [...new Set(GRADES.flatMap((g) => rowsOf(defaults, a, g).map((r) => r.model)))];
  const listed = (a: 'codex' | 'antigravity', keep: (m: string) => boolean = () => true) => {
    const found = lists?.get(a)?.filter(keep);
    return found?.length ? [...new Set(found)] : gradeModels(a);
  };
  return {
    claude: { models: [...MODELS], efforts: [...EFFORTS] },
    codex: { models: listed('codex'), efforts: [...CODEX_EFFORTS], modelPattern: VENDOR_MODEL.source },
    antigravity: { models: listed('antigravity', (m) => !LOW.test(m)), efforts: [], modelPattern: VENDOR_MODEL_NOT_LOW },
    opencode: { models: [], efforts: null, modelPattern: OPENCODE_MODEL.source, effortPattern: VENDOR_MODEL_NOT_LOW },
    copilot: { models: gradeModels('copilot'), efforts: [...COPILOT_EFFORTS], modelPattern: VENDOR_MODEL.source },
  };
}
