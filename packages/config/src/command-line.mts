// The command line of config.mts, whose head names its arguments.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { HOSTED, REPO_NAME } from '@cedarloom/contracts/names';
import { OWNER_KIND_NAMES } from '@cedarloom/contracts/owner-paths';
import type { ModelSource } from '@cedarloom/contracts/model';
import { experimentalRuntime } from '@cedarloom/contracts/sandbox';
import type { Secret } from '@cedarloom/contracts/session';
import { agent } from '@cedarloom/hosts/agent/contract';
import { type Agent, AGENTS, DEFAULT_AGENT, HOSTS } from '@cedarloom/hosts/registry';
import { METRICS } from '@cedarloom/shared/metrics';
import { type Limits, sessionOf, type WeekLimit } from '@cedarloom/shared/order';
import { RISKS } from '@cedarloom/shared/ranks';
import { configSchema } from './config-schema.mts';
import { readJson } from './files.mts';
import { BATCH_RISKS, GATE_KEYS, POINT_NAMES } from './flow.mts';
import { capabilitiesOf, gatesLine, modelLine, modelOf, writeSessionEnv } from './hook-output.mts';
import { cut, leftOut } from './hook-settings.mts';
import { hostShown } from './host.mts';
import { DEFAULTS } from './layers.mts';
import { originOnce } from './origin.mts';
import { type Resolved, resolveConfig, resolveFull } from './resolve.mts';
import { commandLabel } from './role-picks.mts';
import { type Action, ACTIONS, levelOf, type Match, MATCH_FIELDS, MERGES, READ_AT, type Scoped, upToOf } from './action-rows.mts';
import { FEATURES, type Features, LABEL_ROLES } from './settings-guard.mts';
import { agentModelsOf, type Lists } from './settings-models.mts';
import { type Candidate, described, type Grades, LIST_ROLES, type Reviewer, type Role } from './settings-roles.mts';
import { CONTEXT_CAP, instructionLayers } from './settings-rules.mts';
import { SECRETS, type TokenSource } from './settings-session.mts';
import { codeOf, type Layer, Refused, shown } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

const ignoredLine = (result: Resolved) => `CedarLoom config: ${result.files.project}: keys this plugin version does not know, ignored: ${cut(result.ignored.join(', '))}. A newer version's setting needs a plugin update; remove a stale key.`;

