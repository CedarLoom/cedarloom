// What config.mts --roles and --capabilities and a worker's brief say of a resolved config: the model roles, the gates, the capabilities.
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { githubHost } from '@cedarloom/contracts/origins';
import type { AgentUsage } from '@cedarloom/hosts/agent/contract';
import type { Agent } from '@cedarloom/hosts/registry';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { type Autonomy, type Risk, RISKS } from '@cedarloom/shared/ranks';
import type { Usage } from './account-usage.mts';
import type { Flow } from './flow.mts';
import { REVIEWS } from './model-override.mts';
import { openRoutes, readAccounts } from './provider-reads.mts';
import type { Resolved } from './resolve.mts';
import { commandLabel, pickReviewer, type Routes, rowsOn, SANDBOXED_REVIEW } from './role-picks.mts';
import { accountsMap } from './settings-accounts.mts';
import { levelOf } from './action-rows.mts';
import type { Features } from './settings-guard.mts';
import { defaultModel } from './settings-models.mts';
import { type Candidate, described, GRADES, type Reviewer, type Role, rowsOf, withEffort } from './settings-roles.mts';
import { codeOf, type Env, shown } from './values.mts';

const SKILLS_DIR = join(PLUGIN, 'skills');

const classes = (risks: Risk[]) => new Intl.ListFormat('en-GB').format(risks);
export const modelOf = (c: Candidate) => [c.model, c.effort].filter(Boolean).join(' ');

// What modelLine() and configFacts() read of a resolved config.
export type Facts = Pick<Resolved, 'grades' | 'models' | 'verifier' | 'features' | 'trustedAuthors' | 'reviewBots' | 'autonomy' | 'answers' | 'passes' | 'flow'> & { accounts?: Resolved['accounts'] };

// The model line for a session on agent: each role's model there, else the agent's default model, and each
// reviewer as pickReviewer() picks it there, each agent's usage read once by read for all reviewers. A read that gives null has no
// reading of those agents: a pick that needs one names the reviewer's candidates, picked by usage room at review time. risk: the class
// of a worker's task, whose reviewers alone the line names, with the class, as a worker may reclassify its work; a session, which has none yet, gets those of each class.
export function modelLine(result: Omit<Facts, 'trustedAuthors' | 'reviewBots' | 'flow'>, agent: Agent, read: (agents: Agent[]) => AgentUsage[] | null = (agents) => readAccounts(agents, accountsMap(result.accounts)), routes: Routes = openRoutes, risk?: Risk): string {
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
    if (unread) return `${r.grade ? `${r.grade}: ` : ''}${r.candidates.map(described).join(' or ')}, picked by usage room at review time`;
    return c ? described(c) : `review agent ${fallback}`;
  };
  const verifier = agent === result.verifier.agent ? onAgent(result.models.levels.verify.critical) : fallback;
  const byReviewers = Map.groupBy(risk ? [risk] : RISKS, (r) => result.models.levels.review[r].map(runs).join('; ') || 'none');
  const reviewers = [...byReviewers].map(([list, risks]) => (byReviewers.size === 1 && !risk ? list : `for ${classes(risks)} ${list}`)).join(', ');
  const byModel = Map.groupBy(RISKS, (r) => onAgent(result.models.levels.build[r]));
  const build = [...byModel].map(([model, risks]) => (byModel.size === 1 ? model : `${classes(risks)} ${model}`)).join(', ');
  return `CedarLoom model roles: build ${build} (a session CedarLoom starts; yours runs on your model), reviewers ${reviewers} (each reviews: one on a model of this agent or as review agent in a review subagent; the others by their run lines, all in one review.mts run), verifier ${verifier} (verify, and the recheck when critical), light ${onAgent(result.models.light)} (research). Critical work runs this agent's reviewers and the verifier at effort high, or their own when higher.`;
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
    // release.json, the same in every host's bundle. Read here, not at import: the packed CLI bundles this module and has no plugin folder.
    version: (JSON.parse(readFileSync(join(PLUGIN, 'release.json'), 'utf8')) as { version: string }).version,
    features: result.features,
    providers: result.providers,
    skills: activeSkills(result.features),
    githubHost: githubHost(),
  };
}

