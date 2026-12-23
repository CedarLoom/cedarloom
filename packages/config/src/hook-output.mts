// What the SessionStart hook and a worker's brief say of a resolved config: the model roles, the gates, the active capabilities.
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { githubHost } from '@cedarloom/contracts/origins';
import type { AgentUsage } from '@cedarloom/hosts/agent/contract';
import type { Agent } from '@cedarloom/hosts/registry';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { type NeedsHuman, RISKS } from '@cedarloom/shared/ranks';
import type { Usage } from './account-usage.mts';
import type { Flow } from './flow.mts';
import { openRoutes, readAccounts } from './provider-reads.mts';
import { pushHookLines } from './push-hook.mts';
import type { Resolved } from './resolve.mts';
import { commandLabel, pickReviewer, type Routes, rowsOn, SANDBOXED_REVIEW } from './role-picks.mts';
import { accountsMap } from './settings-accounts.mts';
import { levelFor } from './settings-actions.mts';
import type { Features } from './settings-guard.mts';
import { defaultModel } from './settings-models.mts';
import { type Candidate, described, GRADES, type Reviewer, type Role, rowsOf, withEffort } from './settings-roles.mts';
import { codeOf, type Env, shown } from './values.mts';

// The plugin's version, the same in every host's bundle (release.json, which the release bumps).
const PLUGIN_VERSION = (JSON.parse(readFileSync(join(PLUGIN, 'release.json'), 'utf8')) as { version: string }).version;
const SKILLS_DIR = join(PLUGIN, 'skills');

export const modelOf = (c: Candidate) => [c.model, c.effort].filter(Boolean).join(' ');

// What modelLine() and configFacts() read of a resolved config.
export type Facts = Pick<Resolved, 'grades' | 'models' | 'verifier' | 'features' | 'trustedAuthors' | 'reviewBots' | 'needsHuman' | 'answers' | 'passes' | 'flow'> & { accounts?: Resolved['accounts'] };

// The SessionStart hook's model line for a session on agent: each role's model there, else the agent's default model, and each
// reviewer as pickReviewer() picks it there, each agent's usage read once by read for all reviewers. A read that gives null has no
// reading of those agents: a pick that needs one names the reviewer's candidates, picked by usage room at review time.
export function modelLine(result: Omit<Facts, 'trustedAuthors' | 'reviewBots' | 'flow'>, agent: Agent, read: (agents: Agent[]) => AgentUsage[] | null = (agents) => readAccounts(agents, accountsMap(result.accounts)), routes: Routes = openRoutes): string {
  const fallback = defaultModel(agent);
  // The routes of every open model of the grade table, found in one search for all roles at their first use.
  let found: Record<string, string | null> | undefined;
  const routed: Routes = () => (found ??= routes([...new Set(GRADES.flatMap((g) => rowsOf(result.grades, agent, g).map((r) => r.model)))]));
  // A role's model on agent, without reading usage: a grade's first row there (rowsOn), else a list's first candidate there.
  const onAgent = (r: Role) => {
    const [c] = r.grade === undefined ? r.candidates.filter((c) => c.agent === agent) : rowsOn(result.grades, agent, r.grade, routed).map((c) => (r.effort ? withEffort(c, r.effort.low) : c));
    return c ? modelOf(c) : fallback;
  };
  const readings = new Map<string, AgentUsage>();
  let unread = false;
  const once = (agents: Agent[]) => {
    const got = read(agents.filter((h) => !readings.has(h)));
    if (!got) {
      unread = true;
      return agents.map((h): AgentUsage => ({ agent: h, reader: 'none', state: 'unknown', why: 'not read' }));
    }
    for (const h of got) readings.set(h.agent, h);
    return agents.map((h) => readings.get(h) as AgentUsage);
  };
  const runs = (r: Reviewer) => {
    if (!('candidates' in r)) return commandLabel(r);
    unread = false;
    const c = pickReviewer(r, agent, result.grades, once, process.env, routed);
    if (c === null) return `${r.grade ? `${r.grade}: ` : ''}${r.candidates.map(described).join(' or ')} ${SANDBOXED_REVIEW}`;
    if (unread) return `${r.grade}: ${r.candidates.map(described).join(' or ')}, picked by usage room at review time`;
    return c ? described(c) : `review agent ${fallback}`;
  };
  const verifier = agent === result.verifier.agent ? modelOf(result.verifier) : fallback;
  // Kept short, as it loads in every session.
  const levels = RISKS.map((r) => onAgent(result.models.levels.build[r]));
  const build = new Set(levels).size === 1 ? levels[0] : levels[0] === levels[1] ? `routine and elevated ${levels[0]}, critical ${levels[2]}` : `routine ${levels[0]}, elevated ${levels[1]}, critical ${levels[2]}`;
  return `CedarLoom model roles: build ${build} (a session CedarLoom starts; yours runs on your model), reviewers ${result.models.review.map(runs).join('; ') || 'none'} (each reviews: one on a model of this agent or as review agent in a review subagent; the others by their run lines, all in one review.mts run), verifier ${verifier} (verify, and the recheck when critical), light ${onAgent(result.models.light)} (research). Critical work runs this agent's reviewers and the verifier at effort high, or their own when higher.`;
}

// The active skills shipped in this plugin folder; away stays out while features.away is off.
function activeSkills(features: Pick<Features, 'away'>): string[] {
  try {
    return readdirSync(SKILLS_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory() && (e.name !== 'away' || features.away))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return [];
    throw error;
  }
}