// The --json object of a resolved config.
function printedOf(result: Resolved, repo: string | undefined, lists?: Lists) {
  const instructions = instructionLayers(result.features, process.env, repo, result.files.user);
  // featureDetails: each feature's config key (null when only its parts switch), value, default, the layer that set it, whether it
  // calls a model, the scopes it may be set in, any project-layer direction rule, and its parts (the automatic runs under it).
  type Scope = Exclude<Layer, 'default'>;
  type ProjectRule = 'on-only' | 'off-only' | null;
  const USER_SCOPE: Scope[] = ['user'];
  const OWNER_SCOPES: Scope[] = ['user', 'owner', 'local'];
  const ALL_SCOPES: Scope[] = ['user', 'owner', 'local', 'project'];
  const partOf = (key: string, scopes: Scope[], project: ProjectRule) => ({
    key,
    value: key.split('.').reduce<unknown>((o, k) => (isObject(o) ? o[k] : undefined), result) === true,
    default: false,
    layer: result.sources[key] ?? 'default',
    model: true,
    scopes,
    project,
  });
  const triggerPart = (name: string) => partOf(`flow.triggers.${name}.enabled`, ALL_SCOPES, 'off-only');
  const scheduleParts = ['maintain', 'backlog', 'maintain-merges', 'backlog-merges', 'triage', 'triage-opened', 'analyze'].map(triggerPart);
  const featureDetails = {
    ...Object.fromEntries(Object.entries(FEATURES).map(([key, f]) => {
      const scopes = 'userOnly' in f ? USER_SCOPE : f.model ? OWNER_SCOPES : ALL_SCOPES;
      const project: ProjectRule = f.model || 'userOnly' in f ? null : 'on-only';
      return [key, { key: `features.${key}`, value: result.features[key as keyof Features], default: f.default, layer: result.sources[`features.${key}`], model: f.model, scopes, project, parts: [] }];
    })),
    alerts: {
      key: 'alerts.enabled',
      value: result.alerts.enabled,
      default: true,
      layer: result.sources['alerts.enabled'],
      model: false,
      scopes: ALL_SCOPES,
      project: 'off-only' as ProjectRule,
      parts: [triggerPart('alerts')],
    },
    monitor: {
      key: 'monitor.scripts',
      value: result.monitor.scripts,
      default: true,
      layer: result.sources['monitor.scripts'],
      model: false,
      scopes: USER_SCOPE,
      project: null as ProjectRule,
      parts: [],
    },
    schedules: {
      key: null,
      value: scheduleParts.some((p) => p.value),
      default: false,
      layer: 'default' as Layer,
      model: false,
      scopes: [] as Scope[],
      project: null as ProjectRule,
      parts: scheduleParts,
    },
  };
  // A credential's command shows its program alone: its arguments stay out, as in the text.
  const shownSecret = (source: Secret | null) => (source && 'command' in source ? { command: source.command[0] ?? '' } : source);
  const shownSource = (source: TokenSource | null) => (source && 'app' in source ? { app: { ...source.app, key: shownSecret(source.app.key) } } : shownSecret(source));
  const shownModel = (source: ModelSource) => ('command' in source ? { ...source, command: source.command[0] ?? '' } : source);
  const workers = { ...result.workers, models: Object.fromEntries(Object.entries(result.workers.models).map(([name, source]) => [name, shownModel(source)])), tokens: Object.fromEntries(Object.entries(result.workers.tokens).map(([name, source]) => [name, shownSource(source)])), ...Object.fromEntries(SECRETS.map((key) => [key, shownSecret(result.workers[key])])) };
  const hooks = { ...result.hooks, sources: Object.fromEntries(Object.entries(result.hooks.sources).map(([name, source]) => [name, { ...source, secret: shownSecret(source.secret) }])) };
  const chat = Object.fromEntries(Object.entries(result.chat).map(([name, link]) => [name, { ...link, token: shownSecret(link.token) }]));
  const defaults = (readJson(DEFAULTS) as { grades: Grades }).grades;
  // instructionLimit: the bytes the instructions share in the session context. repo: the owner/repo of the local layer, which cedarloom config set --scope local writes.
  const { gates, ...settings } = result;
  return { ...settings, flow: { ...result.flow, gates }, workers, hooks, chat, featureDetails, agentModels: agentModelsOf(defaults, lists), instructions, instructionLimit: CONTEXT_CAP, repo: repo ?? null };
}