// What each shell command of a session starts with. zsh stops a command whose file pattern matches nothing; as in bash, the pattern goes
// to the program instead.
const SESSION_ENV = ['export CEDARLOOM_ACTIVE=1', 'if [ -n "${ZSH_VERSION:-}" ]; then setopt no_nomatch; fi'];
// The session's agent sources the file variable names (Claude Code's CLAUDE_ENV_FILE) before each shell command: adds the lines of
// SESSION_ENV the file lacks, since a session's hook runs again when it resumes or compacts. Returns a warning message on failure so the
// hook stays non-blocking.
export function writeSessionEnv(variable: string, env: Env): string | undefined {
  const file = env[variable];
  if (!file) return undefined;
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 0o600);
    if (!fstatSync(fd).isFile()) return `CedarLoom config: could not write ${variable}: ${shown(file)} is not a regular file`;
    const held = readFileSync(fd, 'utf8').split('\n');
    writeFileSync(fd, SESSION_ENV.filter((line) => !held.includes(line)).map((line) => `${line}\n`).join(''), 'utf8');
    return undefined;
  } catch (error) {
    return `CedarLoom config: could not write ${variable}: ${(error as Error).message}`;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// What flow.gates asks of each risk class, as the workflow skill reads them: for a session and in a worker's brief.
export const gatesLine = ({ gates, reviewCommand }: Flow) => `CedarLoom gates: ${RISKS.map((r) => {
  const { review, fixRounds, recheck, spec, securityReview } = gates[r];
  return `${r} review ${review}, fixRounds ${fixRounds}, recheck ${recheck}${spec ? ', spec' : ''}${securityReview ? ', securityReview' : ''}`;
}).join('; ')}${reviewCommand ? '; reviewCommand on' : ''}.`;

// What a worker may decide in place of asking at each level of autonomy (docs/watcher/config.md), the one place a brief takes it from.
const ownerSteps = (risks: string) => `A question of ${risks} task, and one on security, data, money, publishing, access or a gate, still goes in \`question\`.`;
const READING = 'a question on how to read the issue\'s text (such as a done check\'s path, wording or scope) with a reversible recommendation is not asked: build that reading and write it as `default`.';
const ASK_RULES: Record<Autonomy, string> = {
  none: 'a question goes in `question`.',
  low: `${READING} ${ownerSteps('a medium-, high- or critical-risk')}`,
  medium: `${READING} ${ownerSteps('a high- or critical-risk')}`,
  high: `${READING} So is a reversible product choice with a recommendation. ${ownerSteps('a critical-risk')}`,
  full: 'ask nothing: build your recommendation, else the safest reversible choice, and write it as `default`. Only work the owner alone can do (secrets, settings, removals that ask, files the guard keeps from you) goes in `question`.',
};

// The config facts of a watcher's worker brief for a worker on agent (starts/brief.mts brief, runs/briefs.mts briefOf): the level of autonomy
// with what it lets the worker decide, and what else it uses, so it reads no config for that. role: a flow step's; none for a follow-up,
// which gets all, 'follow-up' for one whose brief holds no workflow skill, which gets no reviewer lines, and 'repair' for one that reviews nothing, which gets no line on reviews: a review step gets the model line, the gates line, each reviewer with its run line where it has one, trustedAuthors and
// reviewBots; a build or fix step, which edits no issue, no line on removals. usage: the reading the watcher's poll took for the start; it reads none of its own, so a reviewer
// pick needing an agent the reading lacks is left open. risk: the task's class, whose reviewers the facts name.
export function configFacts(result: Facts, agent: Agent, usage: Usage, risk: Risk, role?: string): string {
  const reviews = role === undefined || role === 'follow-up' || REVIEWS.has(role);
  const read = (agents: Agent[]) => {
    const got = agents.map((h) => (usage.state === 'on' ? usage.agents.find((u) => u.agent === h) : undefined));
    return got.every((u) => u !== undefined) ? got : null;
  };
  const reviewer = (r: Reviewer) => ('candidates' in r
    ? `${r.grade ? `${r.grade}: ` : ''}${r.candidates.map((c) => `${described(c)} ${c.run && c.agent !== agent ? `by run line \`${c.run.join(' ')}\`` : 'as review agent'}`).join(' or ')}`
    : `${commandLabel(r)} by run line \`${r.run}\``);
  return [
    'Config facts; `node "' + join(PLUGIN, 'hooks', 'config.mts') + '" . --get <key>` prints any other value:',
    ...(reviews ? [
      `- ${modelLine(result, agent, read, openRoutes, risk)}`,
      `- ${gatesLine(result.flow)}`,
      ...(role === 'follow-up' ? [] : result.models.levels.review[risk].map((r) => `- Reviewer ${reviewer(r)}`)),
      `- trustedAuthors: ${result.trustedAuthors.join(', ') || 'none'}`,
      `- reviewBots: ${result.reviewBots.logins.join(', ') || 'none'}; follow-ups fix their findings`,
    ] : []),
    `- autonomy: ${result.autonomy.level}: ${ASK_RULES[levelOf(result.answers.questions)]}`,
    ...(role === 'build' || role === 'fix' ? [] : [`- autonomy.actions.removals: ${result.passes.removals ? 'on: the guard lets you remove an issue or a Done when item without the consent label; first comment on the issue what you remove and why.' : 'off: a removal of an issue or a Done when item is the owner\'s.'}`]),
  ].join('\n');
}