// The capabilities payload for cedarloom capabilities --json: active plugin version, features, providers, active skills, and the
// GitHub host its links lead to.
export function capabilitiesOf(result: Pick<Resolved, 'features' | 'providers'>) {
  return {
    active: true as const,
    version: PLUGIN_VERSION,
    features: result.features,
    providers: result.providers,
    skills: activeSkills(result.features),
    githubHost: githubHost(),
  };
}

// The SessionStart active capability line emitted across all agents so external skills can detect CedarLoom.
export function activeLine(result: Pick<Resolved, 'features' | 'providers'>): string {
  const on = Object.entries(result.features).filter(([, enabled]) => enabled).map(([key]) => key);
  return `CedarLoom: active (v${PLUGIN_VERSION}; skills: ${activeSkills(result.features).join(', ') || 'none'}; tracker: ${result.providers.issues}; features: ${on.join(', ') || 'none'})`;
}

// The session's agent sources the file variable names (Claude Code's CLAUDE_ENV_FILE) before each shell command; returns a warning message
// on failure so the hook stays non-blocking. project: the session's folder, for the release check in git push (push-hook.mts), null
// without it; lines a later start adds go over those before.
export function writeSessionEnv(variable: string, env: Env, project: string | null): string | undefined {
  const file = env[variable];
  if (!file) return undefined;
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 0o600);
    if (!fstatSync(fd).isFile()) return `CedarLoom config: could not write ${variable}: ${shown(file)} is not a regular file`;
    writeFileSync(fd, `export CEDARLOOM_ACTIVE=1\n${project === null ? '' : pushHookLines(project, env)}`, 'utf8');
    return undefined;
  } catch (error) {
    return `CedarLoom config: could not write ${variable}: ${(error as Error).message}`;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// The gates of each risk class by their names in flow.gates, as the workflow skill reads them: for a session and in a worker's brief.
export const gatesLine = ({ gates }: Flow) => `CedarLoom gates: ${RISKS.map((r) => {
  const { review, fixRounds, recheck, spec, securityReview } = gates[r];
  return `${r} review ${review}, fixRounds ${fixRounds}, recheck ${recheck}${spec ? ', spec' : ''}${securityReview ? ', securityReview' : ''}`;
}).join('; ')}.`;

// What a worker may decide in place of asking at each needsHuman level (docs/watcher/config.md#needs-human), the one place a brief takes it from.
const OWNER_STEPS = 'A critical-risk task, and a question on security, data, money, publishing, access or a gate, still goes in `question`.';
const ASK_RULES: Record<NeedsHuman, string> = {
  always: 'a question goes in `question`.',
  elevated: `a question about reading the issue's text (a done check's path or wording, the scope a done check settles) that has a reversible recommendation is not asked: build that reading and write it as \`default\` in the result file. ${OWNER_STEPS}`,
  critical: `as elevated, and a reversible product choice with a recommendation is taken the same way, as \`default\`. ${OWNER_STEPS}`,
  never: 'ask nothing: build your recommendation, else the safest reversible choice, and write it as `default` in the result file. Only work the owner alone can do (secrets, settings, removals while actions.removals asks, files the guard keeps from you) goes in `question`.',
};

// The config facts of a watcher's worker brief for a worker on agent (starts/brief.mts brief, ready.mts workerBrief): the model line, the gates line, each
// reviewer with its run line where it has one, trustedAuthors and the needsHuman level with what it lets the worker decide, so the
// worker reads no config for them. usage: the reading the watcher's poll took for the start; it reads none of its own, so a reviewer
// pick needing an agent the reading lacks is left open.
export function configFacts(result: Facts, agent: Agent, usage: Usage): string {
  const read = (agents: Agent[]) => {
    const got = agents.map((h) => (usage.state === 'on' ? usage.agents.find((u) => u.agent === h) : undefined));
    return got.every((u) => u !== undefined) ? got : null;
  };
  const reviewer = (r: Reviewer) => ('candidates' in r
    ? `${r.grade ? `${r.grade}: ` : ''}${r.candidates.map((c) => `${described(c)} ${c.run && c.agent !== agent ? `by run line \`${c.run.join(' ')}\`` : 'as review agent'}`).join(' or ')}`
    : `${commandLabel(r)} by run line \`${r.run}\``);
  return [
    'Config facts, from the user config and the default branch\'s `cedarloom.json`; `node <workflow skill folder>/../../hooks/config.mts . --get <key>` prints any other value:',
    `- ${modelLine(result, agent, read)}`,
    `- ${gatesLine(result.flow)}`,
    ...result.models.review.map((r) => `- Reviewer ${reviewer(r)}`),
    `- trustedAuthors: ${result.trustedAuthors.join(', ') || 'none'}`,
    `- reviewBots: ${result.reviewBots.logins.join(', ') || 'none'}; follow-ups fix their findings at ${RISKS.filter((r) => result.reviewBots.fix[r]).join(', ') || 'no risk class'}`,
    `- needsHuman: ${result.needsHuman ?? 'always'}: ${ASK_RULES[levelFor(result.answers, 'questions')]}`,
    `- actions.removals: ${result.passes.removals ? 'on: the guard lets you remove an issue or a Done when item without the consent label; first comment on the issue what you remove and why.' : 'off: a removal of an issue or a Done when item is the owner\'s.'}`,
  ].join('\n');
}