// --repos: the config of each repository stdin names, with the cedarloom.json text of its default branch (null without one), as
// --repository - --repo <owner/repo> --json gives it one at a time, or { error } with the refusal.
function printRepos(usage: string, alone: boolean) {
  if (!alone) throw new Refused(`--repos: takes no other argument\n${usage}`);
  let input: unknown;
  try { input = JSON.parse(readFileSync(0, 'utf8')); } catch (error) { throw new Refused(`--repos: stdin is no JSON: ${(error as Error).message}\n${usage}`); }
  if (!isObject(input) || !Object.entries(input).every(([name, text]) => REPO_NAME.test(name) && (text === null || typeof text === 'string'))) throw new Refused(`--repos: stdin must be an object of owner/repo keys, each the text of its cedarloom.json or null\n${usage}`);
  const printed = Object.fromEntries(Object.entries(input).map(([repo, text]) => {
    try {
      const result = resolveConfig({ project: null, repo, ...(text === null ? {} : { repository: '-', text: text as string }) });
      for (const e of result.errors) console.error(`error: ${repo}: ${e}`);
      return [repo, printedOf(result, repo)];
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return [repo, { error: error.message }];
    }
  }));
  console.log(JSON.stringify(printed));
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { user: { type: 'string' }, repository: { type: 'string' }, repo: { type: 'string' }, repos: { type: 'boolean' }, schema: { type: 'boolean' }, capabilities: { type: 'boolean' }, json: { type: 'boolean' }, get: { type: 'string' }, hook: { type: 'boolean' }, roles: { type: 'boolean' }, notes: { type: 'boolean' }, models: { type: 'boolean' }, agent: { type: 'string', default: DEFAULT_AGENT } },
  });
  const { user, repository, repo, repos, schema, capabilities, json, get, hook, roles, notes, models, agent: name } = values;
  const named = user !== undefined || repository !== undefined || repo !== undefined;
  const usage = 'usage: node config.mts [<project path> | [--user <file>] [--repository <file>] [--repo <owner/repo>]] [--models] [--json | --get <key>] | node config.mts --repos | node config.mts --schema | node config.mts [<project path>] --capabilities | node config.mts [<project path>] --hook | --roles | --notes [--agent claude|codex|antigravity|opencode|copilot]\n<key>: a dotted path into the --json object, such as trustedAuthors or labels.ready\n--models: ask the CLI of each other agent for its model list and refuse a model it does not list (slow; config show and doctor pass it)\n--repos: stdin holds { "<owner/repo>": <its cedarloom.json text or null> }';
  // The outputs for a session on --agent, one at a time and with no other option.
  const forSession = [hook, roles, notes].filter(Boolean).length;
  if (schema) {
    if (process.argv.length > 3) throw new Refused(`--schema: takes no other argument\n${usage}`);
    return console.log(JSON.stringify(configSchema()));
  }
  if (repos) return printRepos(usage, !positionals.length && !named && !capabilities && !json && get === undefined && !forSession && !models && name === DEFAULT_AGENT);
  if (positionals.length > 1 || (named && positionals.length) || (json && get !== undefined) || (forSession && (forSession > 1 || named || capabilities || json || get !== undefined || models)) || (capabilities && (named || json || get !== undefined || models)) || !AGENTS.includes(name as Agent) || (!forSession && name !== DEFAULT_AGENT)) throw new Refused(usage);
  if (repo !== undefined && !REPO_NAME.test(repo)) throw new Refused(`--repo: must name a repository as owner/repo\n${usage}`);
  if (notes) return console.log(readFileSync(fileURLToPath(new URL(`../../hosts/src/agent/${name}-notes.md`, import.meta.url)), 'utf8').trim());
  const project = positionals[0] ?? null;
  if (capabilities) {
    const result = resolveConfig({ project: project ?? '.', env: process.env, listAgents: false });
    for (const e of result.errors) console.error(`error: ${e}`);
    return console.log(JSON.stringify(capabilitiesOf(result), null, 2));
  }
  // The repository: --repo, else the project folder's origin, so autonomy.level and limits show for the folder config show runs in.
  const origin = project ? originOnce(project) : undefined;
  const lookup = { project, userAt: user, repository, repo: repo ?? (hook || roles ? undefined : origin?.()), origin };
  const lists: Lists = new Map();
  const { result, warnings, defaultSession } = hook || roles ? { ...leftOut(lookup.project ?? '.', process.env), defaultSession: 'plain' } : { ...resolveFull({ ...lookup, listAgents: models === true, lists }), warnings: [] };
  if (hook) {
    // Claude Code shows systemMessage to the user as a warning, not as a hook failure.
    const { envFile } = HOSTS[name as Agent];
    const envWarning = envFile ? writeSessionEnv(envFile, process.env) : undefined;
    const additionalContext = [...warnings.map(({ layer }) => `CedarLoom config: the ${layer} config was refused and left out.`), 'CedarLoom: active'].join('\n');
    const messages = [...warnings.map(({ shown }) => shown), ...(envWarning ? [envWarning] : []), ...result.errors.map((e) => `CedarLoom config: ${e}`), ...(result.ignored.length ? [ignoredLine(result)] : [])];
    return console.log(JSON.stringify({ ...(messages.length ? { systemMessage: messages.join('\n') } : {}), hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
  }
  for (const e of result.errors) console.error(`error: ${e}`);
  if (roles) {
    for (const { shown: text } of warnings) console.error(text);
    return console.log(`${modelLine(result, name as Agent)}\n${gatesLine(result.flow)}`);
  }
  const host = hostShown(process.env);
  const printed = { ...printedOf(result, lookup.repo, lists), host };
  const { instructions } = printed;
  if (json) return console.log(JSON.stringify(printed, null, 2));
  if (get !== undefined) {
    // Each step of the path an own key of an object, never a list's index or a string's property.
    const value = get.split('.').reduce<unknown>((o, k) => (isObject(o) && Object.hasOwn(o, k) ? o[k] : undefined), printed);
    if (value === undefined) {
      console.error(`${shown(get)}: no such key\n${usage}`);
      process.exitCode = 2;
      return;
    }
    const plain = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
    for (const line of Array.isArray(value) ? value : [value]) console.log(plain(line));
    return;
  }
  console.log(`Files: ${Object.entries(result.files).map(([layer, path]) => `${layer} ${path}`).join('; ')}`);
  console.log(`instructions: ${instructions.length ? `${instructions.map((l) => `${l.name} ${shown(l.file)}${l.error ? ` (not added: ${l.error})` : l.bytes === undefined ? '' : ` (${l.bytes} bytes, ${l.room} left)`}`).join('; ')}; limit ${CONTEXT_CAP} bytes` : 'none, the rules feature is off'}`);
  if (result.ignored.length) console.log(ignoredLine(result));
  // Each candidate list in its order of preference.
  const ranked = (candidates: Candidate[]) => candidates.map(described).join(' or ');
  // A grade first, then the candidates it names.
  const shownRole = (r: Role) => `${r.grade ? `${r.grade}${r.effort ? ` ${r.effort.low === r.effort.high ? r.effort.low : `${r.effort.low} to ${r.effort.high}`}` : ''}: ` : ''}${ranked(r.candidates)}${(r.sized ?? []).map((c) => `; size ${c.size}: ${described(c)} (bench ${shown(c.bench)})`).join('')}`;
  console.log(`agents: ${result.agents.join(', ')}`);
  for (const role of LIST_ROLES) console.log(`${role}: ${shownRole(result.models[role])} (${result.models[role].layer})`);
  console.log(`review: ${result.models.review.map((r) => `${'candidates' in r ? shownRole(r) : commandLabel(r)} (${r.layer})`).join(', ')}`);
  console.log(`verifier: ${modelOf(result.verifier)}`);
  // Each risk level of each role; the role lines above are its critical level.
  const levelLines = (['build', 'review', 'verify'] as const).flatMap((role) => RISKS.map((risk) => {
    const level: Reviewer[] = [result.models.levels[role][risk]].flat();
    return { role, risk, level };
  }));
  for (const { role, risk, level } of levelLines) console.log(`${role}.${risk}: ${level.map((r) => `${'candidates' in r ? shownRole(r) : commandLabel(r)} (${r.layer})`).join(', ')}`);
  const list = (values: string[]) => (values.length ? values.map(shown).join(', ') : 'none');
  console.log(`features: ${Object.entries(result.features).map(([key, on]) => `${key} ${on ? 'on' : 'off'}`).join(', ')}`);
  console.log(`monitor: ${Object.entries(result.monitor).map(([key, on]) => `${key} ${on ? 'on' : 'off'}`).join(', ')}`);
  const { unusedFenceDays, auto } = result.kaizen;
  console.log(`kaizen: unusedFenceDays ${unusedFenceDays}, auto ${auto ? `${list(auto.actions)}, at most ${auto.tokensPerWeek} tokens in 7 days, repositories ${auto.repos ? list(auto.repos) : 'all'}, hours ${auto.hours ?? 'any'}` : 'off'}`);
  console.log(`mode: ${result.mode}`);
  console.log(`merges by itself: ${MERGES[levelOf(result.answers.merge)]}`);
  console.log(`decisions: target ${result.decisions.target}`);
  console.log(`reviewFindings: ${result.reviewFindings ?? 'summary on a public repository, full on a private one'}`);
  console.log(`sensitivePaths, besides the built-in list: ${list(result.sensitivePaths)}`);
  for (const kind of OWNER_KIND_NAMES) console.log(`ownerPaths.${kind}: allow ${list(result.ownerPaths[kind].allow)}; block ${list(result.ownerPaths[kind].block)}`);
  console.log(`generated, besides the built-in list: ${list(result.generated)}`);
  console.log(`trustedAuthors: ${list(result.trustedAuthors)}`);
  console.log(`reviewBots: ${list(result.reviewBots.logins)}`);
  const { off, add } = result.branchRules;
  console.log(`branchRules, beside the host's: off ${list(off)}; added ${Object.keys(add).length ? shown(JSON.stringify(add)) : 'none'}`);
  const layerOf = (key: string) => result.sources[`flow.${key}`];
  console.log(`flow: followUps ${result.flow.followUps} (${layerOf('followUps')}), recheckShare ${result.flow.recheckShare} (${layerOf('recheckShare')}), growth ${result.flow.growth.percent} percent (${layerOf('growth.percent')}) and ${result.flow.growth.lines} lines (${layerOf('growth.lines')})`);
  console.log(`flow.default: ${result.flow.default} (${layerOf('default')})`);
  const batch = result.flow.batch;
  console.log(`flow.batch: ${batch.enabled ? 'on' : 'off'} (${layerOf('batch.enabled')}), flow ${BATCH_RISKS.map((r) => `${r} ${batch.flow[r]}`).join(', ')} (${layerOf('batch.flow')}), at most ${batch.issues} issues (${layerOf('batch.issues')}), soft ${batch.softFiles} (${layerOf('batch.softFiles')}) and hard ${batch.hardFiles} files (${layerOf('batch.hardFiles')})`);
  for (const [i, r] of result.flow.select.entries()) {
    const when = Object.entries(r.when).map(([k, v]) => `${k} ${(v as string[]).map(shown).join(', ')}`).join('; ') || 'any run';
    console.log(`flow.select[${i}] (${r.layer}): ${when} -> ${r.template}${r.step !== undefined ? ` at ${r.step}` : ''}`);
  }
  for (const [name, t] of Object.entries(result.flow.triggers)) {
    console.log(`flow.triggers.${name} (${result.sources[`flow.triggers.${name}`]}): ${t.enabled ? 'on' : 'off'}, ${t.trigger}${t.at ? ` ${t.at}` : ''}${t.count === undefined ? '' : ` ${t.count}`}${t.filter?.labels ? ` ${t.filter.labels.map(shown).join(', ')}` : ''} -> ${t.flow}${t.models ? `, models ${t.models.map((c) => `${c.agent}/${c.model}${c.effort ? ` ${c.effort}` : ''}`).join(', ')}` : ''}`);
  }
  const { gates } = result;
  console.log(`flow.gates: ${GATE_KEYS.flatMap((key): [string, unknown][] => (key === 'recheck' ? [['recheck.from', gates.recheck.from], ['recheck.below', gates.recheck.below]] : [[key, gates[key]]])).map(([key, value]) => `${key} ${String(value)} (${layerOf(`gates.${key}`)})`).join(', ')}`);
  const p = result.flow.points, { before } = p.gate, { conflict } = p.followUp;
  for (const name of POINT_NAMES) {
    const steps = name === 'gate.before' ? before.map((s) => `run ${s.run.map(shown).join(' ')}${s.files ? ` on ${s.files.map(shown).join(' ')}` : ''} (${s.layer})`)
      : name === 'followUp.conflict' && conflict ? [...conflict.steps.map((s) => `container ${shown(s.container)} (project)`), `gate container ${shown(conflict.gate.container)} (project)`]
      : name === 'merge.before' ? p.merge.before.map((s) => `${'run' in s ? `run ${s.run.map(shown).join(' ')}` : `ext ${s.ext}`}, atNever ${s.atNever} (${s.layer})`)
      : name === 'followUp.conflict' ? []
      : ({ 'ready.before': p.ready.before, 'followUp.redCi': p.followUp.redCi, 'followUp.redCiFix': p.followUp.redCiFix, 'followUp.conflictFix': p.followUp.conflictFix, 'review.before': p.review.before, 'review.findings': p.review.findings, 'pr.before': p.pr.before })[name].map((s) => `${'run' in s ? `run ${s.run.map(shown).join(' ')}` : `ext ${s.ext}`} (${s.layer})`);
    console.log(`flow.points.${name}: ${steps.length ? steps.join('; ') : 'none'}`);
  }
  console.log(`guard.rules: ${list(Object.entries(result.guard.rules).map(([id, { enabled, action, reason, layers }]) => `${id} ${[enabled === undefined ? [] : `${enabled ? 'on' : 'off'} (${layers.enabled})`, action === undefined ? [] : `${action} (${layers.action})`, reason === undefined ? [] : `reason ${JSON.stringify(shown(reason))} (${layers.reason})`].flat().join(', ')}`).concat(result.guard.own.map(({ id, enabled, action, layer }) => `${id} ${enabled ? action : 'off'} (${layer})`)))}`);
  console.log(`guard.tools: ${list(result.guard.tools.map(({ tool, command, folder, path, reads, layer }) => `${shown(tool)} ${reads ? 'only reads' : Object.entries({ command, folder, path }).flatMap(([key, inputs]) => (inputs ? [`${key} ${inputs.join(' ')}`] : [])).join(', ')} (${layer})`))}`);
  console.log(`dispatchWorkflows: ${list(result.dispatchWorkflows)}`);
  console.log(`providers: ${HOSTED.map((c) => `${c} ${result.providers[c]}${result.experimental.includes(c) ? ' (experimental)' : ''}`).join(', ')}`);
  console.log(`gate: minutes ${result.gate.minutes}`);
  console.log(`alerts: ${result.alerts.enabled ? 'on' : 'off'} (${result.sources['alerts.enabled']})`);
  console.log(`daysKept: ${result.daysKept}`);
  console.log(`pluginAgent: ${result.pluginAgent}`);
  console.log(`accounts: ${Object.entries(result.accounts).map(([agent, a]) => `${agent} ${a.provider} (${a.layer})`).join(', ')}`);
  console.log(`usage.lines: ${Object.entries(result.usage.lines).map(([agent, l]) => `${agent} ${l.fiveHour}/${l.weekly} (${l.layer})`).join(', ')}`);
  console.log(`caps: ${METRICS.map((m) => `${m} ${result.caps[m] ? 'on' : 'off'}`).join(', ')}, waits ${result.caps.waits === false ? 'off' : `${result.caps.waits} hours`}, progress ${result.caps.progress ? 'on' : 'off'}`);
  console.log(`maxWorkers: ${result.maxWorkers}`);
  console.log(`host.json (${shown(host.file)}): ${host.error ? `${host.error}, so no worker starts` : Object.entries(host.settings).map(([key, { value, layer }]) => `${key} ${value} (${layer})`).join(', ')}`);
  console.log(`maxOpenPullRequests: ${result.maxOpenPullRequests}`);
  console.log(`maxNeedsOwner: ${result.maxNeedsOwner}`);
  console.log(`maxTokensPerWeek: ${result.maxTokensPerWeek || 'off'}`);
  console.log(`mergeHours: ${result.mergeHours || 'off'}`);
  if (result.limits) console.log(`limits: maxWorkers ${result.limits.maxWorkers}, maxOpenPullRequests ${result.limits.maxOpenPullRequests}`);
  console.log(`workerPermissionMode: ${result.workerPermissionMode}`);
  // The form and its path or program only: a command's arguments stay out.
  const experimentalSecrets = new Set<string>(AGENTS.flatMap((a) => { const t = agent(a).token; return t?.experimental ? [t.key] : []; }));
  const form = (source: TokenSource | null): string => (!source ? 'not set' : 'app' in source ? `app ${shown(source.app.client)} (${form(source.app.key)})${source.app.approve ? ', approves what it may merge' : ''}` : 'file' in source ? `file ${shown(source.file)}` : `command ${shown(source.command[0] ?? '')}`);
  for (const key of SECRETS) console.log(`workers.${key}: ${form(result.workers[key])}${result.workers[key] && experimentalSecrets.has(key) ? ' (experimental)' : ''}`);
  const tokens = Object.entries(result.workers.tokens);
  if (!tokens.length) console.log('workers.tokens: none');
  for (const [name, source] of tokens) console.log(`workers.tokens.${name}: ${form(source)}`);
  const routes = Object.entries(result.workers.models);
  if (!routes.length) console.log('workers.models: none');
  for (const [name, source] of routes) console.log(`workers.models.${name}: ${['baseUrl' in source ? `at ${shown(source.baseUrl)}` : [], 'file' in source || 'command' in source ? form(source) : []].flat().join(', ')}`);
  console.log(`session: ${shown(result.session)}`);
  console.log(`sandbox: ${result.sandbox}`);
  console.log(`sandboxDomains: ${result.sandboxDomains.length ? list(result.sandboxDomains) : 'open network'}`);
  console.log(`sandboxNetwork: ${result.sandboxNetwork ?? 'the engine\'s own'}`);
  console.log(`sandboxRuntime: ${result.sandboxRuntime ? `${result.sandboxRuntime}${experimentalRuntime(result.sandbox, result.sandboxRuntime) ? ' (experimental)' : ''}` : 'the engine\'s default'}`);
  console.log(`terminalCommand: ${result.terminalCommand ? result.terminalCommand.map(shown).join(' ') : 'the platform default'}`);
  console.log(`containerEngine: ${result.containerEngine ?? 'none'}`);
  const servers = Object.entries(result.modelServers);
  console.log(`modelServers: ${servers.length ? servers.map(([id, ref]) => `${id} ${ref}`).join(', ') : 'none'}`);
  console.log(`worktreesBesideClone: ${result.worktreesBesideClone ? 'on' : 'off'}`);
  console.log(`sessionHours: ${result.sessionHours}`);
  console.log(`app: stalePollMinutes ${result.app.stalePollMinutes}, failedTaskHours ${result.app.failedTaskHours}, usageNearPoints ${result.app.usageNearPoints}, stuckMinutes ${result.app.stuckMinutes}`);
  console.log(`resumeOnReply: ${result.resumeOnReply ? 'on' : 'off'} (${result.sources['resumeOnReply']})`);
  console.log(`stacks: ${result.stacks ? 'on' : 'off'} (${result.sources['stacks']})`);
  console.log(`labels: ${LABEL_ROLES.map((r) => `${r} ${shown(result.labels[r])}`).join(', ')}`);
  console.log(`priority, the project config's: ${result.priority ?? 'none'}`);
  console.log(`autonomy.level: ${shown(result.autonomy.level)}`);
  console.log(`autonomy.approvePlans: ${result.autonomy.approvePlans}`);
  const matchText = (e: Match) => (Object.keys(e).length === 1 ? Object.values(e)[0]! : Object.entries(e).map(([k, v]) => `${k}=${v}`).join(' '));
  const scoped = (a: Action) => (a in MATCH_FIELDS ? `; allow ${result.scopes[a as Scoped].allow.map((l) => list(l.map(matchText))).join(' and ') || 'any'}; block ${list(result.scopes[a as Scoped].block.map(matchText))}` : '');
  const answerText = (a: Action) => { const at = READ_AT[a], row = result.answers[a], form = at ? row[at] : upToOf(a, row); return typeof form === 'string' ? form : `upTo ${form.upTo}, answer ${form.answer ?? 'notify'}`; };
  for (const a of ACTIONS) console.log(`autonomy.actions.${a}: ${answerText(a)}${scoped(a)}`);
  console.log(`scoring: sample ${result.scoring.sample}%, scorers ${result.scoring.scorers ? list(result.scoring.scorers) : 'all'}${result.scoring.off.length ? `, off ${list(result.scoring.off)}` : ''}`);
  console.log(`bench: suites ${list(result.bench.suites)}, k ${result.bench.k}, maxTokens ${result.bench.maxTokens ?? 'none'}, retainTrials ${result.bench.retainTrials}, regression ${result.bench.regression}`);
  console.log(`watch.cleanupTime: ${result.watch.cleanupTime}`);
  console.log(`watch.logLevel: ${result.watch.logLevel}`);
  console.log(`watch.logDays: ${result.watch.logDays}`);
  // An entry as its name, then watched false, its mode, whoseWork, priority, autonomy, session, limits, path and area names where set.
  const entry = (name: string, e: Partial<Limits> & WeekLimit & { watched?: boolean; workMode?: string; whoseWork?: string; priority?: string; autonomy?: { level?: string }; session?: string; path?: string; areas?: Record<string, unknown> }, resolvedSession?: string) => [name, e.watched === false ? 'watched false' : '', e.workMode, e.whoseWork === undefined ? '' : `whoseWork ${e.whoseWork}`, e.priority, e.autonomy?.level === undefined ? '' : `autonomy ${e.autonomy.level}`, (resolvedSession ?? e.session) === undefined ? '' : `session ${shown(resolvedSession ?? e.session!)}`, e.maxWorkers === undefined ? '' : `maxWorkers ${e.maxWorkers}`, e.maxOpenPullRequests === undefined ? '' : `maxOpenPullRequests ${e.maxOpenPullRequests}`, e.maxTokensPerWeek ? `maxTokensPerWeek ${e.maxTokensPerWeek}` : '', e.path, Object.keys(e.areas ?? {}).filter((k) => !k.startsWith('//')).map(shown).join(', ').replace(/^(?=.)/, 'areas ')].filter(Boolean).join(' ');
  console.log(`owners, watched: ${list(Object.entries(result.owners).map(([login, o]) => entry(login, o)))}`);
  console.log(`repos, watched: ${list(Object.entries(result.repos).map(([repo, e]) => entry(repo, e, sessionOf(result, repo, defaultSession))))}`);
  // The model roles carry their own layer, so models counts once per layer that sets a role or a level.
  const modelRoles: Reviewer[] = [...LIST_ROLES.map((r) => result.models[r]), ...result.models.review, ...(result.models.verify ? [result.models.verify] : []), ...levelLines.flatMap(({ level }) => level)];
  const modelLayers = [...new Set(modelRoles.map((r) => r.layer).filter((l) => l !== 'default'))].map((layer) => `models (${layer})`);
  console.log(`set outside the defaults: ${list([...Object.entries(result.sources).filter(([, layer]) => layer !== 'default').map(([key, layer]) => `${key} (${layer})`), ...modelLayers])}`);
}

/** The loader's command line, over this process's arguments. */
export function runCommand() {
  try {
    main();
  } catch (error) {
    if (!(error instanceof Refused) && codeOf(error) !== 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && codeOf(error) !== 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw error;
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
