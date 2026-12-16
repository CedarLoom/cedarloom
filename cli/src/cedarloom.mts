#!/usr/bin/env node
// The cedarloom command (cli/README.md): runs the watcher and the config loader of the installed CedarLoom plugin as child
// processes from its install folder, and edits the user config. It imports no plugin code and keeps no state of its own but
// doctor's cache of the CedarLoom Directory's data and of the day's usage scan, the status line's counts and the head repository of
// each run todo read.
import { spawn, type SpawnOptions, type SpawnSyncOptions } from 'node:child_process';
import { closeSync, constants, existsSync, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { call, calls, type Capability } from './host.mts';
import { gate, run, started } from './process.mts';

const VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
const MARKETPLACE = 'cedarloom';
const PLUGIN = 'cedarloom';
const REPO_SOURCE = 'CedarLoom/cedarloom';
const SKILLS_REPO = 'CedarLoom/skills';
const SKILLS_MARKETPLACE = 'cedarloom-skills';
const SKILLS_BUNDLE = 'cedarloom-skills';
const SKILLS_VERSION_DEFAULT = '0.1.0';
const SKILLS_NAMES = ['audit', 'backlog', 'kaizen', 'maintain', 'refine', 'research', 'scout', 'spec'] as const;
// The marketplace source the README installs from, as owner/repo#branch.
const SOURCE = `${REPO_SOURCE}#stable`;
// Antigravity installs the plugin folder of a git ref; the same command again replaces the installed copy.
const agyInstall = (ref: string) => `agy plugin install https://github.com/${REPO_SOURCE}/tree/${ref}/plugins/${PLUGIN}`;
const agySkillsInstall = (ref: string, repo = SKILLS_REPO) => `agy plugin install https://github.com/${repo}/tree/${ref}`;
const AGY_INSTALL = agyInstall('stable');
// The agents whose plugin install this command runs, by the user config's pluginAgent: each one's name, CLI program, install
// command and tag-pinned update commands, and whether an update replaces the installed folder in place. Antigravity has no update
// command: installing again replaces its copy.
type PluginAgent = 'claude' | 'codex' | 'antigravity';
const PLUGIN_AGENTS: Record<PluginAgent, { name: string; program: string; install: string; update: (tag: string) => { cmd: string[]; optional?: true }[]; inPlace?: true }> = {
  claude: {
    name: 'Claude Code', program: 'claude',
    install: `claude plugin marketplace add ${SKILLS_REPO}#stable && claude plugin marketplace add ${SOURCE} && claude plugin install ${PLUGIN}@${MARKETPLACE} --scope user`,
    update: (tag) => [
      { cmd: ['claude', 'plugin', 'marketplace', 'add', `${REPO_SOURCE}#${tag}`] },
      { cmd: ['claude', 'plugin', 'update', `${PLUGIN}@${MARKETPLACE}`, '--scope', 'user'] },
    ],
  },
  codex: {
    name: 'Codex', program: 'codex',
    install: `codex plugin marketplace add ${SOURCE.replace('#', '@')} && codex plugin add ${PLUGIN}@${MARKETPLACE} && codex plugin marketplace add ${SKILLS_REPO}@stable && codex plugin add ${SKILLS_BUNDLE}@${SKILLS_MARKETPLACE}`,
    update: (tag) => [
      { cmd: ['codex', 'plugin', 'marketplace', 'remove', MARKETPLACE], optional: true },
      { cmd: ['codex', 'plugin', 'marketplace', 'add', `${REPO_SOURCE}@${tag}`] },
      { cmd: ['codex', 'plugin', 'add', `${PLUGIN}@${MARKETPLACE}`] },
    ],
  },
  antigravity: {
    name: 'Antigravity', program: 'agy', install: `${AGY_INSTALL} && ${agySkillsInstall('stable')}`,
    update: (tag) => [{ cmd: agyInstall(tag).split(' ') }],
    inPlace: true,
  },
};
// As the loader checks them (the plugin's registry.mts REPO_NAME): owner/repo or org/project/repo (without .git), a GitHub login.
const REPO = /^(?!.*\.[Gg][Ii][Tt]$)[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:\/|$))[A-Za-z0-9._-]+){1,2}$/;
const GITHUB_REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._-]+$/;
// An issue as owner/repo#number or org/project/repo#number (ENTRY of the plugin's watcher/queue.mts).
const ISSUE = /^(?!.*\.[Gg][Ii][Tt]#)[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}#[1-9]\d{0,9}$/;
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const HOUR = 3_600_000;

const LOGS_USAGE = 'logs --json [--since <t>] [--level <level>] [-n <lines>]';
const MEASURES_USAGE = 'measures [--json] [--since <t>] [--by day|week | --rows] [--repo <owner/repo>]... [--owner <owner>]...';
const REPORT_USAGE = 'report [24h | 7d | 30d | all] [--since <period or date>] [--agent <agent>] [--project <name>] [--hash-projects] [--json]';
export const USAGE = `usage: cedarloom <command>

  start [--debug]                  start the watcher, with --debug at log level debug
  stop | status [--json]           stop or check the watcher (stop also stops its workers); status also counts running jobs and owner steps and names the next start;
                                   --json adds when the watcher and its supervisor started and its runs of the last 7 days
  statusline                       that count line for Claude Code's status line, from the counts status last wrote, refreshed in the background every 5 minutes
  logs [-f] [-n <lines>]           the last lines of the watcher's log (50), -f to follow it
  ${LOGS_USAGE}
                                   those lines as JSON, each with its time, level, task or repository and a held start's reason
                                   class (--since: m, h, d or a date); --level keeps that level and those above it
  list [--json]                    the watcher's workers and scheduled runs, with each running one's usage and cap per metric
  resources [--json [--since <t>]] what CedarLoom uses on this machine: its total, the machine's memory and load, then each component
                                   (workers with one row per job, watcher, app server, sandbox runtime, other CedarLoom processes);
                                   --since adds the watcher's readings since then as past (m, h, d or a date; 24 hours kept)
  cap <owner/repo#n> <tokens|x2|unlimited>
                                   set the usage caps of a task's running job and its next jobs until it merges or closes:
                                   tokens replace each job's tokens cap, x2 doubles each cap (active minutes too),
                                   unlimited removes them
  take <owner/repo#n>              take a task's running job from the watcher: from its next poll until release it holds the job's
                                   slot and does not stop, follow up, continue or merge it
  release <owner/repo#n>           hand a task you took back to the watcher, which goes on from the job's status
  poll                             wake the watcher for a poll now
  clean [--dry-run] [--json]       ask the running watcher for its daily cleanup now; --dry-run lists each job folder it covers
                                   with its age, size, verdict and reason, and changes nothing
  ready <owner/repo#n>             add the ready label to an open issue without cl:session or needs-owner, in a watched repository with
                                   readyIssues on that you can push to, and wake the watcher; else print why and add none
  answer <owner/repo#n> <letter> [<text>] [--question <id>]
                                   post your option letter (and text) on an open pull request or issue after reading its newest
                                   CedarLoom question again; refuses when the letter is not an option, a newer question or answer
                                   exists, or needs-owner is no longer on
  ready-check <file> [--red-first] check an issue body against the ready spec rules (text.mts ready); --red-first also verifies
                                   at least one Check: command fails on origin/HEAD
  issue new <owner/repo> <file>    file an issue: the file's first line the title, the rest the body, which must pass the ready
                                   check of a spec; prints the issue's link, else the failures, and files nothing
  issue view <ref> [--json]        read an issue, its comments and blockers through the configured IssueProvider
  issue edit <ref> [options]       edit an issue's title, body, labels or milestone through the configured IssueProvider
  issue split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json]
                                   create split issues from draft files and optionally add blocked-by edges through the configured IssueProvider
  issue block <ref> <blocker> [--remove] [--json]
                                   add or remove a blocked-by dependency on an issue through the configured IssueProvider
  watch add <owner>                watch every repository of a user or organization on the host
  watch add <owner/repo> [<path>]  watch a repository: its clone's path, or none when its owner is watched
  watch remove <owner | owner/repo>
  watch list [--json]              the repositories the watcher polls, with whether each is paused and whether it merges there
  pause | resume <owner/repo>      start and merge nothing in a watched repository, or again
  merge on | off <owner/repo>      let the watcher merge there, or not
  merge                            in a terminal: merge the pull requests of todo's merge steps you confirm, those without
                                   needs-owner, the watcher's own code last; each read again first, the first failure stops it
  update                           update the plugin in the plugin agent (pluginAgent) and this command, and restart a running watcher; its workers keep running
  config show [--json]             the config here, with the layer that set each model role, feature and setting and the instruction layers the rules hook adds
  config compare                   each agent's config against CedarLoom's suggestions, as JSON
  config schema --json             the JSON Schema of every config key, with the scopes config set writes it in and its security or merging effect
  config set [--scope user|project|local] <key> <value>
                                   set a config key: a dotted path, a JSON value or text; null removes it. user (the default): the
                                   user config; project: the cedarloom.json of the repository whose top folder is here; local: the
                                   user config's repos entry of the repository whose origin is here
  capabilities --json              verify an installed CedarLoom plugin and print its version, active features, providers and active skills as JSON, with zero network or model calls
  setup [<path>] [--yes] [--agents <list>] [--plan <file>]
                                   set up CedarLoom for a repository (the current folder) and this machine: the user config keys it
                                   lacks (agents and model roles of the agents found, or of those --agents names of claude, codex,
                                   agy and opencode, the watch entry) and the labels the repository lacks; prints the plan, applies it
                                   after one yes (--yes: without asking), then the warnings; --plan also saves the plan in a file
  setup --apply <file>             apply the plan setup --plan saved, without asking, only while a plan made now is the same
  lint [<path>] [--json]           check the agent instruction files of a repository (the current folder): skill, agent and command
                                   front matter, dead links, imports and paths, CLAUDE.md beside AGENTS.md, long files; exit 1 on an error
  doctor [--json]                  check the plugin in the plugin agent (pluginAgent), the repository host login, Claude Code, cswap, free disk, the user config, the heartbeat, usage lines, rulesets, the watcher and each agent's hooks; advise on installed skills
  usage [--json]                   each agent's accounts by number: 5-hour and 7-day use, their resets and the usage lines in
                                   force, from the watcher's last kept reading; reads local files only
  mishaps [--json]                 the mishap log by cause: Seen count, slug and status; --json adds kind, status date, Seen dates with their repositories, and rates
  todo [--json | --script <file>] [--refresh]
                                   the open steps only the owner can take, from the watcher's pulls.json while fresh (--refresh reads the host),
                                   or one bash script that runs them, each after a y/N
  ${REPORT_USAGE}
                                   the most used tools, skills and subagents of your sessions; --json the usage scan, mishaps, tasks and held starts
  tasks [--json] [--since <t>]     the watcher's task records, from queue or claim to merge: each phase's time, rounds and tokens, score and phase shares (--since: m, h, d or a date)
  choices [--since <t>] [--json]   the defaults the watcher took in place of asking you, newest first: when, the task, why, the level that
                                   took it and the loosest that still asks, the choice, its comment and risk class (--since: m, h, d or a date)
  ${MEASURES_USAGE}
                                   the kaizen skill's measures of the watcher's tasks (--since: 7d), per day or week, or one row per job
  scores [--json] [--since <t>] [--repo <owner/repo>]... [--owner <owner>]...
                                   each rubric scorer's graded and passed runs per UTC day (--since: 7d), and the failed runs with the judge's reason
  score <owner/repo#n> [--dry-run] [--json]
                                   grade one task's jobs with the rubric scorers; --dry-run: its jobs, scorers and estimated tokens, no judge call
  improvements [--json] [--since <t>]
                                   the kaizen skill's ranked causes (--since: 7d), each with its issue and state, and their counts
  kaizen improve <read|group|rank|file|report> [args...]
                                   run the kaizen improvement backend (improve.mts) and forward its arguments and exit code
  overview [--json] [--since <t>]  the watcher's health, its limits' use, work in progress, open pull requests, merges within --since (24h; m, h or d), ready issues with their blockers, held and next starts
  queue [--json]                   what starts next, in the watcher's order, then the queued issues its last poll did not reach
  queue add <owner/repo#n> [<pos>] add an issue to the queue, at position pos (1 is the top) or last
  queue move <owner/repo#n> <pos>  move a queued issue to position pos
  queue remove <owner/repo#n>      take an issue out of the queue
  bench init                       write your default suite of this clone's repository: 12 tasks bench suggest --pick 12 picks, with
                                   the build role's first candidate of each agent that runs a worker in workerPermissionMode; prints
                                   the planned runs; refuses to replace one
  bench run [<suite>] [--k <n>] [--split dev|heldout|all] [--compare <version>]
                                   run each task of a suite (a suite name, as bench list names it, or a suite file; the first of
                                   bench.suites without one) in the split (dev) in each of its configurations k times (bench.k),
                                   graded by its checks, and print a matrix of tasks by configurations; --compare adds each
                                   Claude Code configuration pinned to a CedarLoom tag, branch, commit or pull/<n>; needs
                                   features.bench
  bench add <owner/repo#n> [--suite <name>] [--scope user|project] [--dry-run] [--json]
                                   add a merged issue to a suite (default) as a task: its body, its Check: commands, its pull
                                   request's base and merge commits and test files, its kind and size; user (the default): your suite folder, project: .cedarloom/bench;
                                   --dry-run writes nothing; --json prints the suite file, the task and the reason bench suggest gives it
  bench remove <owner/repo#n> [--suite <name>] [--scope user|project]
                                   take a task out of a suite
  bench list [--json]              the suites of your and this repository's suite folders, with their tasks; --json: each with its scope
                                   and file
  bench suggest [--repo <owner/repo>] [--pick <n>]
                                   merged tasks of this clone's repository (or --repo) in the watcher's task log that bench add takes
                                   and no suite holds, several tries and low task scores first, each with why; --pick n picks a set
                                   of n, kinds and sizes in proportion; adds none
  bench report [<suite>] [--since <t>]
                                   each configuration's solve rate in bench.jsonl with its 95% interval clustered by task, and the
                                   paired difference of two configurations on the same tasks (--since: m, h, d or a date)
  ext add <git url | catalog id> [--commit <sha>]
                                   fetch one commit of an extension into the user-scope store, check its cedarloom-extension.json
                                   and record it as not approved; nothing from the extension runs
  ext list [--json] [--catalog]    each installed extension's id, version, commit, approval, catalog status, source and contributions,
                                   or the approved catalog with --catalog
  ext approve <id> [--yes | --confirm <id>]
                                   show an installed extension's source, commit, catalog status and contributions, then approve it
                                   (--yes only for an exact catalog match; unlisted or different commits require typing the id or --confirm <id>)
  ext update <id> [--commit <sha>] fetch a new commit for an installed extension, check its manifest and reset approval when changed
  ext run <id> <command> [--json]  run a declared command of an approved extension from its approved commit, with a scrubbed environment, timeout, output cap and JSON Schema check (not a sandbox)
  ext remove <id>                  delete an extension's folder and record from the user-scope store
  backlog fetch <owner/repo> [--state open|closed|all] [--trusted-only]
                                   fetch every issue of the repository through its configured issue provider into .cedarloom/backlog/
  backlog apply --plan <file> [--apply]
                                   preview the approved actions of a backlog plan, or apply them with --apply when the ledger sets plan-and-apply
  backlog propose <file> [--dry-run]
                                   record backlog proposals locally in proposals.jsonl, skipping suppressed fingerprints and creating zero tracker issues
  proposals list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin <origin>] [--json]
                                   list local proposals in the watcher's state folder (open by default)
  proposals file <id> [--json]     file an open local proposal as an issue through its repository's configured issue provider
  proposals dismiss <id> [--reason <text>] [--json]
                                   dismiss a local proposal so its fingerprint stays suppressed across future runs
  --help | --version`;

export type Command =
  | { name: 'stop' | 'statusline' | 'poll' | 'update' | 'config compare' | 'help' | 'version' }
  | { name: 'status'; json: boolean }
  | { name: 'start'; debug: boolean }
  | { name: 'list'; json: boolean }
  | { name: 'resources'; json: boolean; since?: string }
  | { name: 'cap'; task: string; value: string }
  | { name: 'take' | 'release'; task: string }
  | { name: 'ready'; issue: string }
  | { name: 'answer'; target: string; letter: string; text?: string; question?: string }
  | { name: 'ready-check'; file: string; redFirst: boolean }
  | { name: 'issue new'; repo: string; file: string }
  | { name: 'issue'; args: string[] }
  | { name: 'kaizen improve'; args: string[] }
  | { name: 'config show'; json: boolean }
  | { name: 'config schema' }
  | { name: 'capabilities' }
  | { name: 'doctor'; json: boolean }
  | { name: 'usage'; json: boolean }
  | { name: 'mishaps'; json: boolean }
  | { name: 'clean'; dryRun: boolean; json: boolean }
  | { name: 'todo'; json: boolean; refresh: boolean; script?: string; check?: { kind: string; target: string } }
  | { name: 'overview'; json: boolean; since: number }
  | { name: 'tasks' | 'choices'; args: string[] }
  | { name: 'scores' | 'improvements'; json: boolean; args: string[] }
  | { name: 'score'; target: string; dryRun: boolean; json: boolean }
  | { name: 'measures'; json: boolean; args: string[] }
  | { name: 'watch add' | 'watch remove'; target: string; path?: string }
  | { name: 'watch list'; json: boolean }
  | { name: 'logs'; follow: boolean; lines: number }
  | { name: 'logs json'; args: string[] }
  | { name: 'pause' | 'resume'; repo: string }
  | { name: 'merge'; on: boolean; repo: string }
  | { name: 'merge steps' }
  | { name: 'config set'; scope: ConfigScope; key: string[]; value: unknown }
  | { name: 'report'; since: string; agent?: string; project?: string; hashProjects: boolean; json: boolean }
  | { name: 'lint'; path: string; json: boolean }
  | { name: 'bench run'; suite?: string; k?: number; split?: string; compare?: string }
  | { name: 'setup'; path: string; yes: boolean; agents?: string[]; plan?: string; apply?: string }
  | { name: 'bench'; args: string[] }
  | { name: 'ext'; args: string[] }
  | { name: 'backlog'; args: string[] }
  | { name: 'proposals'; args: string[] }
  | { name: 'queue'; json: boolean } | { name: 'queue add' | 'queue move'; issue: string; position?: number } | { name: 'queue remove'; issue: string };

class Usage extends Error {}

// The config files config set writes, named as the loader names its layers.
const SCOPES = ['user', 'project', 'local'] as const;
type ConfigScope = (typeof SCOPES)[number];

const repoArg = (value: string | undefined) => {
  if (!value || !REPO.test(value) || /\.git$/i.test(value)) throw new Usage(`not a repository as owner/repo: ${value ?? '(none)'}`);
  return value;
};

// scores and improvements: --json, --since, and for scores --repo and --owner, any number of each.
function scoresArgs(first: 'scores' | 'improvements', argv: string[]): Command {
  // The plugin's score.mts and improve.mts check the --since, --repo and --owner values.
  const c: Command = { name: first, json: false, args: [] };
  const scoped = first === 'scores' ? ['--since', '--repo', '--owner'] : ['--since'];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '', value = argv[i + 1];
    if (arg === '--json' && !c.json) c.json = true;
    else if (scoped.includes(arg) && value) { c.args.push(arg, value); i += 1; }
    else throw new Usage(`${first} [--json] [--since <number>m|h|d or a date]${first === 'scores' ? ' [--repo <owner/repo>]... [--owner <owner>]...' : ''}`);
  }
  return c;
}

// The command line, checked; throws Usage.
export function parse(argv: string[]): Command {
  const [first = '', second, third, fourth, ...extra] = argv;
  if (first === 'report') return report(argv.slice(1));
  if (first === 'measures') return measures(argv.slice(1));
  if (first === 'config' && second === 'set') return configSet(argv.slice(2));
  if (first === 'bench') return bench(argv.slice(1));
  if (first === 'ext') return ext(argv.slice(1));
  if (first === 'backlog') return backlogArgs(argv.slice(1));
  if (first === 'proposals') return proposalsArgs(argv.slice(1));
  if (first === 'issue') return issueArgs(argv.slice(1));
  if (first === 'kaizen') return kaizenArgs(argv.slice(1));
  if (first === 'ready-check') return readyCheckArgs(argv.slice(1));
  if (first === 'logs') return logsArgs(argv.slice(1));
  if (first === 'setup') return setupArgs(argv.slice(1));
  if (first === 'todo') return todoArgs(argv.slice(1));
  if (first === 'answer') return answerArgs(argv.slice(1));
  if (first === 'scores' || first === 'improvements') return scoresArgs(first, argv.slice(1));
  if (first === 'score') {
    const flags = argv.slice(2);
    if (!second || !ISSUE.test(second) || flags.some((f, i) => !['--dry-run', '--json'].includes(f) || flags.indexOf(f) !== i)) throw new Usage('score <owner/repo#n> [--dry-run] [--json]');
    return { name: 'score', target: second, dryRun: flags.includes('--dry-run'), json: flags.includes('--json') };
  }
  const count = (n: number) => { if (argv.length !== n) throw new Usage(`${first}: wrong number of arguments`); };
  if (extra.length) throw new Usage('too many arguments');
  switch (first) {
    case 'start':
      if (argv.length > 2 || (second !== undefined && second !== '--debug')) throw new Usage('start [--debug]');
      return { name: 'start', debug: second === '--debug' };
    case 'stop': case 'statusline': case 'poll': case 'update':
      count(1);
      return { name: first };
    case 'status':
      if (argv.length > 2 || (second !== undefined && second !== '--json')) throw new Usage('status [--json]');
      return { name: 'status', json: second === '--json' };
    case 'list':
      if (argv.length > 2 || (second !== undefined && second !== '--json')) throw new Usage('list [--json]');
      return { name: 'list', json: second === '--json' };
    case 'resources': return resourcesArgs(argv.slice(1));
    case 'cap':
      count(3);
      if (!second || !ISSUE.test(second)) throw new Usage(`not a task as owner/repo#number: ${second ?? '(none)'}`);
      if (!/^([1-9]\d{0,11}|x2|unlimited)$/.test(third ?? '')) throw new Usage(`not tokens, x2 or unlimited: ${third ?? '(none)'}`);
      return { name: 'cap', task: second, value: third ?? '' };
    case 'take': case 'release':
      count(2);
      if (!second || !ISSUE.test(second)) throw new Usage(`not a task as owner/repo#number: ${second ?? '(none)'}`);
      return { name: first, task: second };
    case 'ready':
      count(2);
      if (!second || !ISSUE.test(second)) throw new Usage(`not an issue as owner/repo#number: ${second}`);
      return { name: 'ready', issue: second };
    case 'doctor':
      if (argv.length > 2 || (second !== undefined && second !== '--json')) throw new Usage('doctor [--json]');
      return { name: 'doctor', json: second === '--json' };
    case 'usage':
      if (argv.length > 2 || (second !== undefined && second !== '--json')) throw new Usage('usage [--json]');
      return { name: 'usage', json: second === '--json' };
    case 'clean': {
      const flags = argv.slice(1);
      if (flags.some((f) => f !== '--dry-run' && f !== '--json') || new Set(flags).size !== flags.length) throw new Usage('clean [--dry-run] [--json]');
      return { name: 'clean', dryRun: flags.includes('--dry-run'), json: flags.includes('--json') };
    }
    case 'mishaps':
      if (argv.length > 2 || (second !== undefined && second !== '--json')) throw new Usage('mishaps [--json]');
      return { name: 'mishaps', json: second === '--json' };
    case 'overview': {
      const c: Command = { name: 'overview', json: false, since: 24 * HOUR };
      for (let i = 1; i < argv.length; i++) {
        const since = argv[i] === '--since' ? /^([1-9]\d{0,5})([mhd])$/.exec(argv[i + 1] ?? '') : null;
        if (argv[i] === '--json') c.json = true;
        else if (since) { c.since = Number(since[1]) * { m: HOUR / 60, h: HOUR, d: 24 * HOUR }[since[2] as 'm' | 'h' | 'd']; i++; }
        else throw new Usage('overview [--json] [--since <number>m|h|d]');
      }
      return c;
    }
    case 'tasks': case 'choices': {
      // The plugin's watcher/tasks.mts and watcher/choices.mts check the --since value.
      const args: string[] = [];
      for (let i = 1; i < argv.length; i++) {
        if (argv[i] === '--json') args.push('--json');
        else if (argv[i] === '--since' && argv[i + 1]) args.push('--since', argv[++i] ?? '');
        else throw new Usage(`${first} [--json] [--since <number>m|h|d or a date]`);
      }
      return { name: first, args };
    }
    case 'lint': {
      const c: Command = { name: 'lint', path: process.cwd(), json: false };
      let path = false;
      for (const arg of argv.slice(1)) {
        if (arg === '--json' && !c.json) c.json = true;
        else if (!path && arg && !arg.startsWith('-')) { c.path = resolve(arg); path = true; }
        else throw new Usage('lint [<path>] [--json]');
      }
      return c;
    }
    case '--help': case '-h': case 'help': return { name: 'help' };
    case '--version': case '-v': return { name: 'version' };
    case 'pause': case 'resume':
      count(2);
      return { name: first, repo: repoArg(second) };
    case 'merge':
      if (second === undefined) return { name: 'merge steps' };
      if (second !== 'on' && second !== 'off') throw new Usage('merge | merge on | off <owner/repo>');
      count(3);
      return { name: 'merge', on: second === 'on', repo: repoArg(third) };
    case 'queue': {
      if (second === undefined || (second === '--json' && argv.length === 2)) return { name: 'queue', json: second === '--json' };
      if (second !== 'add' && second !== 'move' && second !== 'remove') throw new Usage('queue [--json] | queue add | move | remove <owner/repo#n> [<position>]');
      if (!third || !ISSUE.test(third)) throw new Usage(`not an issue as owner/repo#number: ${third ?? '(none)'}`);
      if (second === 'remove') { count(3); return { name: 'queue remove', issue: third }; }
      if (second === 'move') count(4);
      if (fourth === undefined) return { name: `queue ${second}`, issue: third };
      if (!/^[1-9]\d{0,5}$/.test(fourth)) throw new Usage(`not a position from 1: ${fourth}`);
      return { name: `queue ${second}`, issue: third, position: Number(fourth) };
    }
    case 'watch': {
      if (second === 'list' && (argv.length === 2 || (argv.length === 3 && third === '--json'))) return { name: 'watch list', json: third === '--json' };
      if (second !== 'add' && second !== 'remove') throw new Usage('watch add | remove <owner or owner/repo> | watch list [--json]');
      const name = `watch ${second}` as const;
      if (third !== undefined && LOGIN.test(third)) {
        count(3);
        return { name, target: third };
      }
      const target = repoArg(third);
      if (name === 'watch remove' || fourth === undefined) {
        count(3);
        return { name, target };
      }
      if (!fourth) throw new Usage('watch add: the clone path is empty');
      return { name, target, path: resolve(fourth) };
    }
    case 'config':
      if (second === 'show') {
        if (argv.length > 3 || (third !== undefined && third !== '--json')) throw new Usage('config show [--json]');
        return { name: 'config show', json: third === '--json' };
      }
      if (second === 'compare') {
        count(2);
        return { name: 'config compare' };
      }
      if (second === 'schema') {
        if (argv.length !== 3 || third !== '--json') throw new Usage('config schema --json');
        return { name: 'config schema' };
      }
      throw new Usage('config show | compare | schema --json | set [--scope user|project|local] <key> <value>');
    case 'capabilities':
      if (argv.length === 2 && (second === '--help' || second === '-h')) return { name: 'help' };
      if (argv.length !== 2 || second !== '--json') throw new Usage('capabilities --json');
      return { name: 'capabilities' };
    default:
      throw new Usage(first ? `unknown command: ${first}` : 'no command');
  }
}

// answer <owner/repo#n> <letter> [<text>] [--question <id>]; unknown flags fail Usage so a typo is never posted as text.
const ANSWER_USAGE = 'answer <owner/repo#n> <letter> [<text>] [--question <id>]';
function answerArgs(argv: string[]): Extract<Command, { name: 'answer' }> {
  const positional: string[] = [];
  let question: string | undefined;
  let options = true;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (options && arg === '--') { options = false; continue; }
    if (options && arg === '--question') {
      const value = argv[i + 1];
      if (question !== undefined || !value || value.startsWith('-')) throw new Usage(ANSWER_USAGE);
      question = value;
      i += 1;
      continue;
    }
    if (options && arg.startsWith('-')) throw new Usage(ANSWER_USAGE);
    positional.push(arg);
  }
  const [target, rawLetter, rawText, ...rest] = positional;
  if (!target || !rawLetter || rest.length > 0) throw new Usage(ANSWER_USAGE);
  if (!ISSUE.test(target)) throw new Usage(`not a pull request or issue as owner/repo#number: ${target}`);
  if (!/^[A-Da-d]$/.test(rawLetter)) throw new Usage(`not an option letter (A to D): ${rawLetter}`);
  const text = rawText?.trim();
  return { name: 'answer', target, letter: rawLetter.toUpperCase(), ...(text ? { text } : {}), ...(question === undefined ? {} : { question }) };
}

// The logs arguments; the plugin's watcher script checks the --since and --level values.
// setup's options, each at most once, in any order; --apply alone, since the plan file names the path and the agents.
function setupArgs(argv: string[]): Command {
  const c: Extract<Command, { name: 'setup' }> = { name: 'setup', path: process.cwd(), yes: false };
  const usage = new Usage('setup [<path>] [--yes] [--agents <claude,codex,agy,opencode>] [--plan <file>] | setup --apply <file>');
  let path = false;
  const rest = [...argv];
  while (rest.length) {
    const arg = rest.shift() ?? '';
    const value = ['--agents', '--plan', '--apply'].includes(arg) ? rest.shift() : undefined;
    const agents = arg === '--agents' ? value?.split(',') : undefined;
    if (arg === '--yes' && !c.yes) c.yes = true;
    else if (agents && !c.agents && agents.every((a) => (Object.values(AGENTS) as string[]).includes(a))) c.agents = agents;
    else if ((arg === '--plan' || arg === '--apply') && value && c[arg.slice(2) as 'plan' | 'apply'] === undefined) c[arg.slice(2) as 'plan' | 'apply'] = resolve(value);
    else if (!path && arg && !arg.startsWith('-')) { c.path = resolve(arg); path = true; }
    else throw usage;
  }
  if (c.apply !== undefined && (path || c.yes || c.agents || c.plan !== undefined)) throw usage;
  return c;
}

// resources [--json [--since <t>]]: --since adds the watcher's readings since then to the JSON.
function resourcesArgs(argv: string[]): Command {
  let json = false, since: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i + 1] ?? '';
    if (argv[i] === '--json' && !json) json = true;
    else if (argv[i] === '--since' && since === undefined && value && !value.startsWith('-')) { since = value; i++; }
    else throw new Usage('resources [--json [--since <t>]]');
  }
  if (since !== undefined && !json) throw new Usage('resources [--json [--since <t>]]');
  return { name: 'resources', json, ...(since === undefined ? {} : { since }) };
}

function logsArgs(argv: string[]): Command {
  let follow = false, json = false, lines = '50';
  const args: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i + 1] ?? '';
    if (argv[i] === '-f') follow = true;
    else if (argv[i] === '--json' && !json) json = true;
    else if (argv[i] === '-n' && /^\d+$/.test(value)) { lines = value; i++; }
    else if ((argv[i] === '--since' || argv[i] === '--level') && value && !value.startsWith('-')) { args.push(argv[i] ?? '', value); i++; }
    else throw new Usage(`logs [-f] [-n <lines>] | ${LOGS_USAGE}`);
  }
  if (json && !follow) return { name: 'logs json', args: [...args, '-n', lines] };
  if (json || args.length) throw new Usage(`logs [-f] [-n <lines>] | ${LOGS_USAGE}`);
  return { name: 'logs', follow, lines: Number(lines) };
}

// The measures' arguments for the plugin's kaizen.mts, which checks their values.
function measures(args: string[]): Command {
  const c: Command = { name: 'measures', json: false, args: [] };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--json' && !c.json) c.json = true;
    else if (arg === '--rows') c.args.push(arg);
    else if (['--since', '--by', '--repo', '--owner'].includes(arg) && args[i + 1]) c.args.push(arg, args[++i]!);
    else throw new Usage(MEASURES_USAGE);
  }
  return c;
}

// The report's arguments; scan.mts checks the values.
function report(args: string[]): Command {
  const c: Command = { name: 'report', since: '7d', hashProjects: false, json: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '', value = args[i + 1];
    if (i === 0 && ['24h', '7d', '30d', 'all'].includes(arg)) c.since = arg;
    else if (arg === '--hash-projects') c.hashProjects = true;
    else if (arg === '--json' && !c.json) c.json = true;
    else if (value && !value.startsWith('--') && (arg === '--since' || arg === '--agent' || arg === '--project')) {
      if (arg === '--since') c.since = value;
      else c[arg === '--agent' ? 'agent' : 'project'] = value;
      i++;
    } else throw new Usage(`report: not an argument here: ${arg}`);
  }
  return c;
}

// bench's arguments: init; run [<suite>] [--k <n>] [--split <split>] [--compare <version>]; add or remove <owner/repo#n> [--suite <name>]
// [--scope <scope>], add also [--dry-run] [--json]; list [--json]; suggest [--repo <owner/repo>] [--pick <n>]; report [<suite>]
// [--since <t>]. bench.mts checks the suite, the split, the version and the option values.
function bench(args: string[]): Command {
  const [sub, issue, ...options] = args;
  // Each option of rest once: one of valued with a value, one of flags alone.
  const only = (rest: string[], valued: string[], flags: string[] = []) => {
    const seen = new Set<string>();
    for (let i = 0; i < rest.length; i++) {
      const option = rest[i]!, value = rest[i + 1];
      if (seen.has(option)) throw new Usage(`bench ${sub}: not an argument here: ${option}`);
      if (valued.includes(option) && value && !value.startsWith('-')) i++;
      else if (!flags.includes(option)) throw new Usage(`bench ${sub}: not an argument here: ${option}`);
      seen.add(option);
    }
    return { name: 'bench', args } as const;
  };
  if (sub === 'add' || sub === 'remove') {
    if (!issue || !ISSUE.test(issue)) throw new Usage(`not an issue as owner/repo#number: ${issue ?? '(none)'}`);
    return only(options, ['--suite', '--scope'], sub === 'add' ? ['--dry-run', '--json'] : []);
  }
  if (sub === 'init' && args.length === 1) return { name: 'bench', args };
  if (sub === 'list') return only(args.slice(1), [], ['--json']);
  if (sub === 'suggest') return only(args.slice(1), ['--repo', '--pick']);
  if (sub === 'report') {
    let suite = false, since = false;
    for (let i = 1; i < args.length; i++) {
      const arg = args[i] ?? '', value = args[i + 1] ?? '';
      if (arg === '--since' && !since && value && !value.startsWith('-')) { since = true; i++; }
      else if (!suite && arg && !arg.startsWith('-')) suite = true;
      else throw new Usage(`bench report: not an argument here: ${arg}; bench report [<suite>] [--since <number>m|h|d or a date]`);
    }
    return { name: 'bench', args };
  }
  const c: Command = { name: 'bench run' };
  if (sub !== 'run') throw new Usage('bench init, bench run [<suite>] [--k <n>] [--split dev|heldout|all] [--compare <version>], bench add <owner/repo#n> [--suite <name>] [--scope user|project] [--dry-run] [--json], bench remove <owner/repo#n> [--suite <name>] [--scope user|project], bench list [--json], bench suggest [--repo <owner/repo>] [--pick <n>] or bench report [<suite>] [--since <t>]');
  for (let i = 1; i < args.length; i++) {
    const arg = args[i] ?? '', value = args[i + 1] ?? '';
    if (arg === '--k' && c.k === undefined && /^[1-9]\d?$/.test(value)) c.k = Number(args[++i]);
    else if (arg === '--split' && c.split === undefined && /^[^-]/.test(value)) { c.split = value; i++; }
    else if (arg === '--compare' && c.compare === undefined && /^[^-]/.test(value)) { c.compare = value; i++; }
    else if (c.suite === undefined && arg && !arg.startsWith('-')) c.suite = arg;
    else throw new Usage(`bench run: not an argument here: ${arg}; --k takes 1 to 99, --split dev, heldout or all, --compare one version`);
  }
  return c;
}

// ext's arguments: add <git url | catalog id> [--commit <sha>], list [--json] [--catalog], approve <id> [--yes | --confirm <id>],
// update <id> [--commit <sha>], run <id> <command> [--json], remove <id>. ext.mts checks the URL, commit, catalog, command and id values.
function ext(args: string[]): Command {
  const [sub, ...rest] = args;
  if (sub === 'add') {
    let target = false, commit = false;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] ?? '', value = rest[i + 1] ?? '';
      if (arg === '--commit' && !commit && value && !value.startsWith('-')) { commit = true; i++; }
      else if (!target && arg && !arg.startsWith('-')) target = true;
      else throw new Usage('ext add <git url | catalog id> [--commit <sha>]');
    }
    if (!target) throw new Usage('ext add <git url | catalog id> [--commit <sha>]');
    return { name: 'ext', args };
  }
  if (sub === 'list') {
    let json = false, catalog = false;
    for (const arg of rest) {
      if (arg === '--json' && !json) json = true;
      else if (arg === '--catalog' && !catalog) catalog = true;
      else throw new Usage('ext list [--json] [--catalog]');
    }
    return { name: 'ext', args };
  }
  if (sub === 'approve') {
    let id = false, yes = false, confirm = false;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] ?? '', value = rest[i + 1] ?? '';
      if (arg === '--yes' && !yes && !confirm) yes = true;
      else if (arg === '--confirm' && !yes && !confirm && value && !value.startsWith('-')) { confirm = true; i++; }
      else if (!id && arg && !arg.startsWith('-')) id = true;
      else throw new Usage('ext approve <id> [--yes | --confirm <id>]');
    }
    if (!id) throw new Usage('ext approve <id> [--yes | --confirm <id>]');
    return { name: 'ext', args };
  }
  if (sub === 'update') {
    let id = false, commit = false;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] ?? '', value = rest[i + 1] ?? '';
      if (arg === '--commit' && !commit && value && !value.startsWith('-')) { commit = true; i++; }
      else if (!id && arg && !arg.startsWith('-')) id = true;
      else throw new Usage('ext update <id> [--commit <sha>]');
    }
    if (!id) throw new Usage('ext update <id> [--commit <sha>]');
    return { name: 'ext', args };
  }
  if (sub === 'run') {
    let id = false, command = false, json = false;
    for (const arg of rest) {
      if (arg === '--json' && !json) json = true;
      else if (!id && arg && !arg.startsWith('-')) id = true;
      else if (!command && arg && !arg.startsWith('-')) command = true;
      else throw new Usage('ext run <id> <command> [--json]');
    }
    if (!id || !command) throw new Usage('ext run <id> <command> [--json]');
    return { name: 'ext', args };
  }
  if (sub === 'remove') {
    if (rest.length !== 1 || !rest[0] || rest[0].startsWith('-')) throw new Usage('ext remove <id>');
    return { name: 'ext', args };
  }
  throw new Usage('ext add <git url | catalog id> [--commit <sha>], ext list [--json] [--catalog], ext approve <id> [--yes | --confirm <id>], ext update <id> [--commit <sha>], ext run <id> <command> [--json] or ext remove <id>');
}

// backlog's arguments: fetch <owner/repo> [--state open|closed|all] [--trusted-only], apply --plan <file> [--apply], propose <file> [--dry-run].
function backlogArgs(args: string[]): Command {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return { name: 'help' };
  const [sub, ...rest] = args;
  if (sub === 'fetch') {
    let repo: string | undefined, state: string | undefined, trustedOnly = false;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] ?? '', value = rest[i + 1] ?? '';
      if (arg === '--trusted-only' && !trustedOnly) trustedOnly = true;
      else if (arg === '--state' && state === undefined && ['open', 'closed', 'all'].includes(value)) { state = value; i++; }
      else if (repo === undefined && arg && !arg.startsWith('-')) repo = repoArg(arg);
      else throw new Usage('backlog fetch <owner/repo> [--state open|closed|all] [--trusted-only]');
    }
    if (repo === undefined) throw new Usage('backlog fetch <owner/repo> [--state open|closed|all] [--trusted-only]');
    return { name: 'backlog', args: ['fetch', repo, ...(state === undefined ? [] : ['--state', state]), ...(trustedOnly ? ['--trusted-only'] : [])] };
  }
  if (sub === 'apply') {
    let plan: string | undefined, apply = false;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] ?? '', value = rest[i + 1] ?? '';
      if (arg === '--apply' && !apply) apply = true;
      else if (arg === '--plan' && plan === undefined && value && !value.startsWith('-')) { plan = resolve(value); i++; }
      else throw new Usage('backlog apply --plan <file> [--apply]');
    }
    if (plan === undefined) throw new Usage('backlog apply --plan <file> [--apply]');
    return { name: 'backlog', args: ['apply', '--plan', plan, ...(apply ? ['--apply'] : [])] };
  }
  if (sub === 'propose') {
    let file: string | undefined, dryRun = false;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] ?? '';
      if (arg === '--dry-run' && !dryRun) dryRun = true;
      else if (file === undefined && arg && !arg.startsWith('-')) file = resolve(arg);
      else throw new Usage('backlog propose <file> [--dry-run]');
    }
    if (file === undefined) throw new Usage('backlog propose <file> [--dry-run]');
    return { name: 'backlog', args: ['propose', file, ...(dryRun ? ['--dry-run'] : [])] };
  }
  throw new Usage('backlog fetch <owner/repo> [--state open|closed|all] [--trusted-only], backlog apply --plan <file> [--apply] or backlog propose <file> [--dry-run]');
}

// proposals's arguments: list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin <origin>] [--json], file <id> [--json], dismiss <id> [--reason <text>] [--json].
function proposalsArgs(args: string[]): Command {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return { name: 'help' };
  const [sub, ...rest] = args;
  if (sub === 'list') {
    let status: string | undefined, repo: string | undefined, origin: string | undefined, json = false;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] ?? '', value = rest[i + 1] ?? '';
      if (arg === '--json' && !json) json = true;
      else if (arg === '--status' && status === undefined && ['open', 'filed', 'dismissed', 'all'].includes(value)) { status = value; i++; }
      else if (arg === '--repo' && repo === undefined && value && !value.startsWith('-')) { repo = repoArg(value); i++; }
      else if (arg === '--origin' && origin === undefined && ['backlog', 'kaizen', 'maintain'].includes(value)) { origin = value; i++; }
      else throw new Usage('proposals list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin backlog|kaizen|maintain] [--json]');
    }
    return { name: 'proposals', args: ['list', ...(status === undefined ? [] : ['--status', status]), ...(repo === undefined ? [] : ['--repo', repo]), ...(origin === undefined ? [] : ['--origin', origin]), ...(json ? ['--json'] : [])] };
  }
  if (sub === 'file') {
    let id: string | undefined, json = false;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] ?? '';
      if (arg === '--json' && !json) json = true;
      else if (id === undefined && arg && !arg.startsWith('-')) id = arg;
      else throw new Usage('proposals file <id> [--json]');
    }
    if (id === undefined) throw new Usage('proposals file <id> [--json]');
    return { name: 'proposals', args: ['file', id, ...(json ? ['--json'] : [])] };
  }
  if (sub === 'dismiss') {
    let id: string | undefined, reason: string | undefined, json = false;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] ?? '', value = rest[i + 1];
      if (arg === '--json' && !json) json = true;
      else if (arg === '--reason' && reason === undefined && value !== undefined && value !== '' && !value.startsWith('-')) { reason = value; i++; }
      else if (id === undefined && arg && !arg.startsWith('-')) id = arg;
      else throw new Usage('proposals dismiss <id> [--reason <text>] [--json]');
    }
    if (id === undefined) throw new Usage('proposals dismiss <id> [--reason <text>] [--json]');
    return { name: 'proposals', args: ['dismiss', id, ...(reason === undefined ? [] : ['--reason', reason]), ...(json ? ['--json'] : [])] };
  }
  throw new Usage('proposals list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin backlog|kaizen|maintain] [--json], proposals file <id> [--json] or proposals dismiss <id> [--reason <text>] [--json]');
}

// issue's arguments: new <owner/repo> <file>, or view|edit|split|block forwarded to the plugin's providers/issues/issue.mts.
function issueArgs(args: string[]): Command {
  const [sub, ...rest] = args;
  if ((sub === '--help' || sub === '-h') && !rest.length) return { name: 'help' };
  if (sub === 'new') {
    if (rest.length !== 2 || !rest[1]) throw new Usage('issue new <owner/repo> <file>');
    return { name: 'issue new', repo: repoArg(rest[0]), file: resolve(rest[1]) };
  }
  if (sub && ['view', 'edit', 'split', 'block'].includes(sub)) {
    if (!rest.length) throw new Usage(`issue ${sub}: missing arguments`);
    return { name: 'issue', args: [sub, ...rest] };
  }
  throw new Usage('issue new <owner/repo> <file> | issue view <ref> [--json] | issue edit <ref> [options] | issue split <ref> <file>... [options] | issue block <ref> <blocker> [--remove] [--json]');
}

// ready-check <file> [--red-first]: forwarded to the plugin's skills/workflow/scripts/text.mts ready.
function readyCheckArgs(args: string[]): Command {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return { name: 'help' };
  let file: string | undefined;
  let redFirst = false;
  for (const arg of args) {
    if (arg === '--red-first' && !redFirst) redFirst = true;
    else if (!file && arg && !arg.startsWith('-')) file = resolve(arg);
    else throw new Usage('ready-check <file> [--red-first]');
  }
  if (!file) throw new Usage('ready-check <file> [--red-first]');
  return { name: 'ready-check', file, redFirst };
}

// kaizen improve <read|group|rank|file|report> [args...]: forwarded to the plugin's monitor/improve.mts.
function kaizenArgs(args: string[]): Command {
  const [sub, action, ...rest] = args;
  if ((sub === '--help' || sub === '-h') && !action) return { name: 'help' };
  if (sub !== 'improve' || !action) throw new Usage('kaizen improve <read|group|rank|file|report> [args...]');
  if ((action === '--help' || action === '-h') && !rest.length) return { name: 'kaizen improve', args: ['--help'] };
  if (!['read', 'group', 'rank', 'file', 'report'].includes(action)) throw new Usage('kaizen improve <read|group|rank|file|report> [args...]');
  return { name: 'kaizen improve', args: [action, ...rest] };
}

// config set's arguments: [--scope <scope>] <key> <value>.
function configSet(args: string[]): Command {
  const scoped = args[0] === '--scope';
  const scope = scoped ? args[1] : 'user';
  const [key, value, ...extra] = args.slice(scoped ? 2 : 0);
  if (!SCOPES.includes(scope as ConfigScope)) throw new Usage(`config set: --scope must be one of ${SCOPES.join(', ')}`);
  if (value === undefined || extra.length) throw new Usage('config set: wrong number of arguments');
  if (!key || key.split('.').some((k) => !k || k === '__proto__')) throw new Usage(`not a key: ${key || '(none)'}`);
  return { name: 'config set', scope: scope as ConfigScope, key: keyPath(key), value: valueOf(value) };
}

// The keys of a repository's section, as the loader names them (the plugin's core/config.mts).
const REPO_KEYS = ['models', 'features', 'mode', 'merge', 'sensitivePaths', 'trustedAuthors', 'reviewBots', 'alerts', 'resumeOnReply', 'daysKept', 'readyIssues', 'schedules', 'dispatchWorkflows', 'scoring', 'bench', 'providers', 'flow'];

// The keys of a repository's watch entry, under watch.repos or an owner's watch.owners.<login>.repos.
const WATCH_KEYS = ['path', 'priority', 'ownerAsk', 'enabled', 'session', 'maxWorkers', 'maxOpenPullRequests', 'areas'];

// The path of a dotted key. Under repos, watch.repos or watch.owners.<login>.repos, a segment holding a / starts an owner/repo name
// that keeps its dots, up to the next key of a repository's section under repos (repos.o/site.github.io.merge is repos,
// o/site.github.io, merge). Under the others it runs to the last segment, which names a key of its watch entry when it is one: an
// entry's keys are set whole (areas too), and an earlier segment is part of the name (watch.repos.o/site.priority.io.path).
function keyPath(text: string): string[] {
  const parts = text.split('.');
  const at = parts[0] === 'repos' ? 1 : parts[0] !== 'watch' ? -1 : parts[1] === 'repos' ? 2 : parts[1] === 'owners' && parts[3] === 'repos' ? 4 : -1;
  if (at < 0 || !parts[at]?.includes('/')) return parts;
  let end = at + 1;
  if (at === 1) while (end < parts.length && !REPO_KEYS.includes(parts[end] ?? '')) end++;
  else end = parts.length > end && WATCH_KEYS.includes(parts.at(-1) ?? '') ? parts.length - 1 : parts.length;
  return [...parts.slice(0, at), parts.slice(at, end).join('.'), ...parts.slice(end)];
}

// A JSON value as written (true, 3, "auto", ["a"], null), else the text itself.
function valueOf(text: string): unknown {
  try { return JSON.parse(text); } catch { return text; }
}

type Doc = Record<string, unknown>;
const isObject = (v: unknown): v is Doc => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// The object at key in doc, made when missing.
function section(doc: Doc, key: string): Doc {
  const found = doc[key] ?? (doc[key] = {});
  if (!isObject(found)) throw new Error(`${key} is no object`);
  return found;
}
// The list at key in doc, made when missing.
function listOf(doc: Doc, key: string): string[] {
  const found = doc[key] ?? (doc[key] = []);
  if (!(Array.isArray(found) && found.every((v) => typeof v === 'string'))) throw new Error(`${key} is no list of names`);
  return found;
}
const add = (list: string[], name: string) => { if (!list.some((n) => same(n, name))) list.push(name); };
const drop = (list: string[], name: string) => { for (let i = list.length - 1; i >= 0; i--) if (same(list[i] ?? '', name)) list.splice(i, 1); };
// The key of repo in a section keyed by owner/repo, as it is written there, or repo.
const keyOf = (doc: Doc, repo: string) => Object.keys(doc).find((k) => same(k, repo)) ?? repo;

// The path a removal takes in doc. A repository name under repos that keyPath ran to the end, because no key of a repository's section
// followed it, names that repository's key when doc holds no repository of the whole name but holds one of the name up to a dot, with
// that key: repos.o/r.oldKey removes a key the loader no longer names.
function removal(doc: Doc, key: string[]): string[] {
  const [top, name, ...rest] = key;
  const repos = doc['repos'];
  if (top !== 'repos' || !name || rest.length || !isObject(repos) || Object.keys(repos).some((k) => same(k, name))) return key;
  for (const [repo, entry] of Object.entries(repos)) {
    const last = name.slice(repo.length + 1);
    if (isObject(entry) && same(name.slice(0, repo.length + 1), `${repo}.`) && Object.hasOwn(entry, last)) return ['repos', repo, last];
  }
  return key;
}

// The user config after the commands, in order: a change to the parsed file, without checking it (write does).
export function edit(doc: Doc, c: Command | Command[]): Doc {
  if (Array.isArray(c)) {
    for (const one of c) edit(doc, one);
    return doc;
  }
  if (c.name === 'config set') {
    const path = c.value === null ? removal(doc, c.key) : c.key;
    let at = doc;
    for (const key of path.slice(0, -1)) at = section(at, key);
    const last = path.at(-1) ?? '';
    if (c.value === null) delete at[last];
    else at[last] = c.value;
    return doc;
  }
  if (c.name === 'merge') {
    const repos = section(doc, 'repos');
    section(repos, keyOf(repos, c.repo))['merge'] = c.on;
    return doc;
  }
  const watch = section(doc, 'watch');
  if (c.name === 'pause') add(listOf(watch, 'paused'), c.repo);
  else if (c.name === 'resume') drop(listOf(watch, 'paused'), c.repo);
  else if (c.name === 'watch add' || c.name === 'watch remove') {
    const [owner = '', name] = c.target.split('/');
    const owners = section(watch, 'owners');
    const login = keyOf(owners, owner);
    const watched = Object.hasOwn(owners, login);
    // Read without making it: a removal leaves no empty section behind.
    const reposOf = (doc: Doc) => (isObject(doc['repos']) ? doc['repos'] : {});
    if (name === undefined && c.name === 'watch add') {
      // One place per repository: the owner's entries in watch.repos move under it.
      const entry = section(owners, login), alone = reposOf(watch);
      delete entry['enabled'];
      for (const r of Object.keys(alone).filter((r) => same(r.split('/')[0] ?? '', owner))) {
        section(entry, 'repos')[r] = alone[r];
        delete alone[r];
        if (!Object.keys(alone).length) delete watch['repos'];
      }
    } else if (name === undefined) delete owners[login];
    else {
      // A watched owner's repository has its entry under that owner, any other one in watch.repos.
      const holder = watched ? section(owners, login) : watch;
      const repos = reposOf(holder), at = keyOf(repos, c.target);
      if (c.name === 'watch add') {
        // Switched on: its entry keeps its other keys, and enabled stays only as true under a switched-off owner.
        const entry: Doc = { ...(isObject(repos[at]) ? repos[at] : {}), ...(c.path === undefined ? {} : { path: c.path }) };
        delete entry['enabled'];
        if (watched && holder['enabled'] === false) entry['enabled'] = true;
        if (Object.keys(entry).length) section(holder, 'repos')[at] = entry;
        else if (!watched) throw new Error(`${c.target}: give the path of its clone, or watch its owner: cedarloom watch add ${owner}`);
        else delete repos[at];
      } else if (watched) section(section(holder, 'repos'), at)['enabled'] = false;
      else delete repos[at];
    }
  }
  return doc;
}

// Claude Code's list of installed plugins.
const installedList = () => join(process.env['CLAUDE_CODE_PLUGIN_CACHE_DIR'] || join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'plugins'), 'installed_plugins.json');

type Install = { folder: string; version: string };
// Claude Code's user-scope install of the plugin.
function claudeInstall(): Install | undefined {
  let list: { plugins?: Record<string, { scope?: string; installPath?: string; version?: string }[]> };
  try { list = JSON.parse(readFileSync(installedList(), 'utf8')); } catch { return undefined; }
  const user = list.plugins?.[`${PLUGIN}@${MARKETPLACE}`]?.find((i) => i.scope === 'user');
  return user?.installPath ? { folder: user.installPath, version: user.version ?? 'unknown' } : undefined;
}
const codexHome = () => process.env['CODEX_HOME'] || join(homedir(), '.codex');
const copilotHome = () => process.env['COPILOT_HOME'] || join(homedir(), '.copilot');
// Codex's plugin cache of the plugin, one folder per version.
const codexCache = () => join(codexHome(), 'plugins', 'cache', MARKETPLACE, PLUGIN);
type SkillsPin = { package: string; version: string; constraint: string; repo: string; marketplace: string; bundle: string; skills: string[] };
// Reads core/skills-version.json from an installed plugin folder, falling back to the built-in pin before first install.
function readSkillsPin(folder?: string): SkillsPin {
  const fallback: SkillsPin = { package: '@cedarloom/skills', version: SKILLS_VERSION_DEFAULT, constraint: `~${SKILLS_VERSION_DEFAULT}`, repo: SKILLS_REPO, marketplace: SKILLS_MARKETPLACE, bundle: SKILLS_BUNDLE, skills: [...SKILLS_NAMES] };
  if (!folder) return fallback;
  try {
    const raw = JSON.parse(readFileSync(join(folder, 'core', 'skills-version.json'), 'utf8')) as Partial<SkillsPin>;
    if (typeof raw.version !== 'string' || !raw.version) return fallback;
    return {
      package: typeof raw.package === 'string' && raw.package ? raw.package : fallback.package,
      version: raw.version,
      constraint: typeof raw.constraint === 'string' && raw.constraint ? raw.constraint : `~${raw.version}`,
      repo: typeof raw.repo === 'string' && raw.repo ? raw.repo : fallback.repo,
      marketplace: typeof raw.marketplace === 'string' && raw.marketplace ? raw.marketplace : fallback.marketplace,
      bundle: typeof raw.bundle === 'string' && raw.bundle ? raw.bundle : fallback.bundle,
      skills: Array.isArray(raw.skills) && raw.skills.every((s): s is string => typeof s === 'string') ? raw.skills : fallback.skills,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    return fallback;
  }
}
// All Antigravity plugins reported by agy plugin list --json.
function agyPlugins(): Doc[] {
  const agy = onPath('agy');
  const listed = agy ? run(agy, ['plugin', 'list', '--json'], { timeout: 15_000, killSignal: 'SIGKILL' }) : undefined;
  let plugins: unknown;
  try { plugins = listed?.status === 0 ? JSON.parse(listed.stdout) : undefined; } catch { /* not installed */ }
  return (Array.isArray(plugins) ? plugins : []).filter((p): p is Doc => isObject(p));
}
// Antigravity's entry of the plugin, as agy plugin list --json names it.
function agyPlugin(): Doc | undefined {
  return agyPlugins().find((p) => p['name'] === PLUGIN);
}
type HostSkills = { bundle: boolean; individuals: string[] };
function claudeSkillsInstalled(pin: SkillsPin): HostSkills {
  const records = (readJson(installedList()) as { plugins?: Record<string, unknown[]> } | undefined)?.plugins ?? {};
  const bundle = Object.hasOwn(records, `${pin.bundle}@${pin.marketplace}`);
  const individuals = pin.skills.map((s) => `cedarloom-${s}`).filter((name) => Object.hasOwn(records, `${name}@${pin.marketplace}`)).sort();
  return { bundle, individuals };
}
function codexSkillsInstalled(pin: SkillsPin, tables?: Map<string, Record<string, string>>): HostSkills {
  const codex = codexHome();
  let config = tables;
  if (!config) {
    config = new Map<string, Record<string, string>>();
    try { config = tomlTables(readFileSync(join(codex, 'config.toml'), 'utf8')); } catch { /* no config */ }
  }
  const cache = join(codex, 'plugins', 'cache', pin.marketplace);
  const active = (name: string) => {
    const entry = config.get(`plugins."${name}@${pin.marketplace}"`);
    if (entry?.['enabled'] === 'false') return false;
    return newest(join(cache, name)) !== undefined || entry?.['enabled'] === 'true';
  };
  const bundle = active(pin.bundle);
  const individuals = pin.skills.map((s) => `cedarloom-${s}`).filter(active).sort();
  return { bundle, individuals };
}
function agySkillsInstalled(pin: SkillsPin, listed = agyPlugins()): HostSkills {
  const names = new Set(listed.map((p) => (typeof p['name'] === 'string' ? p['name'] : '')).filter(Boolean));
  const bundle = names.has(pin.bundle) || names.has(pin.package);
  const individuals = pin.skills.map((s) => `cedarloom-${s}`).filter((name) => names.has(name)).sort();
  return { bundle, individuals };
}
function copilotSkillsInstalled(pin: SkillsPin): HostSkills {
  const base = join(copilotHome(), 'installed-plugins');
  const names = new Set([...entries(join(base, pin.marketplace)), ...entries(join(base, '_direct'))]);
  const bundle = names.has(pin.bundle);
  const individuals = pin.skills.map((s) => `cedarloom-${s}`).filter((name) => names.has(name)).sort();
  return { bundle, individuals };
}
// The plugin's install on agent, read at each call: an update moves it.
function installOf(agent: PluginAgent): Install | undefined {
  if (agent === 'claude') return claudeInstall();
  if (agent === 'codex') {
    const version = newest(codexCache());
    return version ? { folder: join(codexCache(), version), version } : undefined;
  }
  const agy = agyPlugin();
  return typeof agy?.['path'] === 'string' && isAbsolute(agy['path']) ? { folder: agy['path'], version: typeof agy['version'] === 'string' ? agy['version'] : 'unknown' } : undefined;
}

// The agent whose install this command runs: the user config's pluginAgent, read here since the loader is the plugin's own, claude
// without the file or the key. Any other value is refused, as the loader refuses it, so no install the owner did not name runs.
function pluginAgent(): PluginAgent {
  const file = userFile();
  let doc: unknown;
  try { doc = JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 'claude';
    throw new Error(`${file}: not read, fix it first: ${(e as Error).message}`);
  }
  return agentIn(doc, file);
}
// The agent a user config document names, read from file.
function agentIn(doc: unknown, file: string): PluginAgent {
  if (!isObject(doc)) throw new Error(`${file}: not a JSON object, fix it first`);
  if ('pluginHost' in doc) throw new Error(`pluginHost in ${file}: unknown key, set pluginAgent instead`);
  const agent = doc['pluginAgent'];
  if (agent === undefined) return 'claude';
  if (typeof agent === 'string' && Object.hasOwn(PLUGIN_AGENTS, agent)) return agent as PluginAgent;
  throw new Error(`pluginAgent in ${file}: must be one of ${Object.keys(PLUGIN_AGENTS).join(', ')}`);
}
const pluginInstall = () => installOf(pluginAgent());
// Help prints it in place of the agent when the user config cannot name one.
const agentLine = () => { try { return `plugin agent: ${PLUGIN_AGENTS[pluginAgent()].name} (pluginAgent in ${userFile()}, claude by default)`; } catch (e) { return `plugin agent: ${(e as Error).message}`; } };

// What brings the command and agent's plugin at version to one version. cedarloom update brings the command and every installed
// host plugin to the version npm serves; for a newer plugin outside npm or another agent, name the direct command.
function versionFix(agent: PluginAgent, version: string): string {
  let current = false;
  try { current = agent === pluginAgent(); } catch { /* an invalid pluginAgent is no current agent */ }
  if (current) return 'cedarloom update';
  // npm installs a release version only (updateCommand): any other version takes cedarloom update.
  const older = !/^\d+\.\d+\.\d+$/.test(version) || version.localeCompare(VERSION, 'en', { numeric: true }) < 0;
  return older ? 'cedarloom update' : `npm install --global ${PACKAGE}@${version}`;
}
// update and doctor, which repair or report the install, and stop, the kill switch, run the plugin's scripts at another version too.
let mismatchAllowed = false;
// The install folder of the plugin agent's plugin. Throws when it is not installed there, or when its version differs from this
// command's: the command runs the plugin's scripts by path, and those paths move between versions.
function pluginFolder(agent = pluginAgent()): string {
  const install = installOf(agent);
  if (!install) throw new Error(`the plugin ${PLUGIN}@${MARKETPLACE} is not installed in ${PLUGIN_AGENTS[agent].name}, the plugin agent (pluginAgent in ${userFile()}): ${PLUGIN_AGENTS[agent].install}`);
  if (install.version !== VERSION && !mismatchAllowed) throw new Error(`cedarloom ${VERSION} does not run ${PLUGIN} ${install.version} in ${PLUGIN_AGENTS[agent].name}; bring both to one version: ${versionFix(agent, install.version)}`);
  return install.folder;
}

const loaderPath = (agent?: PluginAgent) => join(pluginFolder(agent), 'core', 'config.mts');
// A host call of the installed plugin (host.mts): one operation on the providers repo's config names, the user config's for null; and
// several calls of one operation at once.
const host = <T,>(capability: Capability, operation: string, repo: string | null, ...args: unknown[]) => call<T>(join(pluginFolder(), 'providers', 'call.mts'), capability, operation, repo, ...args);
const hostEach = <T,>(capability: Capability, operation: string, list: { repo: string | null; args: unknown[] }[]) => calls<T>(join(pluginFolder(), 'providers', 'call.mts'), capability, operation, list);
// A repository an owner owns, as the repository provider lists it.
type Listed = { nameWithOwner: string; isArchived: boolean; isFork: boolean; viewerPermission: string | null };
const ownerRepositories = (owner: string) => host<Listed[]>('repository', 'ownerRepositories', null, owner);
// A plugin folder's config loader, as its own hooks/claude-code.json starts it on SessionStart (node <script> . --hook), so a folder
// of any version names its own; undefined when the file names none in the plugin folder.
const loaderOf = (plugin: string) => {
  const ROOT = '${CLAUDE_PLUGIN_ROOT}/';
  let groups: unknown;
  try { groups = (JSON.parse(readFileSync(join(plugin, 'hooks', 'claude-code.json'), 'utf8')) as { hooks?: { SessionStart?: unknown } } | null)?.hooks?.SessionStart; } catch { return undefined; }
  for (const group of Array.isArray(groups) ? (groups as { hooks?: unknown }[]) : []) {
    for (const hook of Array.isArray(group?.hooks) ? (group.hooks as { command?: unknown; args?: unknown }[]) : []) {
      const [script, ...rest] = Array.isArray(hook?.args) ? (hook.args as unknown[]) : [];
      if (hook?.command !== 'node' || typeof script !== 'string' || !script.startsWith(ROOT) || !script.endsWith('/config.mts') || !rest.includes('--hook')) continue;
      const path = script.slice(ROOT.length);
      if (path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')) return join(plugin, path);
    }
  }
  return undefined;
};

// The watcher script's JSON answer to command, with its warnings on stderr. stop exits 1 with its JSON when a worker was not stopped,
// end while the watcher still polls.
function watcher<T = Record<string, unknown>>(...args: string[]): T {
  return watcherAnswer<T>(args, run(process.execPath, [join(pluginFolder(), 'watcher', 'cedarloom.mts'), ...args]));
}
// watcher, without waiting for the script, so other reads run meanwhile.
async function watcherAsync<T = Record<string, unknown>>(...args: string[]): Promise<T> {
  return watcherAnswer<T>(args, await started(process.execPath, [join(pluginFolder(), 'watcher', 'cedarloom.mts'), ...args]));
}
function watcherAnswer<T>(args: string[], out: ReturnType<typeof run>): T {
  if (out.status !== 0 && !(out.status === 1 && out.stdout)) throw new Error(out.stderr || `the watcher's ${args[0]} failed`);
  if (out.stderr) console.error(out.stderr);
  if (out.status !== 0) process.exitCode = 1;
  return JSON.parse(out.stdout);
}

// The user config, as the loader finds it: $XDG_CONFIG_HOME when absolute, else ~/.config.
const userFile = () => {
  const xdg = process.env['XDG_CONFIG_HOME'];
  return join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.config'), 'cedarloom', 'cedarloom.json');
};

// Changes the config file of c's scope (the user config for any other command or a list of them, as setup writes) by c, after the
// watcher's own loader accepted the result, through a temporary file and a rename, config set and setup keeping the file it replaces
// as <file>.bak, and wakes a running watcher so it reads it.
// planned: for setup, the user config's bytes its plan was made from, null for none.
function write(c: Command | Command[], planned?: Buffer | null) {
  const one = Array.isArray(c) ? undefined : c;
  const scope = one?.name === 'config set' ? one.scope : 'user';
  // The repository here, as the loader finds it from origin: the local scope's section, and the local layer a project value is checked over.
  let repo: string | null = null;
  if (scope !== 'user') {
    const here = run(process.execPath, [loaderPath(), process.cwd(), '--json']);
    if (here.status !== 0) throw new Error(`not written: the config here is refused, fix it first:\n${here.stderr}`);
    const { repo: named } = JSON.parse(here.stdout) as { repo?: string | null };
    if (named === undefined) throw new Error('the installed plugin names no repository here; update both to one version: cedarloom update');
    repo = named;
  }
  if (scope === 'local' && !repo) throw new Error('--scope local: no origin here names a supported repository');
  // The project config is the repository's own file: only its top folder, where git keeps .git, holds it.
  if (scope === 'project' && !existsSync(join(process.cwd(), '.git'))) throw new Error('--scope project: run it in the top folder of a git repository');
  const file = scope === 'project' ? join(process.cwd(), 'cedarloom.json') : userFile();
  // The file's bytes and mode. The project config is the repository's own file: a link there, which a clone can hold, would read or
  // write a file elsewhere, and a FIFO would hang the read.
  const read = () => {
    const fd = openSync(file, scope === 'project' ? constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0) : 'r');
    try {
      const stat = fstatSync(fd);
      if (scope === 'project' && !stat.isFile()) throw new Error(`${file}: is no regular file, so nothing is written`);
      return { bytes: readFileSync(fd), mode: stat.mode & 0o777 };
    } finally {
      closeSync(fd);
    }
  };
  let old: ReturnType<typeof read> | undefined;
  try { old = read(); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ELOOP') throw new Error(`${file}: is a link, so nothing is written; --scope project writes only the repository's own file`);
    if (code !== 'ENOENT') throw e;
  }
  // Another write since the plan may have set what it plans, which setup never changes once set: a new plan decides.
  if (planned !== undefined && !(old && planned ? old.bytes.equals(planned) : !old && !planned)) throw new Error(`nothing written: ${file} changed since the plan; run cedarloom setup again`);
  let doc: unknown;
  // Its place only: the parser's message can quote the text, which may hold a secret put there by mistake.
  try { doc = JSON.parse(old?.bytes.toString('utf8') ?? '{}'); } catch (e) { throw new Error(`${file}: not valid JSON${/ at position \d+(?: \(line \d+ column \d+\))?/.exec((e as Error).message)?.[0] ?? ''}, fix it first`); }
  if (!isObject(doc)) throw new Error(`${file}: not a JSON object, fix it first`);
  const repos = isObject(doc['repos']) ? doc['repos'] : {};
  let edited: Doc;
  try { edited = edit(doc, one?.name === 'config set' && repo && scope === 'local' ? { ...one, key: ['repos', keyOf(repos, repo), ...one.key] } : c); } catch (e) { throw new Error(`${file}: ${(e as Error).message}`); }
  const next = `${JSON.stringify(edited, null, 2)}\n`;
  // The agent the result names checks it, so a change of pluginAgent needs only the new agent's install.
  const loader = loaderPath(scope === 'project' ? undefined : agentIn(edited, file));
  const check = mkdtempSync(join(tmpdir(), 'cedarloom-'));
  try {
    const candidate = join(check, 'cedarloom', 'cedarloom.json');
    mkdirSync(dirname(candidate));
    writeFileSync(candidate, next);
    const named = repo ? ['--repo', repo] : [];
    // Checked with the other layers of the folder here, as the hooks read them: a project config over the user config and the local
    // section, a user config under the project config.
    const out = scope === 'project'
      ? run(process.execPath, [loader, '--repository', candidate, ...named, '--json'], { cwd: check })
      : run(process.execPath, [loader, ...(scope === 'local' ? ['--repository', join(process.cwd(), 'cedarloom.json')] : []), ...named, '--json'], { cwd: check, env: { ...process.env, XDG_CONFIG_HOME: check } });
    if (out.status !== 0) throw new Error(`not written: the loader refuses the result:\n${out.stderr.replaceAll(candidate, file)}`);
    // A project key this plugin version does not know is written, as a newer version's may be, and named.
    const { ignored } = JSON.parse(out.stdout) as { ignored: string[] };
    if (ignored.length) console.error(`warning: ${file}: keys this plugin version does not know, ignored: ${ignored.join(', ')}`);
  } finally {
    rmSync(check, { recursive: true, force: true });
  }
  // Onto a link's target, so a linked user config (dotfiles, say) stays a link. The project config is replaced in place, through a
  // temporary file that must not exist yet, so a link the clone holds there is never followed.
  let target = file;
  if (scope !== 'project') try { target = realpathSync(file); } catch { mkdirSync(dirname(file), { recursive: true }); }
  // config set and setup keep the file they replace, as read above, beside it with its mode; a crash leaves the older backup whole.
  const backup = (!one || one.name === 'config set') && old ? `${target}.bak` : undefined;
  if (backup && old) replaceFile(`${backup}.tmp`, backup, old.bytes, scope === 'project', old.mode);
  replaceFile(`${target}.tmp`, target, next, scope === 'project');
  console.log(`written: ${file}`);
  if (backup) console.log(`backup: ${backup}`);
  wake();
}

// Writes data in full to temporary, which must not exist yet where exclusive, then renames it onto target, so target is never
// part-written. Only a temporary file this run created is removed, so a failed write leaves none to refuse the next one.
function replaceFile(temporary: string, target: string, data: string | Buffer, exclusive: boolean, mode?: number) {
  const fd = openSync(temporary, exclusive ? 'wx' : 'w');
  try {
    try {
      if (mode !== undefined) fchmodSync(fd, mode);
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(temporary, target);
  } catch (e) {
    rmSync(temporary, { force: true });
    throw e;
  }
}

// Wakes an installed watcher for a poll; the file is written, so a failed wake only delays the change to its next poll.
function wake() {
  if (!pluginInstall()) return;
  try { console.log(`watcher: ${String(watcher('poll')['watcher'])}`); } catch (e) { console.error(`warning: the watcher was not woken, it reads the change on its next poll: ${(e as Error).message}`); }
}

// The agents setup selects by their programs on PATH, under the names the plugin's skills/setup/scripts/agents.mts takes.
const AGENTS = { claude: 'claude', codex: 'codex', antigravity: 'agy', opencode: 'opencode' } as const;

// Whether the user answers yes in the terminal.
async function asked(question: string): Promise<boolean> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await terminal.question(question)).trim()); } finally { terminal.close(); }
}

// The basic setup of a repository and this machine, by the plugin's setup scripts: the keys the user config lacks (agents and the model
// roles agents.mts proposes as balanced, and with Claude Code, whose sessions the watcher starts, the repository's watch entry where
// owner discovery misses it) and the labels the repository lacks. Prints one plan, applies it after one yes, then the warnings.
async function setupCommand(command: Extract<Command, { name: 'setup' }>) {
  // --apply: the plan --plan saved, whose path and agents this plan takes.
  let approved: { path: string; agents: string[] | null; items: unknown; labels: unknown } | undefined;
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
  const script = (name: string) => join(pluginFolder(), 'skills', 'setup', 'scripts', name);
  const items: Command[] = [];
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

  // Check @cedarloom/skills bundle presence and double-load across detected hosts (keeping copilot out of agents.mts).
  const skillsPin = readSkillsPin(pluginFolder());
  if (agents.includes('claude')) {
    const cs = claudeSkillsInstalled(skillsPin);
    if (!cs.bundle && !cs.individuals.length) steps.push(`skills bundle (Claude Code): claude plugin marketplace add ${skillsPin.repo}#v${skillsPin.version} && claude plugin install ${skillsPin.bundle}@${skillsPin.marketplace} --scope user`);
  }
  if (agents.includes('codex')) {
    const cx = codexSkillsInstalled(skillsPin);
    if (!cx.bundle && !cx.individuals.length) steps.push(`skills bundle (Codex): codex plugin marketplace add ${skillsPin.repo}@v${skillsPin.version} && codex plugin add ${skillsPin.bundle}@${skillsPin.marketplace}`);
    else if (cx.bundle && cx.individuals.length) steps.push(`skills double-load (Codex): both ${skillsPin.bundle} and ${cx.individuals.join(', ')} are installed; keep either the bundle or individual plugins, not both`);
  }
  if (agents.includes('antigravity')) {
    const ag = agySkillsInstalled(skillsPin);
    if (!ag.bundle && !ag.individuals.length) steps.push(`skills bundle (Antigravity): ${agySkillsInstall(`v${skillsPin.version}`, skillsPin.repo)}`);
    else if (ag.bundle && ag.individuals.length) steps.push(`skills double-load (Antigravity): both ${skillsPin.bundle} and ${ag.individuals.join(', ')} are installed; keep either the bundle or individual plugins, not both`);
  }
  const copilotSkills = copilotSkillsInstalled(skillsPin);
  if (onPath('copilot') || copilotSkills.bundle || copilotSkills.individuals.length) {
    if (!copilotSkills.bundle && !copilotSkills.individuals.length) steps.push(`skills bundle (Copilot CLI): copilot plugin marketplace add ${skillsPin.repo} && copilot plugin install ${skillsPin.bundle}@${skillsPin.marketplace}`);
    else if (copilotSkills.bundle && copilotSkills.individuals.length) steps.push(`skills double-load (Copilot CLI): both ${skillsPin.bundle} and ${copilotSkills.individuals.join(', ')} are installed; keep either the bundle or individual plugins, not both`);
  }

  const missing = run(process.execPath, [script('labels.mts'), 'missing'], { input: JSON.stringify(await host<string[] | null>('issues', 'labelNames', repo, repo)) });
  if (missing.status !== 0) throw new Error(missing.stderr || 'the setup labels script failed');
  const labels = missing.stdout.split('\n').filter(Boolean);

  console.log(`cedarloom setup: ${repo} in ${c.path}; agents: ${agents.join(', ')}`);
  // The agents with their room and both proposals; write strict's lists with config set.
  console.log(proposal.stdout.slice(0, balanced.index).trimEnd());
  if (items.length) console.log([`user config ${userFile()}:`, ...items.map((i) => `  ${i.name === 'config set' ? `set ${i.key.join('.')} ${JSON.stringify(i.value)}` : `watch add ${repo} ${c.path}`}`)].join('\n'));
  if (labels.length) console.log([`labels to create in ${repo}:`, ...labels.map((l) => `  ${l}`)].join('\n'));
  if (steps.length) console.log(['your steps:', ...steps.map((s) => `  ${s}`)].join('\n'));
  const plan = { path: c.path, agents: c.agents ?? null, items, labels };
  if (c.plan !== undefined) {
    writeFileSync(c.plan, `${JSON.stringify(plan, null, 2)}\n`);
    console.log(`plan: ${c.plan}; cedarloom setup --apply ${c.plan} applies it while a new plan is the same`);
  }
  // The approved plan applies as it is, without a question, and only while a plan made now is the same: what changed since is the user's to approve.
  const unchanged = approved && JSON.stringify([items, labels]) === JSON.stringify([approved.items, approved.labels]);
  if (!items.length && !labels.length) console.log('nothing to change');
  else if (approved && !unchanged) {
    console.error(`nothing applied: this plan differs from the plan in ${c.apply ?? ''}; approve this one and apply it`);
    process.exitCode = 1;
  } else if (!approved && !c.yes && !process.stdin.isTTY) console.log('nothing applied: no terminal to ask; run it again with --yes to apply this plan');
  else if (approved || c.yes || (await asked('Apply this plan? [y/N] '))) {
    if (items.length) write(items, planned);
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

// The watcher's local issue queue (the plugin's watcher/queue.mts reads it): queue.json in its state folder, a list of
// owner/repo#number, the first to start first. An edit goes through the watcher's queue command, under the lock its own writes take,
// and prints the queue, which wakes the watcher; without one, the start order.
function queue(c: Extract<Command, { name: 'queue' | 'queue add' | 'queue move' | 'queue remove' }>) {
  if (c.name !== 'queue') {
    const { queue: entries } = watcher<{ queue: string[] }>('queue', c.name.slice('queue '.length), c.issue, ...('position' in c && c.position !== undefined ? [String(c.position)] : []));
    console.log(entries.length ? entries.map((e, i) => `${i + 1}. ${e}`).join('\n') : 'queue: empty');
    return wake();
  }
  const file = join(stateFolder(), 'queue.json');
  let list: unknown = [];
  try { list = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read, fix or remove it first: ${(e as Error).message}`); }
  if (!(Array.isArray(list) && list.every((e) => typeof e === 'string'))) throw new Error(`${file}: not a list of owner/repo#number, fix or remove it first`);
  const entries = list;
  const starts = startOrder();
  const unreached = entries.filter((e) => !starts.some((r) => r.source === 'queue' && same(`${r.repo}#${r.number}`, e)));
  if (c.json) return console.log(JSON.stringify({ starts, unreached }, null, 2));
  console.log(`Start order of the last poll (${starts.length})${starts.length ? `\n${startTable(starts)}` : ''}`);
  if (unreached.length) console.log(`\nQueued, not reached by the last poll (${unreached.length})\n${unreached.map((e, i) => `${i + 1}. ${printable(e)}`).join('\n')}`);
}

// A row of order.json, which the watcher writes on each poll (startAll in the plugin's watcher/cedarloom.mts): its starts in the start
// order, each held with its reason or null when it started; source queue marks the local queue's entries.
type StartRow = { class: string; source: string; repo: string; number: number | null; title: string; priority: string; held: string | null };
function startOrder(): StartRow[] {
  const file = join(stateFolder(), 'order.json');
  let rows: unknown = [];
  try { rows = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const text = (v: unknown) => typeof v === 'string';
  const isRow = (r: Record<string, unknown> | null) => r !== null && typeof r === 'object' && ['class', 'source', 'repo', 'title', 'priority'].every((k) => text(r[k]))
    && (r['number'] === null || Number.isInteger(r['number'])) && (r['held'] === null || text(r['held']));
  if (!(Array.isArray(rows) && rows.every(isRow))) throw new Error(`${file}: not a list of starts; the watcher writes it again on its next poll`);
  return rows as StartRow[];
}
// An entry of ready.json, which the watcher writes on each read of a repository's ready issues (pollIssues in the plugin's
// watcher/cedarloom.mts): priority, the cl:p label; size, the body's Size line; blockers, the open issues that block it (`#12`, or
// `owner/repo#12` in another repository), null where that read read none.
type ReadyIssue = { number: number; title: string; priority: string | null; size: string | null; blockers: string[] | null };
function readyBoard(): { repo: string; read: string; issues: ReadyIssue[] }[] {
  const file = join(stateFolder(), 'ready.json');
  let board: unknown = {};
  try { board = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const text = (v: unknown) => typeof v === 'string';
  const textOrNull = (v: unknown) => v === null || text(v);
  const isIssue = (i: unknown) => isObject(i) && Number.isInteger(i['number']) && (i['number'] as number) > 0 && text(i['title']) && textOrNull(i['priority']) && textOrNull(i['size'])
    && (i['blockers'] === null || (Array.isArray(i['blockers']) && i['blockers'].every(text)));
  const entries = isObject(board) ? Object.values(board) : null;
  if (!entries?.every((e) => isObject(e) && text(e['repo']) && REPO.test(e['repo']) && text(e['read']) && Array.isArray(e['issues']) && e['issues'].every(isIssue))) {
    throw new Error(`${file}: not the ready issues by repository; the watcher writes it again on its next read`);
  }
  return entries as { repo: string; read: string; issues: ReadyIssue[] }[];
}
// The rows as a table, each start's hold on the line under it.
const startTable = (rows: StartRow[]) => table(['#', 'CLASS', 'SOURCE', 'PRIORITY', 'WHAT', 'TITLE'],
  rows.map((r, i) => [String(i + 1), r.class, r.source, r.priority, `${r.repo}${r.number === null ? '' : `#${r.number}`}`, r.title]), 5, rows.map((r) => r.held ?? 'started'));

const shown = (value: unknown) => (value === null || value === undefined ? 'never' : String(value));

// The counts status writes and the plugin's watcher/status-line.mts prints, in the watcher's state folder.
const statusFile = () => join(stateFolder(), 'status-line.json');
// The status line refreshes older counts, so a waiting step shows within minutes and no render reads the host.
const STATUS_TTL = 5 * 60_000;
const statusPrint = (args: string[], options: SpawnSyncOptions = {}) => run(process.execPath, [join(pluginFolder(), 'watcher', 'status-line.mts'), ...args], options);

// The counts: when they were read, the jobs list shows running, the owner's open steps and the next start.
type Counts = { at: string; running: number; steps: number; next: string | null };

// The counts read live, and with print their count line. Counts with a step that was not read replace no earlier ones, which then
// show their age.
async function liveCounts(print: boolean): Promise<Counts> {
  const next = startOrder().find((r) => r.held !== null);
  let notRead = 0;
  const steps = await openSteps((text) => { notRead += 1; warn(text); });
  const summary = { at: new Date().toISOString(), running: watcher<Job[]>('list').filter((j) => j.status === 'running' || j.status === 'taken').length, steps: steps.length, next: next ? `${next.repo}${next.number === null ? '' : `#${next.number}`}` : null };
  const file = statusFile();
  const own = `${file}.${process.pid}`;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(own, JSON.stringify(summary));
  const line = print ? statusPrint([own]) : null;
  if (notRead) rmSync(own);
  else renameSync(own, file);
  if (line && line.status !== 0) throw new Error(line.stderr || 'the plugin\'s status line failed');
  if (line) process.stdout.write(line.stdout);
  return summary;
}

// The stored counts while they are younger than STATUS_TTL by their own time, not the file's, which statusline moves when it starts a
// refresh; null when they are older or missing.
function storedCounts(): Counts | null {
  try {
    const counts = JSON.parse(readFileSync(statusFile(), 'utf8')) as Counts;
    const age = Date.now() - Date.parse(counts.at);
    return age >= 0 && age < STATUS_TTL ? counts : null;
  } catch { return null; }
}

// The stored count line while its counts are fresh (storedCounts); false when they are not or it is not printed.
function storedLine(): boolean {
  if (!storedCounts()) return false;
  const line = statusPrint([]);
  if (line.status !== 0) return false;
  process.stdout.write(line.stdout);
  return true;
}

// The watcher script's resources: the plugin's watcher/resources.mts Resources; the CLI imports no plugin code.
type Use = { rssBytes: number; cpuPercent: number; processes: number };
type Resources = {
  machine: { totalBytes: number; usedBytes: number; compressedBytes: number | null; freeBytes?: number; pressure: string | null; load: number; cores: number };
  holds?: { compressedBytes: number; freeBytes: number } | null;
  total: Use;
  components: (Use & { id: string; vmBytes?: number | null; shared?: boolean | null; children: (Use & { id?: string; job?: string; repo?: string; number?: number | null; agent?: string | null; model?: string | null })[] })[];
};
const size = (bytes: number) => (bytes >= 2 ** 30 ? gib(bytes) : `${Math.round(bytes / 2 ** 20)} MiB`);
const cpu = (u: Use) => `${u.cpuPercent.toFixed(1)}% CPU`;
const totalLine = (r: Resources) => `total cedarloom: ${size(r.total.rssBytes)}, ${cpu(r.total)}, ${r.total.processes} processes`;
const resourceMachineLine = ({ machine: m }: Resources) => `machine: ${gib(m.usedBytes)} of ${gib(m.totalBytes)} used${m.compressedBytes === null ? '' : `, ${gib(m.compressedBytes)} compressed`}${m.pressure === null ? '' : `, pressure ${m.pressure}`}, load ${m.load.toFixed(1)} on ${m.cores} cores`;
// The sandbox runtime's VM size and whether other tools' containers run in it.
const sandboxNote = (c: Resources['components'][number]) => [c.vmBytes ? `VM ${gib(c.vmBytes)}` : '', c.shared ? 'shared' : ''].filter(Boolean).join(', ');

function resources(json: boolean, since: string | undefined) {
  const r = watcher<Resources>('resources', ...(since === undefined ? [] : ['--since', since]));
  if (json) return console.log(JSON.stringify(r, null, 2));
  console.log(totalLine(r));
  console.log(resourceMachineLine(r));
  const row = (name: string, u: Use, note: string) => [name, String(u.processes), size(u.rssBytes), `${u.cpuPercent.toFixed(1)}%`, note];
  console.log(table(['COMPONENT', 'PROCESSES', 'MEMORY', 'CPU', 'NOTE'], r.components.flatMap((c) => [
    row(c.id, c, c.id === 'sandbox' ? sandboxNote(c) : ''),
    ...c.children.map((k) => row(`  ${k.job === undefined ? k.id ?? '' : `${k.repo ?? ''}${k.number == null ? '' : `#${k.number}`}`}`, k, [k.agent, k.model].filter(Boolean).join(' '))),
  ]), 4));
}

// The watcher script's resources, null with a warning when they cannot be read.
function resourcesRead(): Resources | null {
  try { return watcher<Resources>('resources'); } catch (e) { warn(`resources: ${(e as Error).message}`); return null; }
}

// macOS kern.memorystatus_vm_pressure_level labels, as capacity.mts names them.
const PRESSURE: Record<number, string> = { 1: 'normal', 2: 'warn', 4: 'critical' };
// One status line for the machine-wide readings from watcher status; null when absent or unreadable.
function machineLine(m: unknown): string | null {
  if (!isObject(m)) return null;
  const { free, available, compressor, total, pressure, load, cores, diskFree } = m;
  if (typeof free !== 'number' || typeof total !== 'number' || typeof load !== 'number' || typeof cores !== 'number') return null;
  const parts = [
    `free ${gib(free)} of ${gib(total)}`,
    ...(typeof available === 'number' && available !== free ? [`available ${gib(available)}`] : []),
    ...(typeof compressor === 'number' ? [`compressor ${gib(compressor)}`] : []),
    `load ${load.toFixed(1)} of ${cores} cores`,
    ...(typeof pressure === 'number' && pressure in PRESSURE ? [`pressure ${PRESSURE[pressure]}`] : []),
    ...(typeof diskFree === 'number' ? [`disk ${gib(diskFree)} free`] : []),
  ];
  return `machine: ${parts.join(', ')}`;
}

async function status(json: boolean) {
  const s = watcher('status');
  if (json) {
    let counts: Counts | null = null;
    try { counts = storedCounts() ?? await liveCounts(false); } catch (e) { warn(`counts: ${(e as Error).message}`); }
    const agent = pluginAgent();
    return console.log(JSON.stringify({ counts, ...s, resources: resourcesRead(), version: VERSION, plugin: { agent, version: installOf(agent)?.version ?? null } }, null, 2));
  }
  try { if (!storedLine()) await liveCounts(true); } catch (e) { warn(`count line: ${(e as Error).message}`); }
  console.log(s['running'] ? `watcher: running, process ${String(s['pid'])}` : 'watcher: not running');
  // Absent before a first start; null after a SIGKILL or a power loss.
  if ('ended' in s) console.log(`last end: ${String(s['ended'] ?? 'not logged')}`);
  console.log(`last poll ended: ${shown(s['polled'])}`);
  const host = machineLine(s['machine']);
  if (host) console.log(host);
  console.log(`log: ${String(s['log'])}`);
  if (s['ownerAsk'] === 'bypass') console.log('ownerAsk: bypass');
  const r = resourcesRead();
  if (r) {
    console.log(`${totalLine(r)}; ${resourceMachineLine(r)}`);
    console.log(r.components.map((c) => `${c.id} ${size(c.rssBytes)}${c.id === 'workers' ? ` in ${c.children.length} jobs` : ''}${c.id === 'sandbox' && sandboxNote(c) ? ` (${sandboxNote(c)})` : ''}`).join(', '));
  }
  const agent = pluginAgent();
  console.log(`cedarloom ${VERSION}; ${PLUGIN} ${installOf(agent)?.version ?? 'not installed'} in ${PLUGIN_AGENTS[agent].name}`);
}

// Claude Code's status line: the counts status last wrote. Older than STATUS_TTL, or none yet, they start one status in the
// background; the file's time moves first, so the renders meanwhile start none.
function statusLine() {
  const file = statusFile();
  let age = Infinity;
  try { age = Date.now() - statSync(file).mtimeMs; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  let refresh = age > STATUS_TTL;
  if (refresh && age === Infinity) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    // Another render created it first and refreshes.
    try { writeFileSync(file, '', { flag: 'wx' }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; refresh = false; }
  } else if (refresh) utimesSync(file, new Date(), new Date());
  process.exitCode = statusPrint([], { stdio: 'inherit' }).status;
  if (refresh && process.exitCode === 0) spawn(process.execPath, [realpathSync(process.argv[1] ?? ''), 'status'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// The watcher's log, at the path its status names, through tail.
// shortcut: a signal to this process alone (not Ctrl-C, which reaches the group) leaves tail -f running; follow in Node if that bites.
function logs(follow: boolean, lines: number) {
  const file = String(watcher('status')['log']);
  if (!existsSync(file)) return console.log(`no watcher log yet: ${file}`);
  const out = run('tail', ['-n', String(lines), ...(follow ? ['-f'] : []), file], { stdio: 'inherit' });
  if (out.status !== 0) throw new Error(out.stderr || `tail ${file} failed`);
}

// A job of the watcher's `list`: metrics, for each usage metric switched on, its use as the watcher's last poll that found it running
// read it (null: not read) and its cap in force (null: none); active and waits: its run's active time and its waits per cause until
// the list, in minutes; lastProgress: when a poll last saw progress (null: none).
type Metrics = Record<string, { used: number | null; cap: number | null }>;
export type Job = { repo: string; pr?: number; followUp?: true; alerts?: string[]; red?: string; issue?: number; schedule?: string; sessionProvider: string; branch: string; worktree: string | null; session?: { id: string; open: string } | null; started: string; status: string; job: string; metrics: Metrics; active: number; waits: Record<string, number>; lastProgress: string | null };
// Each metric as the tables name it.
const NAMES: Record<string, string> = { tokens: 'tokens', outputTokens: 'output tokens', minutes: 'active minutes' };
// A running job's use of each metric against its cap, as tokens 152k of 2000k or active minutes 40 of 90; - for another, or one with neither.
const k = (n: number) => `${Math.round(n / 1000)}k`;
const usage = (j: Job) => {
  const shown = Object.entries(j.metrics).filter(([, u]) => u.used !== null || u.cap !== null).map(([m, u]) => {
    const n = (v: number) => (m === 'minutes' ? String(v) : k(v));
    return `${NAMES[m] ?? m} ${u.used === null ? '?' : n(u.used)}${u.cap === null ? '' : ` of ${n(u.cap)}`}`;
  });
  return j.status !== 'running' || !shown.length ? '-' : shown.join(', ');
};
// A job's task, session provider, status and id.
const task = (j: Job) => {
  const what = j.pr !== undefined ? `${j.repo}#${j.pr}` : j.schedule ? `${j.repo} scheduled ${j.schedule}` : j.red ? `${j.repo} red ${j.red.slice(0, 7)}` : j.alerts ? `${j.repo} alerts ${j.alerts.join(', ')}` : `${j.repo} issue #${j.issue}`;
  return [what, j.sessionProvider, j.status, j.job];
};
const row = (j: Job) => [...task(j), usage(j)].join('\t');

function list(json: boolean) {
  const jobs = watcher<Job[]>('list');
  if (json) return console.log(JSON.stringify(jobs, null, 2));
  if (!jobs.length) return console.log('no workers');
  for (const j of jobs) {
    console.log(row(j));
    if (j.session?.open) console.log(`  ${printable(j.session.open)}`);
  }
}

// Sets the owner's usage caps of a task through the watcher's cap, which refuses a cap at or under what its job used of a metric, a
// number its stop past another metric's cap or the caps switch leave without effect, and x2 without a cap, and wakes the watcher so
// its next poll enforces it.
function cap(task: string, value: string) {
  const out = watcher<{ task: string; job: string; metrics: Metrics; needsOwner?: string }>('cap', task, value);
  for (const [m, u] of Object.entries(out.metrics)) console.log(`${task}: usage cap of ${NAMES[m] ?? m} ${u.cap === null ? 'unlimited' : u.cap}${u.used === null ? '' : `, ${u.used} used by job ${out.job} at the last poll`}`);
  if (out.needsOwner) console.log(`needs-owner: ${out.needsOwner}`);
  wake();
}

// Takes a task's running job from the watcher, or hands it back, through the watcher's take and release (taken.json), and wakes the
// watcher so its next poll holds the job or goes on with it.
function take(verb: 'take' | 'release', task: string) {
  const out = watcher<{ task: string; job?: string; taken?: string; released?: true }>(verb, task);
  console.log(out.released ? `${task}: released, the watcher goes on with it from its next poll` : `${task}: job ${out.job} taken at ${out.taken}, held from the watcher's next poll until \`cedarloom release ${task}\``);
  wake();
}

// Adds the readyIssues.label of the issue's repository, as the watcher reads its config, once the start checks pass: the issue open,
// without cl:session or needs-owner, readyIssues on, the repository watched and the host login able to push there, since the watcher
// starts only on a label set with write access. Else it prints each failed check and adds nothing. cl:removal-ok, the owner's consent
// to remove an issue that the guard keeps from every session, it never adds.
async function ready(issue: string) {
  const [repo = '', n = ''] = issue.split('#');
  const owner = repo.split('/')[0] ?? '';
  const [file, item, permission] = await Promise.all([
    cedarloomFile(repo),
    host<{ state: string; labels: { name: string }[] }>('issues', 'view', repo, repo, Number(n)),
    host<string>('repository', 'viewerPermission', repo, repo),
  ]);
  const cfg = await repoConfigOf(repo, file);
  // An owner's listing tells whether its discovery watches the repository (watched), and names it as the host does.
  const listing = Object.keys(cfg.watch.owners).some((o) => same(o, owner)) ? (await ownerRepositories(owner)).find((l) => same(l.nameWithOwner, repo)) : undefined;
  const r: Listed = listing ?? { nameWithOwner: repo, isArchived: false, isFork: false, viewerPermission: permission || null };
  const labels = item.labels.map((l) => l.name.toLowerCase());
  const { enabled, label } = cfg.readyIssues;
  const failed = [
    item.state !== 'OPEN' && `${issue} is not open`,
    labels.includes('cl:session') && `${issue} has cl:session: work on it runs`,
    labels.includes('needs-owner') && `${issue} has needs-owner: it waits for you to remove the label`,
    !enabled && `readyIssues is off for ${r.nameWithOwner}`,
    !watched(cfg, r) && `${r.nameWithOwner} is not watched: cedarloom watch add`,
    !PUSH.includes(r.viewerPermission ?? '') && `the host login's access to ${r.nameWithOwner} is ${r.viewerPermission ?? 'none'}, not write: the watcher starts only on a label set with write access`,
    same(label, 'cl:removal-ok') && 'readyIssues.label is cl:removal-ok, the owner\'s consent to remove an issue, which only the owner adds',
  ].filter((f) => typeof f === 'string');
  if (failed.length) throw new Error(`${issue}: no label added:\n${failed.join('\n')}`);
  await host('issues', 'addLabel', r.nameWithOwner, r.nameWithOwner, Number(n), label);
  console.log(`${r.nameWithOwner}#${n}: labelled ${label}`);
  if (cfg.watch.paused.some((p) => same(p, r.nameWithOwner))) console.log(`${r.nameWithOwner} is paused: the issue waits until cedarloom resume ${r.nameWithOwner}`);
  wake();
}

// Reads the newest CedarLoom question on an open pull request or issue again, validates the choice through the installed plugin's
// question script, posts the letter (and optional text) as the host login with no agent marker, and wakes the watcher.
async function answer(c: Extract<Command, { name: 'answer' }>) {
  const script = join(pluginFolder(), 'core', 'question.mts');
  const [target = '', n = ''] = c.target.split('#');
  const { repo, ...read } = await host<{ repo: string; kind: 'Issue' | 'PullRequest' }>('issues', 'questionRead', target, target, Number(n), 'needs-owner');
  if (!REPO.test(repo)) throw new Error(`${c.target}: unexpected repository name from the host: ${printable(repo)}`);
  const payload = { ...read, letter: c.letter, ...(c.text === undefined ? {} : { text: c.text }), ...(c.question === undefined ? {} : { question: c.question }) };
  const checked = run(process.execPath, [script, 'answer'], { input: JSON.stringify(payload) });
  if (checked.status !== 0) throw new Error(`${repo}#${n}: not answered: ${printable(checked.stderr) || `exit status ${checked.status}`}`);
  const result = JSON.parse(checked.stdout) as { letter: string; label: string; body: string };
  const url = await host<string>('issues', read.kind === 'Issue' ? 'comment' : 'commentPullRequest', repo, repo, Number(n), result.body);
  console.log(printable(`${repo}#${n}: answered ${result.letter} (${result.label})${url ? ` ${url}` : ''}`));
  wake();
}

// Files one issue in repo from file: its first line, without a heading's #, the title, the lines after it the body, and prints its
// link. The body must pass the plugin's ready check of an issue (text.mts ready), else the command prints the failures and files
// nothing. The issue gets no label: cedarloom ready adds the ready label, and no command adds cl:removal-ok, which the guard keeps
// from every session.
async function issueNew(repo: string, file: string) {
  const [first = '', ...rest] = readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').split('\n');
  const title = first.replace(/^#+\s/, '').trim();
  if (!title) throw new Error(`${file}: not filed, its first line, the title, is empty`);
  const body = rest.join('\n').replace(/^\s*\n/, '').trimEnd();
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-issue-'));
  try {
    writeFileSync(join(folder, 'body.md'), body);
    const checked = run(process.execPath, [join(pluginFolder(), 'skills', 'workflow', 'scripts', 'text.mts'), 'ready', join(folder, 'body.md')]);
    if (checked.status !== 0) throw new Error(`${file}: not filed, the body fails the ready check:\n${checked.stderr}`);
  } finally { rmSync(folder, { recursive: true, force: true }); }
  console.log(await host<string>('issues', 'create', repo, repo, title, [], body));
}

// The jobs an update keeps running: a worker or scheduled run that runs, is paused, waits for an answer or was taken by a person.
export const inProgress = (jobs: Job[]) => jobs.filter((j) => ['running', 'needs-you', 'paused', 'taken'].includes(j.status));

function stop() {
  const s = watcher<{ watcher: string; service?: string; workers: { stopped?: boolean }[]; notStopped: { job: string; repo: string; pr?: number; message: string }[]; kept: { job: string; repo: string; pr?: number }[]; leftover?: string }>('stop');
  console.log(`watcher: ${s.watcher}; workers stopped: ${s.workers.filter((w) => w.stopped).length}`);
  if (s.service) console.log(`service ${s.service}`);
  if (s.leftover) console.log(s.leftover);
  for (const n of s.notStopped) console.log(`not stopped: ${n.repo}${n.pr === undefined ? '' : `#${n.pr}`} worker ${n.job}: ${n.message}`);
  for (const k of s.kept) console.log(`kept running, taken: ${k.repo}${k.pr === undefined ? '' : `#${k.pr}`} worker ${k.job}`);
}

function start(debug: boolean) {
  const s = watcher('start', ...(debug ? ['--debug'] : []));
  // Under a user service, its file; without one, the supervisor's process.
  console.log(`watcher started, ${typeof s['service'] === 'string' ? `service ${s['service']}` : `process ${String(s['pid'])}`}, log ${String(s['log'])}`);
  if (typeof s['note'] === 'string') console.log(s['note']);
  if (typeof s['warning'] === 'string') console.error(s['warning']);
}

// Reads the latest published version of @cedarloom/cli from npm; returns null when npm has no version yet (E404/ETARGET).
function npmPublishedVersion(npm: string): string | null {
  const viewed = run(npm, ['view', PACKAGE, 'version'], NPM_LIMITS);
  if (viewed.status !== 0) {
    if (/\b(?:E404|ETARGET)\b/.test(viewed.stderr)) return null;
    throw new Error(`npm view ${PACKAGE} version failed: ${printable(viewed.stderr.trim())}`);
  }
  const version = viewed.stdout.trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`npm view ${PACKAGE} version returned no release version: ${printable(version)}`);
  return version;
}

// Best-effort read of the latest release version (releasedTag), null when it is not read or its tag names no version.
async function latestReleaseVersion(): Promise<string | null> {
  try { return /^v?(\d+\.\d+\.\d+)$/.exec(await releasedTag(15_000))?.[1] ?? null; } catch { return null; }
}

// Updates every installed host's plugin and this command to the one version `npm view @cedarloom/cli version` reports, from its
// release tag `v<version>`, then restarts a running watcher from the new folder. A release still waiting on npm is never installed
// anywhere. Its workers keep running: each runs outside the watcher, and the new watcher picks them up from jobs.json. Where the
// plugin agent replaces the folder in place, the watcher ends before the install.
async function update() {
  const npm = onPath('npm');
  if (!npm) throw new Error(`npm not found on PATH: cannot read ${PACKAGE} version`);
  const version = npmPublishedVersion(npm);
  if (version === null) {
    console.log(`${PACKAGE} waits for npm: nothing installed; run cedarloom update again once npm has it`);
    return;
  }
  const tag = `v${version}`;
  const active = pluginAgent();
  const installed = (Object.keys(PLUGIN_AGENTS) as PluginAgent[]).filter((h) => installOf(h) !== undefined);
  const hosts = installed.length ? installed : [active];
  const latest = await latestReleaseVersion();
  const newerWaiting = latest !== null && below(versionOf(version)!, versionOf(latest)!);
  const allAtNpm = VERSION === version && hosts.every((h) => installOf(h)?.version === version);
  if (newerWaiting && allAtNpm) {
    console.log(`v${latest} waits for npm (${PACKAGE} on npm is ${version}); nothing installed`);
    return;
  }
  // Preflight every target host CLI before changing anything, so a missing program never leaves hosts drifted.
  const bins = new Map<PluginAgent, string>();
  for (const host of hosts) {
    const bin = onPath(PLUGIN_AGENTS[host].program);
    if (!bin) throw new Error(`${PLUGIN_AGENTS[host].program} not found on PATH: cannot update ${PLUGIN_AGENTS[host].name}`);
    bins.set(host, bin);
  }
  const watched = installOf(active) !== undefined;
  const running = watched && watcher('status')['running'] === true;
  const kept = watched ? inProgress(watcher<Job[]>('list')) : [];
  // Without usage or session provider: the installed plugin, still the version before the update, need not list the fields this
  // command reads.
  if (kept.length) console.log(`kept running:\n${kept.map((j) => { const [what, , status, job] = task(j); return [what, status, job].join('\t'); }).join('\n')}`);
  const endFirst = running && PLUGIN_AGENTS[active].inPlace === true;
  if (endFirst && !ended('plugin not updated: the watcher ends after the poll it runs; its workers keep running. Run cedarloom update again once cedarloom status says not running, then cedarloom start.')) return;
  for (const host of hosts) {
    const bin = bins.get(host)!;
    const prePin = readSkillsPin(installOf(host)?.folder);
    if (host === 'claude') {
      const addSkills = run(bin, ['plugin', 'marketplace', 'add', `${prePin.repo}#v${prePin.version}`], { stdio: 'inherit', ...NPM_LIMITS });
      if (addSkills.status !== 0) throw new Error(`${PLUGIN_AGENTS[host].program} plugin marketplace add ${prePin.repo}#v${prePin.version} failed`);
    }
    for (const { cmd: [, ...args], optional } of PLUGIN_AGENTS[host].update(tag)) {
      const out = run(bin, args, { stdio: 'inherit', ...NPM_LIMITS });
      if (out.status !== 0 && !optional) throw new Error(`${PLUGIN_AGENTS[host].program} ${args.join(' ')} failed`);
    }
    const postPin = readSkillsPin(installOf(host)?.folder);
    if (host === 'claude' && postPin.version !== prePin.version) {
      for (const args of [['plugin', 'marketplace', 'add', `${postPin.repo}#v${postPin.version}`], ['plugin', 'update', `${PLUGIN}@${MARKETPLACE}`, '--scope', 'user']]) {
        const out = run(bin, args, { stdio: 'inherit', ...NPM_LIMITS });
        if (out.status !== 0) throw new Error(`${PLUGIN_AGENTS[host].program} ${args.join(' ')} failed`);
      }
    } else if (host === 'codex') {
      const cmds: { args: string[]; optional?: true }[] = [
        { args: ['plugin', 'marketplace', 'remove', postPin.marketplace], optional: true },
        { args: ['plugin', 'marketplace', 'add', `${postPin.repo}@v${postPin.version}`] },
        { args: ['plugin', 'add', `${postPin.bundle}@${postPin.marketplace}`] },
      ];
      for (const { args, optional } of cmds) {
        const out = run(bin, args, { stdio: 'inherit', ...NPM_LIMITS });
        if (out.status !== 0 && !optional) throw new Error(`${PLUGIN_AGENTS[host].program} ${args.join(' ')} failed`);
      }
    } else if (host === 'antigravity') {
      const args = agySkillsInstall(`v${postPin.version}`, postPin.repo).split(' ').slice(1);
      const out = run(bin, args, { stdio: 'inherit', ...NPM_LIMITS });
      if (out.status !== 0) throw new Error(`${PLUGIN_AGENTS[host].program} ${args.join(' ')} failed`);
    }
  }
  const copilotBin = onPath('copilot');
  if (copilotBin) {
    const activePin = readSkillsPin(installOf(active)?.folder);
    const copilotSkills = copilotSkillsInstalled(activePin);
    if (copilotSkills.bundle || copilotSkills.individuals.length) {
      for (const args of [['plugin', 'marketplace', 'add', activePin.repo], ['plugin', 'install', `${activePin.bundle}@${activePin.marketplace}`]]) {
        const out = run(copilotBin, args, { stdio: 'inherit', ...NPM_LIMITS });
        if (out.status !== 0) throw new Error(`copilot ${args.join(' ')} failed`);
      }
    }
  }
  updateCommand(npm, version);
  if (newerWaiting) console.log(`v${latest} still waits for npm; installed ${version} everywhere. Run cedarloom update again once npm has ${latest}.`);
  if (!running) return;
  // The new version's loader reads the config before the old watcher ends: a config it refuses would keep the new watcher from starting.
  const check = run(process.execPath, [loaderPath(), '--json'], { cwd: tmpdir() });
  if (check.status !== 0) {
    process.exitCode = 1;
    return console.error(`${endFirst ? 'watcher not restarted' : 'watcher kept running on the version before'}: the new version refuses the user config: ${check.stderr}\nFix the config, then run cedarloom ${endFirst ? 'start' : 'update again'}.`);
  }
  if (!endFirst && !ended('watcher not restarted: it ends after the poll it runs; its workers keep running. Run cedarloom start once cedarloom status says not running.')) return;
  start(false);
}
// Ends the watcher; false with the message, exit status 1, while it still runs its poll.
function ended(message: string) {
  if (watcher<{ watcher: string }>('end').watcher !== 'ending') return true;
  process.exitCode = 1;
  console.error(message);
  return false;
}

const PACKAGE = '@cedarloom/cli';
const NPM_LIMITS = { timeout: 300_000, killSignal: 'SIGKILL' } as const;

// Installs this command at the published npm version when it came from npm's global folder, else names the command to run.
// Neither failure stops the update: the watcher still restarts.
function updateCommand(npm: string, version: string) {
  if (version === VERSION) return;
  const install = ['install', '--global', `${PACKAGE}@${version}`];
  const root = run(npm, ['root', '--global'], LIMITS);
  const folder = root.status === 0 ? join(root.stdout.trim(), PACKAGE) : '';
  // A registry install leaves a folder there; npm link and a folder install leave a link, which an install would replace.
  const fromNpm = isAbsolute(folder) && lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink() === false && real(folder) === real(fileURLToPath(new URL('..', import.meta.url)));
  if (!fromNpm) {
    return console.log(`the cedarloom command ${VERSION} did not come from npm's global folder and stays as it is; to update it: npm ${install.join(' ')}`);
  }
  const out = run(npm, install, NPM_LIMITS);
  if (out.status === 0) return console.log(`the cedarloom command: updated to ${version}`);
  if (/\bETARGET\b/.test(out.stderr)) return warn(`the cedarloom command stays at ${VERSION}: npm does not serve ${PACKAGE}@${version} yet, it does a few minutes after the release; then run: cedarloom update`);
  warn(`the cedarloom command stays at ${VERSION}: npm ${install.join(' ')} failed:\n${out.stderr.split('\n').map(printable).join('\n')}`);
}

// The watcher's state folder, as the watcher finds it: $XDG_STATE_HOME when absolute, else ~/.local/state.
const stateFolder = () => {
  const xdg = process.env['XDG_STATE_HOME'];
  return join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.local', 'state'), 'cedarloom', 'watcher');
};
// A user tool as the watcher's capacity check finds it: a file in PATH's absolute folders.
const onPath = (name: string) => (process.env['PATH'] ?? '').split(delimiter).filter((f) => isAbsolute(f)).map((f) => join(f, name)).find((p) => { try { return statSync(p).isFile(); } catch { return false; } });
// The watcher starts no worker at or below this free disk (DISK_FLOOR in the plugin's watcher/cedarloom.mts).
const DISK_FLOOR = 20 * 2 ** 30;
// The cswap usage states that need a login, as the plugin's watcher/account-usage.mts names them.
const LOGIN_STATES = ['relogin_required', 'no_credentials'];
const versionOf = (text: string) => /(\d+)\.(\d+)\.(\d+)/.exec(text)?.slice(1).map(Number);
const below = (a: number[], b: number[]) => { const i = a.findIndex((n, k) => n !== b[k]); return i >= 0 && (a[i] ?? 0) < (b[i] ?? 0); };
const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;
// A row of the watcher's clean --dry-run: one job folder and what the daily cleanup would do with it.
type CleanRow = { job: string; repo: string | null; pr: number | null; age: number; bytes: number | null; verdict: string; reason: string };
const LIMITS = { timeout: 5_000, killSignal: 'SIGKILL' } as const;
// The worker agents of the plugin's providers/agent/contract.mts (WORKERS); the CLI imports no plugin code.
const WORKER_AGENTS = ['claude', 'codex', 'antigravity'];

type Check = { id: string; status: 'pass' | 'fail' | 'skipped' | 'advice'; text: string; directory?: { source: string | null; installedCommit: string | null; rating: Rating | null } };

// Claude's usage lines through the cswap accounts provider, as the watcher reads them: the plugin's providers/accounts/run.mts
// prints each cswap account's lines, from cswap's settings and the account's own threshold, or why they are unreadable, which holds Claude starts.
async function usageLinesOfAccounts(plugin: Install, line: (id: string, ok: boolean | null, text: string) => Check): Promise<Check> {
  const out = await started(process.execPath, [join(plugin.folder, 'providers', 'accounts', 'run.mts'), 'read', '--provider', 'claude=cswap', 'claude'], { timeout: 30_000, killSignal: 'SIGKILL' });
  let reading: Doc | undefined;
  try { reading = JSON.parse(out.stdout)?.[0]; } catch { /* reported below */ }
  if (!isObject(reading)) return line('usage-lines:claude', false, `claude usage lines not read: the plugin's accounts reader ${out.status === 127 ? out.stderr : `exited with status ${out.status}`}`);
  if (reading['state'] !== 'read' || !Array.isArray(reading['accounts'])) return line('usage-lines:claude', false, `claude usage lines not read: ${printable(String(reading['why']))}${reading['hold'] ? '; the watcher holds Claude starts' : ''}`);
  // Accounts by their lines, as numbers and account numbers only.
  const byLines = new Map<string, string[]>();
  for (const a of reading['accounts'].filter(isObject)) {
    const l = isObject(a['lines']) ? `${Number(a['lines']['fiveHour'])}/${Number(a['lines']['weekly'])}%` : 'none';
    byLines.set(l, [...(byLines.get(l) ?? []), String(Number(a['id']))]);
  }
  return line('usage-lines:claude', true, `claude usage lines (5-hour/weekly) from cswap: ${[...byLines].map(([l, ids]) => `${l} account${ids.length > 1 ? 's' : ''} ${ids.join(', ')}`).join('; ') || 'no accounts'}`);
}

// Runs no model and writes no state but the Directory cache and the day's usage scan (the hooks run on a temporary state folder):
// each check as a line, or all as one JSON document. Its reads run at once; the checks keep their order.
// True when one fails.
async function doctor(json: boolean) {
  const line = (id: string, ok: boolean | null, text: string): Check => ({ id, status: ok === null ? 'skipped' : ok ? 'pass' : 'fail', text });
  const first: Check[] = [];
  let own: Install | undefined;
  try {
    const agent = pluginAgent(), name = PLUGIN_AGENTS[agent].name;
    own = installOf(agent);
    if (!own) first.push(line('plugin', false, `${PLUGIN}@${MARKETPLACE} is not installed in ${name}, the plugin agent: ${PLUGIN_AGENTS[agent].install}`));
    else first.push(line('plugin', own.version === VERSION, `${PLUGIN} ${own.version} in ${name}, the plugin agent${own.version === VERSION ? '' : `, cedarloom is ${VERSION}`}`));
  } catch (e) { first.push(line('plugin', false, (e as Error).message)); }
  // Usage as the watcher reads it: on unless host.json turns usage off. A missing host.json, or one that is no JSON, leaves it on.
  // shortcut: a JSON host.json that the watcher refuses for another key still turns the check off here; validate it as parseHost does if that misleads.
  let usageOff = false;
  try { usageOff = JSON.parse(readFileSync(join(stateFolder(), 'host.json'), 'utf8'))?.usage?.enabled === false; } catch { /* the watcher reads accounts */ }
  const cfgPromise = own ? started(process.execPath, [loaderPath(), '--json'], { timeout: 60_000, killSignal: 'SIGKILL' }) : undefined;

  const login = async () => {
    try { return [line('login', true, `logged in to the repository host as ${await host<string>('repository', 'login', null)}`)]; } catch (e) { return [line('login', false, (e as Error).message)]; }
  };
  const accounts = async () => {
    if (usageOff) return [line('cswap', null, 'usage check off: usage.enabled is false in host.json')];
    if (!own) return [line('cswap', null, 'plugin is not installed')];
    let resolved: Resolved | undefined;
    if (cfgPromise) {
      const cfg = await cfgPromise;
      if (cfg.status === 0) try { resolved = JSON.parse(cfg.stdout) as Resolved; } catch { /* handled below */ }
    }
    const claudeAccount = resolved?.accounts?.['claude'];
    if (claudeAccount?.layer === 'user' && claudeAccount.provider === 'signed-in') return [line('cswap', null, 'accounts.claude is signed-in')];
    const out = await started(process.execPath, [join(own.folder, 'providers', 'accounts', 'run.mts'), 'check', '--provider', 'claude=cswap', 'claude'], { timeout: 15_000, killSignal: 'SIGKILL' });
    let checked: Doc | undefined;
    try { checked = JSON.parse(out.stdout); } catch { /* reported below */ }
    if (!isObject(checked)) return [line('cswap', false, out.status === 127 ? out.stderr : `accounts check exited with status ${out.status}`)];
    if (checked['state'] === 'skipped') return [line('cswap', null, printable(String(checked['text'] ?? 'skipped')))];
    if (checked['state'] !== 'read' || !Array.isArray(checked['accounts'])) return [line('cswap', false, printable(String(checked['text'] ?? 'cswap check failed')))];
    const listed = checked['accounts'].filter(isObject);
    const relogin = listed.filter((a) => LOGIN_STATES.includes(String(a['status']))).map((a) => `account ${Number(a['id'])} needs a login (${String(a['status'])})`);
    return [line('cswap', !relogin.length, relogin.length ? `cswap: ${relogin.join(', ')}` : `cswap: ${listed.length} accounts, none needs a login`)];
  };
  const disk = () => {
    try {
      const d = statfsSync(homedir()), free = d.bavail * d.bsize;
      return [line('disk', free > DISK_FLOOR, `free disk ${gib(free)} in ${homedir()}${free > DISK_FLOOR ? '' : `, at or below the watcher's floor of ${gib(DISK_FLOOR)}: the watcher starts no worker`}`)];
    } catch (e) { return [line('disk', false, `free disk not read: ${(e as Error).message}`)]; }
  };
  const installed = async (plugin: Install): Promise<Check[]> => {
    let min: number[] | undefined;
    try { min = versionOf(String(JSON.parse(readFileSync(join(plugin.folder, '.claude-plugin', 'plugin.json'), 'utf8'))?.engines?.['claude-code'] ?? '')); } catch { /* reported below */ }
    const claude = onPath('claude');
    const [cc, cfg, watching] = await Promise.all([
      claude ? started(claude, ['--version'], LIMITS) : { status: 127, stdout: '', stderr: 'claude is not on the PATH' },
      cfgPromise ?? started(process.execPath, [loaderPath(), '--json'], { timeout: 60_000, killSignal: 'SIGKILL' }),
      watcherAsync('status').then((s) => { const running = s['running'] === true; return line('watcher', running, `watcher ${running ? 'running' : 'not running: cedarloom start'}`); }, (e: unknown) => line('watcher', false, `watcher status not read: ${(e as Error).message}`)),
    ]);
    const have = cc.status === 0 ? versionOf(cc.stdout) : undefined;
    const checks = [
      !min ? line('claude-code', false, `Claude Code minimum not read from ${PLUGIN}'s plugin.json`)
        : !have ? line('claude-code', false, cc.status === 127 ? cc.stderr : `claude --version printed no version (exit status ${cc.status})`)
          : line('claude-code', !below(have, min), `Claude Code ${have.join('.')}${below(have, min) ? `, below the minimum ${min.join('.')}: claude update` : ''}`),
      line('config', cfg.status === 0, cfg.status === 0 ? `user config ${userFile()}` : `user config: ${cfg.stderr}`),
    ];
    if (cfg.status === 0) {
      // The repositories the user config names; the rest of watch.owners need discovery, which the watcher does.
      let doc: { repos?: Doc; notify?: Doc } = {};
      try { doc = JSON.parse(readFileSync(userFile(), 'utf8')); } catch { /* none: the loader accepted that */ }
      checks.push(heartbeat(doc.notify?.['heartbeat'] !== undefined));
      const resolved = JSON.parse(cfg.stdout) as Resolved;
      const repos = [...new Set([...entryNames(resolved), ...Object.keys(doc.repos ?? {})].filter((r) => !r.startsWith('//')))];
      const local = Object.entries(doc.repos ?? {}).filter(([r, entry]) => !r.startsWith('//') && isObject(entry) && entry['providers'] !== undefined).map(([r]) => r);
      const [usage, rulesets, unlisted, hosts] = await Promise.all([usageLines(plugin, resolved), rulesetChecks(repos), unlistedAgents(plugin, resolved), providerChecks(resolved, local)]);
      checks.push(...hosts, ...usage, ...unlisted, ...rulesets);
    }
    return [...checks, watching];
  };
  // notify.heartbeat of the user config, and the watcher's last ping, from heartbeat.json in its state folder.
  const heartbeat = (set: boolean): Check => {
    if (!set) return { id: 'heartbeat', status: 'advice', text: 'notify.heartbeat is not set, so a watcher that stops goes unnoticed: docs/watcher/scheduled.md#heartbeat' };
    let last: unknown;
    try { last = JSON.parse(readFileSync(join(stateFolder(), 'heartbeat.json'), 'utf8')); } catch { /* no ping yet */ }
    if (!isObject(last) || typeof last['at'] !== 'string' || typeof last['sent'] !== 'boolean') return line('heartbeat', null, 'notify.heartbeat is set; the watcher has sent no ping yet');
    return line('heartbeat', last['sent'], `notify.heartbeat: last ping ${last['at']}, ${last['sent'] ? 'sent' : 'not sent: watcher.log says why'}`);
  };
  // The repository and issue providers of the user config, and of each repository whose local config names its own, each marked
  // experimental where it is: no failure, as the owner chose it.
  const providerChecks = async (resolved: Resolved, local: string[]): Promise<Check[]> => {
    const shown = (r: Resolved) => Object.entries(r.providers ?? {}).map(([c, name]) => `${c} ${name}${r.experimental?.includes(c) ? ' (experimental)' : ''}`).join(', ');
    if (!isObject(resolved.providers)) return [line('providers', false, `providers not read: the installed plugin's loader prints none; update it to ${VERSION}: cedarloom update`)];
    // The user and local layers alone: providers is a key no project config sets.
    let each: Map<string, Resolved | Error>;
    try { each = local.length ? await configsOf(new Map(local.map((repo) => [repo, null]))) : new Map(); } catch (e) { each = new Map(local.map((repo) => [repo, e as Error])); }
    return [line('providers', true, `providers: ${shown(resolved)}`), ...[...each].map(([repo, cfg]) => (cfg instanceof Error ? line(`providers:${repo}`, false, `${repo}: providers not read: ${cfg.message.split('\n')[0]}`) : line(`providers:${repo}`, true, `${repo}: providers ${shown(cfg)}`)))];
  };
  const usageLines = async (plugin: Install, resolved: Resolved): Promise<Check[]> => {
    if (usageOff) return [line('usage-lines', null, 'usage lines unused: usage.enabled is false in host.json')];
    // A plugin older than this command prints no usage lines.
    if (!isObject(resolved.usage?.lines)) return [line('usage-lines', false, `usage lines not read: the installed plugin's loader prints none; update it to ${VERSION}: cedarloom update`)];
    return Promise.all(Object.entries(resolved.usage.lines).map(async ([agent, l]) => (agent === 'claude' && resolved.accounts?.[agent]?.provider === 'cswap' ? usageLinesOfAccounts(plugin, line)
      : line(`usage-lines:${agent}`, true, `${agent} usage lines (5-hour/weekly) from ${l.layer === 'user' ? 'the user config' : 'the default'}: ${l.fiveHour}/${l.weekly}%`))));
  };
  // A worker agent signed in here (an active account read ok by the plugin's accounts reader) but not in the user config's agents,
  // where no graded role runs.
  const unlistedAgents = async (plugin: Install, resolved: Resolved): Promise<Check[]> => {
    // A plugin older than this command prints no agents; the plugin check names the update.
    if (usageOff || !Array.isArray(resolved.agents)) return [];
    const missing = WORKER_AGENTS.filter((a) => !resolved.agents.includes(a));
    if (!missing.length) return [];
    const flags = missing.flatMap((a) => (resolved.accounts?.[a]?.provider ? ['--provider', `${a}=${resolved.accounts[a].provider}`] : []));
    const out = await started(process.execPath, [join(plugin.folder, 'providers', 'accounts', 'run.mts'), 'read', ...flags, ...missing], { timeout: 30_000, killSignal: 'SIGKILL' });
    let read: unknown;
    try { read = JSON.parse(out.stdout); } catch { /* none read: none noted */ }
    const signedIn = (Array.isArray(read) ? read : []).filter((r): r is Doc => isObject(r) && r['state'] === 'read' && Array.isArray(r['accounts'])
      && r['accounts'].some((a) => isObject(a) && a['active'] === true && a['status'] === 'ok')).map((r) => String(r['agent'])).filter((a) => missing.includes(a));
    return signedIn.length ? [{ id: 'agents', status: 'advice', text: `${signedIn.join(', ')} signed in but not in the user config's agents, so no graded role runs there: cedarloom config set agents '${JSON.stringify([...resolved.agents, ...signedIn])}'` }] : [];
  };
  const rulesetChecks = async (repos: string[]): Promise<Check[]> => {
    const read = await hostEach<unknown[]>('repository', 'rulesets', repos.map((repo) => ({ repo, args: [repo] })));
    return repos.map((repo, i): Check => {
      const rulesets = read[i];
      // GitHub Free shows no rulesets of a private repository: it answers 403 with an upgrade message. Nothing the owner fixes.
      if (rulesets instanceof Error && /Upgrade to GitHub .*\(HTTP 403\)/.test(rulesets.message)) return { id: `ruleset:${repo}`, status: 'advice', text: `${repo}: rulesets cannot be read on this GitHub plan` };
      if (!Array.isArray(rulesets)) return line(`ruleset:${repo}`, false, `${repo}: rulesets not read: ${rulesets?.message ?? 'no answer'}`);
      return line(`ruleset:${repo}`, rulesets.length > 0, `${repo}: ${rulesets.length ? `rulesets: ${rulesets.length}` : 'no ruleset: protect the default branch with one that requires the checks'}`);
    });
  };
  // Each agent's hooks: registered and trusted as config compare reads them, and run once with planted input; the agents at once.
  const hooks = async (): Promise<Check[]> => {
    try {
      const { rows, folders } = await compare();
      return await Promise.all((Object.entries(folders) as [AgentName, string][]).map(async ([agent, folder]) => {
        const on = (key: string) => rows.find((r) => r.agent === agent && r.key === `features.${key}`)?.actual === true;
        const off = rows.filter((r) => r.agent === agent && (r.key === 'enabled' || r.key === 'hooks') && r.state !== 'match').map((r) => `${r.key} ${JSON.stringify(r.actual)}: ${r.fix}`);
        let ran: string[];
        try { ran = await hookRuns(agent, folder, on('guard'), on('rules')); } catch (e) { return line(`hooks:${agent}`, false, `${agent} hooks not run: ${(e as Error).message}`); }
        const problems = [...off, ...ran];
        return line(`hooks:${agent}`, !problems.length, `${agent} hooks: ${problems.join('; ') || `each ran${on('guard') ? ', the guard refused a planted merge' : ''}${on('rules') ? ', the startup added the working rules' : ''}`}`);
      }));
    } catch (e) { return [line('hooks', false, `hooks not checked: ${(e as Error).message}`)]; }
  };
  const usage = async () => {
    const scan = await usageScan(own);
    return [...skillFindings(scan), ...memoryFindings(scan)];
  };

  const parts = await Promise.all([login(), accounts(), Promise.resolve(disk()), own ? installed(own) : Promise.resolve([]), hooks(), usage(), directoryFindings()]);
  const checks = [...first, ...parts.flat()];
  if (json) console.log(JSON.stringify({ checks }, null, 2));
  else for (const check of checks) console.log(`${{ pass: 'ok  ', fail: 'FAIL', skipped: 'skip', advice: 'note' }[check.status]} ${check.text}`);
  return checks.some((c) => c.status === 'fail');
}

const entries = (folder: string) => { try { return readdirSync(folder); } catch { return []; } };
const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
// The newest version folder in folder, as Codex's plugin cache holds them.
const newest = (folder: string) => entries(folder).filter((v) => versionOf(v)).sort((a, b) => (below(versionOf(a) ?? [], versionOf(b) ?? []) ? -1 : 1)).at(-1);
const UNUSED_DAYS = 30;
// The name front matter of a skill's or subagent's file, else fallback.
const nameIn = (file: string, fallback: string) => {
  try { return /^name:\s*["']?([^"'\n]+?)["']?\s*$/m.exec(readFileSync(file, 'utf8').split(/^---\s*$/m)[1] ?? '')?.[1] ?? fallback; } catch { return fallback; }
};
// Folders without the ones that are the same folder by real path, as from the home folder.
const distinct = (folders: string[]) => [...new Map(folders.map((f) => [real(f), f])).values()];

// The usage rows of the plugin's usage scan over the last 30 days, else why it did not run. Its rows are kept in usage-scan.json in the
// watcher's state folder with the UTC day and the plugin version, and reused that day by that version.
async function usageScan(plugin: Install | undefined): Promise<Doc[] | string> {
  if (!plugin) return `${PLUGIN}@${MARKETPLACE} is not installed in the plugin agent, and its usage scan with it`;
  const file = join(stateFolder(), 'usage-scan.json');
  const day = new Date().toISOString().slice(0, 10);
  let kept: unknown;
  try { kept = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none yet, or scanned again below */ }
  if (isObject(kept) && kept['day'] === day && kept['version'] === plugin.version && Array.isArray(kept['usage'])) return kept['usage'].filter(isObject);
  const scan = await started(process.execPath, [join(plugin.folder, 'monitor', 'scan.mts'), '--since', `${UNUSED_DAYS}d`, '--json'], { timeout: 120_000, killSignal: 'SIGKILL' });
  let rows: unknown;
  try { rows = JSON.parse(scan.stdout)?.usage; } catch { /* reported below */ }
  if (scan.status !== 0 || !Array.isArray(rows)) return scan.stderr.split('\n')[0] || `the usage scan exited with status ${scan.status}`;
  const usage = rows.filter(isObject);
  // A failed write costs the next doctor a scan, not this one its checks.
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.${process.pid}`, JSON.stringify({ day, version: plugin.version, usage }), { mode: 0o600 });
    renameSync(`${file}.${process.pid}`, file);
  } catch (e) { console.error(`warning: ${file}: not written: ${(e as Error).message}`); }
  return usage;
}

// Claude Code loads the first 200 lines or 25 KB of a project's auto memory MEMORY.md at session start, whichever comes first.
const MEMORY_LINES = 200, MEMORY_BYTES = 25_000;
// Doctor's advice on each project under <config dir>/projects whose memory/MEMORY.md does not fully load, labeled by the repository
// the usage scan gives its folder's sessions, as it maps worktree folders, else by the folder name.
// shortcut: the scan covers 30 days, so a folder without a session in them shows its own name; scan all time if that misleads.
function memoryFindings(scan: Doc[] | string): Check[] {
  const projects = join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'projects');
  // A folder whose sessions name more than one repository, as the home folder can, keeps its own name.
  const repos = new Map<string, Set<string>>();
  for (const r of typeof scan === 'string' ? [] : scan) if (r['agent'] === 'claude' && typeof r['repo'] === 'string') repos.set(String(r['project']), (repos.get(String(r['project'])) ?? new Set()).add(r['repo']));
  return entries(projects).flatMap((folder): Check[] => {
    const file = join(projects, folder, 'memory', 'MEMORY.md');
    let bytes: Buffer;
    try { bytes = readFileSync(file); } catch { return []; }
    const newlines = (b: Buffer) => b.filter((c) => c === 10).length;
    // The end of line 200, else of the file, within 25 KB; a line cut at the byte limit counts as not loaded.
    let end = 0;
    for (let n = 0; n < MEMORY_LINES && end < bytes.length; n++) end = bytes.indexOf(10, end) + 1 || bytes.length;
    const loaded = Math.min(end, MEMORY_BYTES);
    if (loaded >= bytes.length) return [];
    const lines = newlines(bytes) + (bytes.at(-1) === 10 ? 0 : 1);
    const named = repos.get(folder), label = named?.size === 1 ? [...named][0] : folder;
    return [{ id: `memory:${folder}`, status: 'advice', text: `auto memory does not fully load: ${printable(`${label} (${file})`)}: ${lines - newlines(bytes.subarray(0, loaded))} of ${lines} lines (${bytes.length - loaded} of ${bytes.length} bytes) pass Claude Code's limit of ${MEMORY_LINES} lines or 25 KB and do not load at session start` }];
  });
}

// Doctor's advice on the installed skills, plugins, subagents and MCP servers of Claude Code and Codex, each with its evidence:
// loaded twice, stale plugin record, no lock entry, record bloat and, with the plugin's usage scan, unused for 30 days.
function skillFindings(scan: Doc[] | string): Check[] {
  const found: Check[] = [];
  const advise = (id: string, text: string) => found.push({ id, status: 'advice', text });
  const claudeDir = process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude');
  const codex = codexHome();
  const agents = join(homedir(), '.agents');
  const cwd = process.cwd();
  const recordsFile = installedList();
  type PluginRecord = { scope?: string; installPath?: string; projectPath?: string };
  const records = Object.entries((readJson(recordsFile) as { plugins?: Record<string, PluginRecord[]> } | undefined)?.plugins ?? {});

  // A missing list of marketplaces leaves the records unjudged.
  const marketsFile = join(dirname(recordsFile), 'known_marketplaces.json');
  const markets = readJson(marketsFile) as Record<string, { installLocation?: string }> | undefined;
  for (const [id] of markets ? records : []) {
    const at = id.lastIndexOf('@'), name = id.slice(0, at), market = id.slice(at + 1);
    const location = markets?.[market]?.installLocation;
    const catalog = location && join(location, '.claude-plugin', 'marketplace.json');
    const listed = catalog ? (readJson(catalog) as { plugins?: { name?: string }[] } | undefined)?.plugins : undefined;
    if (!location) advise(`skills:stale:${id}`, `stale plugin record: ${id} (marketplace ${market} is not in ${marketsFile})`);
    else if (!existsSync(location)) advise(`skills:stale:${id}`, `stale plugin record: ${id} (marketplace ${market}'s folder ${location} is gone)`);
    else if (Array.isArray(listed) && !listed.some((p) => p.name === name)) advise(`skills:stale:${id}`, `stale plugin record: ${id} (${catalog} does not list ${name})`);
  }

  for (const [id, list] of records) {
    const gone = list.flatMap((r) => ((r.scope === 'local' || r.scope === 'project') && r.projectPath && !existsSync(r.projectPath) ? [dirname(r.projectPath)] : []));
    if (gone.length) advise(`skills:bloat:${id}`, `record bloat: ${id} has ${gone.length} records of project folders that are gone, under ${[...new Set(gone)].slice(0, 3).join(', ')} (${recordsFile})`);
  }

  // The enabled plugins of each agent, as [plugin id, install folder].
  const enabled = Object.assign({}, ...[join(claudeDir, 'settings.json'), join(cwd, '.claude', 'settings.json'), join(cwd, '.claude', 'settings.local.json')].map((f) => (readJson(f) as { enabledPlugins?: Record<string, boolean> } | undefined)?.enabledPlugins ?? {})) as Record<string, boolean>;
  const claudePlugins = records.flatMap(([id, list]): [string, string][] => {
    const record = list.find((r) => r.installPath && (r.scope === 'user' || r.projectPath === cwd));
    return enabled[id] === true && record?.installPath ? [[id, record.installPath]] : [];
  });
  let tables = new Map<string, Record<string, string>>();
  try { tables = tomlTables(readFileSync(join(codex, 'config.toml'), 'utf8')); } catch { /* no config: no plugin */ }
  const codexPlugins = [...tables].flatMap(([header, keys]): [string, string][] => {
    const id = /^plugins\."([^"@]+)@([^"]+)"$/.exec(header);
    const cache = id && join(codex, 'plugins', 'cache', id[2] ?? '', id[1] ?? '');
    const version = cache && keys['enabled'] !== 'false' ? newest(cache) : undefined;
    return cache && version ? [[`${id[1]}@${id[2]}`, join(cache, version)]] : [];
  });
  const byAgent: [string, [string, string][], string[]][] = [
    ['Claude Code', claudePlugins, distinct([join(claudeDir, 'skills'), join(cwd, '.claude', 'skills')])],
    ['Codex', codexPlugins, distinct([join(agents, 'skills'), join(codex, 'skills'), join(cwd, '.agents', 'skills')])],
  ];
  // shortcut: matches skills by folder name only, not by front matter name or SKILL.md text; compare those if a copy goes unseen.
  for (const [agent, plugins, folders] of byAgent) {
    for (const [id, root] of plugins) {
      for (const skill of entries(join(root, 'skills')).filter((f) => existsSync(join(root, 'skills', f, 'SKILL.md')))) {
        for (const folder of folders.filter((f) => existsSync(join(f, skill, 'SKILL.md')))) advise(`skills:twice:${agent}:${id}:${skill}`, `loaded twice: ${skill} in ${agent}, by plugin ${id} (${join(root, 'skills', skill)}) and the folder ${join(folder, skill)}`);
      }
    }
  }

  // Check @cedarloom/skills bundle presence and bundle+individual double-loading on Codex, Antigravity and Copilot CLI.
  let pinFolder: string | undefined;
  try { pinFolder = installOf(pluginAgent())?.folder; } catch { /* invalid pluginAgent */ }
  const skillsPin = readSkillsPin(pinFolder);
  const codexSkills = codexSkillsInstalled(skillsPin, tables);
  if (codexSkills.bundle && codexSkills.individuals.length) {
    advise('skills:double-load:codex', `skills bundle double-load in Codex: ${skillsPin.bundle} and ${codexSkills.individuals.join(', ')} are both installed; remove either the bundle or the individual plugins so each skill loads once`);
  } else if (installOf('codex') && !codexSkills.bundle && !codexSkills.individuals.length) {
    advise('skills:missing-bundle:codex', `skills bundle missing in Codex: run codex plugin marketplace add ${skillsPin.repo}@v${skillsPin.version} && codex plugin add ${skillsPin.bundle}@${skillsPin.marketplace}`);
  }
  const agyListed = agyPlugins();
  const agySkills = agySkillsInstalled(skillsPin, agyListed);
  if (agySkills.bundle && agySkills.individuals.length) {
    advise('skills:double-load:antigravity', `skills bundle double-load in Antigravity: ${skillsPin.bundle} and ${agySkills.individuals.join(', ')} are both installed; remove either the bundle or the individual plugins so each skill loads once`);
  } else if (agyListed.some((p) => p['name'] === PLUGIN) && !agySkills.bundle && !agySkills.individuals.length) {
    advise('skills:missing-bundle:antigravity', `skills bundle missing in Antigravity: run ${agySkillsInstall(`v${skillsPin.version}`, skillsPin.repo)}`);
  }
  const copilotSkills = copilotSkillsInstalled(skillsPin);
  if (copilotSkills.bundle && copilotSkills.individuals.length) {
    advise('skills:double-load:copilot', `skills bundle double-load in Copilot CLI: ${skillsPin.bundle} and ${copilotSkills.individuals.join(', ')} are both installed; remove either the bundle or the individual plugins so each skill loads once`);
  } else if (onPath('copilot') && !copilotSkills.bundle && !copilotSkills.individuals.length) {
    advise('skills:missing-bundle:copilot', `skills bundle missing in Copilot CLI: run copilot plugin marketplace add ${skillsPin.repo} && copilot plugin install ${skillsPin.bundle}@${skillsPin.marketplace}`);
  }

  // A global skill is tracked when the skills CLI's lock file has an entry of its name.
  // shortcut: reads Claude Code's and the skills CLI's global folders, not Codex's own; add it if Codex skills go unseen.
  const lockFile = join(agents, '.skill-lock.json');
  const lock = (readJson(lockFile) as { skills?: Record<string, unknown> } | undefined)?.skills ?? {};
  const seen = new Set<string>();
  for (const folder of [join(agents, 'skills'), join(claudeDir, 'skills')]) {
    for (const name of entries(folder)) {
      const path = join(folder, name), target = real(path);
      if (!existsSync(join(path, 'SKILL.md')) || seen.has(target)) continue;
      seen.add(target);
      if (!Object.hasOwn(lock, name) && !Object.hasOwn(lock, basename(target))) advise(`skills:no-lock:${path}`, `no lock entry: ${name} (${path}${target === path ? '' : ` -> ${target}`}, not in ${lockFile}): nothing updates it`);
    }
  }

  if (typeof scan === 'string') {
    found.push({ id: 'skills:unused', status: 'skipped', text: `use in ${UNUSED_DAYS} days unknown: ${scan}` });
    return found;
  }
  // Uses per kind and name over every agent; an MCP server counts by its tools, mcp__<server>__<tool>, where Claude Code writes each
  // character of the server's name outside A-Za-z0-9_- as _.
  const counted = scan.filter((r) => Number(r['count']) > 0);
  const used = new Set(counted.map((r) => `${String(r['kind'])}\0${String(r['name'])}`));
  const tools = counted.filter((r) => r['kind'] === 'tool').map((r) => String(r['name']));
  const isUsed = (kind: string, names: string[]) => (kind === 'mcp' ? names.some((n) => tools.some((t) => t.startsWith(`mcp__${n.replace(/[^A-Za-z0-9_-]/g, '_')}__`))) : names.some((n) => used.has(`${kind}\0${n}`)));
  const cutoff = Date.now() - UNUSED_DAYS * 86_400_000;
  const old = (file: string) => { try { return statSync(file).mtimeMs < cutoff; } catch { return false; } };
  // Each item as its kind, the names a use may carry (the first one shown), its file and its listing entry. A skill counts by its
  // name front matter and, as a read of its SKILL.md stores it, its folder name.
  const items: [kind: string, names: string[], file: string, entry: string][] = [];
  for (const [, plugins, folders] of byAgent) {
    for (const folder of folders) {
      for (const skill of entries(folder)) {
        const file = join(folder, skill, 'SKILL.md');
        items.push(['skill', [nameIn(file, skill), skill], file, join(folder, skill)]);
      }
    }
    for (const [id, root] of plugins) {
      const name = id.split('@')[0];
      for (const skill of entries(join(root, 'skills'))) {
        const file = join(root, 'skills', skill, 'SKILL.md');
        items.push(['skill', [`${name}:${nameIn(file, skill)}`, skill], file, join(root, 'skills', skill)]);
      }
      // The manifest's agents list, else the agents folder; a listed folder stands for its .md files.
      const listed = (readJson(join(root, '.claude-plugin', 'plugin.json')) as { agents?: string | string[] } | undefined)?.agents;
      const agentFiles = (listed ? [listed].flat().map((p) => join(root, p)) : [join(root, 'agents')])
        .flatMap((p) => p.endsWith('.md') ? [p] : entries(p).filter((f) => f.endsWith('.md')).map((f) => join(p, f)));
      for (const file of agentFiles) items.push(['subagent', [`${name}:${nameIn(file, basename(file, '.md'))}`], file, file]);
    }
  }
  for (const folder of distinct([join(claudeDir, 'agents'), join(cwd, '.claude', 'agents')])) {
    for (const agent of entries(folder).filter((f) => f.endsWith('.md'))) items.push(['subagent', [nameIn(join(folder, agent), agent.slice(0, -3))], join(folder, agent), join(folder, agent)]);
  }
  // shortcut: reads the servers of the repository's .mcp.json only: those in ~/.claude.json have no date of their own to tell a new one.
  const mcpFile = join(cwd, '.mcp.json');
  for (const server of Object.keys((readJson(mcpFile) as { mcpServers?: Doc } | undefined)?.mcpServers ?? {})) items.push(['mcp', [server], mcpFile, `${mcpFile} mcpServers.${server}`]);
  const listed = new Set<string>();
  for (const [kind, names, file, entry] of items) {
    const key = `${kind}\0${names[0]}`;
    if (listed.has(key) || !old(file) || isUsed(kind, names)) continue;
    listed.add(key);
    advise(`skills:unused:${kind}:${names[0]}`, `unused for ${UNUSED_DAYS} days: ${names[0]} (${kind === 'mcp' ? 'MCP server' : kind}, ${entry})`);
  }
  return found;
}

// The CedarLoom Directory's published data: its index, and one record per item doctor matches, each cached for a day. Only
// these public files are requested: nothing local leaves the machine.
const DIRECTORY = 'https://cedarloom.github.io/directory/data/v1/';
const DIRECTORY_ID = /^gh(\.[a-z0-9_-]+)+$/;
const directoryCache = () => {
  const xdg = process.env['XDG_CACHE_HOME'];
  return join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.cache'), 'cedarloom', 'directory');
};
// A file that fails `valid` is never returned or cached: a cached one is fetched again, a fetched one throws, as does a
// download over maxBytes, refused before the rest of its body is read.
async function directoryFile<T>(path: string, maxBytes: number, valid: (doc: unknown) => doc is T): Promise<T> {
  const file = join(directoryCache(), path);
  // One handle for the age and the text, so both are of the same file.
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    if (Date.now() - fstatSync(fd).mtimeMs < 24 * HOUR) {
      const cached = JSON.parse(readFileSync(fd, 'utf8')) as unknown;
      if (valid(cached)) return cached;
    }
  } catch { /* fetched below */ } finally { if (fd !== undefined) closeSync(fd); }
  const res = await fetch(new URL(path, DIRECTORY), { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (res.body) for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error(`${path} is over the ${maxBytes} byte cap`);
    chunks.push(chunk);
  }
  const text = new TextDecoder().decode(Buffer.concat(chunks));
  const doc = JSON.parse(text) as unknown;
  if (!valid(doc)) throw new Error(`${path} is not in the Directory's format`);
  // The cache is best effort: an unwritable one leaves the data read. A rename keeps a concurrent reader off a partial file.
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.${process.pid}`, text);
    renameSync(`${file}.${process.pid}`, file);
  } catch { /* read again next time */ }
  return doc;
}

// A Directory id segment, as the Directory's collector writes it: `_`, `.` and `/` escaped as `_5f`, `_2e` and `_2f`.
const idSegment = (part: string) => part.replace(/[._/]/g, (c) => `_${c.charCodeAt(0).toString(16)}`);
// A relative path without `.` segments and slashes at its ends; '' is the root.
const cleanPath = (path: string) => path.split('/').filter((p) => p && p !== '.').join('/');
// The id gh.<owner>.<repo>[.<path segments>] of a location, path clean.
const locationId = (repo: string, path: string) => `gh.${[...repo.split('/'), ...(path ? path.split('/') : [])].map(idSegment).join('.')}`.toLowerCase();
// A GitHub repository as owner/repo from an owner/repo text or a github.com HTTPS or SSH URL, else undefined.
const githubRepo = (text: unknown) => {
  const repo = typeof text === 'string' ? text.replace(/^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/i, '').replace(/\/$/, '').replace(/\.git$/, '') : '';
  return GITHUB_REPO.test(repo) ? repo : undefined;
};
const SHA = /^[0-9a-f]{40}$/;
// A file that lists installed items: undefined while missing; unreadable or invalid, it throws, so doctor skips the Directory with its name.
const readListing = (file: string): unknown => {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  return undefined;
};

// An installed item: its GitHub location as owner/repo/path and its Directory id, both null where it has none, and the installed
// commit where its agent records one.
type Installed = { kind: 'skill' | 'plugin'; name: string; agent?: string; source: string | null; id: string | null; commit: string | null };

// A plugin of a marketplace, located and identified as the Directory's collector does: by its GitHub location, unless that is the
// marketplace's own or it has none, then by marketplace and name. Unlisted in its catalog or off GitHub, it has no id. A sha of the
// marketplace's clone is the plugin's commit only where the plugin sits in the marketplace's repository.
function pluginItem(agent: string, plugin: string, marketSource: unknown, catalogFile: string | undefined, sha: unknown, shaOfMarket = false): Installed {
  const name = plugin.slice(0, plugin.lastIndexOf('@'));
  const marketRepo = githubRepo(marketSource);
  const listed = catalogFile ? (readListing(catalogFile) as { plugins?: unknown } | undefined)?.plugins : undefined;
  const source = Array.isArray(listed) ? listed.filter(isObject).find((p) => p['name'] === name)?.['source'] : undefined;
  const repo = typeof source === 'string' ? marketRepo : isObject(source) ? githubRepo(source['repo'] ?? source['url']) : undefined;
  const path = cleanPath(typeof source === 'string' ? source : isObject(source) && typeof source['path'] === 'string' ? source['path'] : '');
  const location = repo && locationId(repo, path), own = marketRepo && locationId(marketRepo, '');
  const inMarket = typeof source === 'string' || (!!repo && repo.toLowerCase() === marketRepo?.toLowerCase());
  return {
    kind: 'plugin', name: plugin, agent, source: repo ? (path ? `${repo}/${path}` : repo) : null,
    id: source === undefined ? null : location && location !== own ? location : own ? `${own}._.${idSegment(name).toLowerCase()}` : null,
    commit: typeof sha === 'string' && SHA.test(sha) && (!shaOfMarket || inMarket) ? sha : null,
  };
}

// The third-party skills of the skills CLI's lock file and the plugins of Claude Code and Codex, CedarLoom's own aside.
// shortcut: reads no agent outside a plugin and no Codex catalog but the Claude Code format, as the Directory rates; add them once
// either records a source.
function installedItems(): Installed[] {
  const items: Installed[] = [];
  const own = `${PLUGIN}@${MARKETPLACE}`;
  const lock = readListing(join(homedir(), '.agents', '.skill-lock.json'));
  for (const [name, s] of Object.entries(isObject(lock) && isObject(lock['skills']) ? lock['skills'] : {})) {
    if (!isObject(s) || s['sourceType'] === 'local') continue;
    const repo = s['sourceType'] === 'github' ? githubRepo(s['source']) : undefined;
    const path = typeof s['skillPath'] === 'string' ? cleanPath(dirname(s['skillPath'])) : undefined;
    // The lock keeps the skill folder's tree hash, not a commit.
    items.push({
      kind: 'skill', name, source: repo ? (path ? `${repo}/${path}` : repo) : typeof s['source'] === 'string' ? s['source'] : null,
      id: repo && path !== undefined ? locationId(repo, path) : null, commit: null,
    });
  }
  const recordsFile = installedList();
  const records = readListing(recordsFile), markets = readListing(join(dirname(recordsFile), 'known_marketplaces.json'));
  for (const [plugin, list] of Object.entries(isObject(records) && isObject(records['plugins']) ? records['plugins'] : {})) {
    const installs = Array.isArray(list) ? list.filter(isObject) : [];
    const record = installs.find((r) => r['scope'] === 'user') ?? installs[0];
    if (plugin === own || !plugin.includes('@') || !record) continue;
    const market = isObject(markets) ? markets[plugin.slice(plugin.lastIndexOf('@') + 1)] : undefined;
    const source = isObject(market) && isObject(market['source']) ? market['source']['repo'] ?? market['source']['url'] : undefined;
    const location = isObject(market) && typeof market['installLocation'] === 'string' ? market['installLocation'] : undefined;
    items.push(pluginItem('Claude Code', plugin, source, location && join(location, '.claude-plugin', 'marketplace.json'), record['gitCommitSha']));
  }
  const codex = codexHome();
  let tables = new Map<string, Record<string, string>>();
  try { tables = tomlTables(readFileSync(join(codex, 'config.toml'), 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${join(codex, 'config.toml')}: not read: ${(e as Error).message}`); }
  for (const header of tables.keys()) {
    const plugin = /^plugins\."([^"]+@[^"/]+)"$/.exec(header)?.[1];
    if (!plugin || plugin === own) continue;
    const market = plugin.slice(plugin.lastIndexOf('@') + 1);
    // Codex clones each marketplace there, with the commit it installed from.
    const clone = join(codex, '.tmp', 'marketplaces', market);
    const revision = (readListing(join(clone, '.codex-marketplace-install.json')) as { revision?: unknown } | undefined)?.revision;
    items.push(pluginItem('Codex', plugin, tables.get(`marketplaces.${market}`)?.['source'], join(clone, '.claude-plugin', 'marketplace.json'), revision, true));
  }
  return items;
}

type Rating = { id: string; score: number; flags: string[]; ratedCommit: string | null };
// An item's Directory rating from its index entry and its record. The rated commit is the record's ratedCommit, else, on a record
// from before it, the default branch head the collector read, unless the marketplace pins the item to a commit or ref.
async function ratingOf(kind: string, id: string, entry: Doc): Promise<Rating> {
  if (typeof entry['score'] !== 'number' || !Number.isFinite(entry['score'])) throw new Error('its index entry holds no score');
  const r = await directoryFile(`records/${kind}/${id}.json`, 2 ** 20, (d): d is Doc & { flags: string[] } =>
    isObject(d) && Array.isArray(d['flags']) && d['flags'].every((f) => typeof f === 'string'));
  const head = isObject(r['maintenance']) && (r['pin'] === undefined || r['pin'] === 'marketplace-commit' || r['pin'] === 'none') ? r['maintenance']['headSha'] : undefined;
  const rated = r['ratedCommit'] ?? head;
  return { id, score: entry['score'], flags: r.flags, ratedCommit: typeof rated === 'string' && SHA.test(rated) ? rated : null };
}

// Doctor's advice per installed third-party item: its Directory score and safety flags, a note when the installed commit is not
// the rated one, or that it is unrated. Advice only: a flag fails no check, and a skipped line says what the Directory did not give.
async function directoryFindings(): Promise<Check[]> {
  let items: Installed[], listed: Doc[];
  try {
    items = installedItems();
    if (!items.length) return [];
    const index = await directoryFile('index.json', 32 * 2 ** 20, (d): d is { items: unknown[] } => isObject(d) && Array.isArray(d['items']) && d['items'].some(isObject));
    listed = index.items.filter(isObject);
  } catch (e) {
    return [{ id: 'directory', status: 'skipped', text: printable(`Directory ratings not read: ${(e as Error).message}`) }];
  }
  return Promise.all(items.map(async ({ kind, name, agent, source, id, commit }): Promise<Check> => {
    const check = `directory:${kind}:${agent ? `${agent.toLowerCase().replace(' ', '-')}:` : ''}${name}`;
    const label = `Directory: ${name} (${kind}${agent ? ` in ${agent}` : ''}${source ? `, ${source}` : ''})`;
    const entry = id && DIRECTORY_ID.test(id) ? listed.find((i) => i['kind'] === kind && i['id'] === id) : undefined;
    let rating: Rating | null = null;
    try {
      if (id && entry) rating = await ratingOf(kind, id, entry);
    } catch (e) {
      return { id: check, status: 'skipped', text: printable(`${label}: rating not read: ${(e as Error).message}`), directory: { source, installedCommit: commit, rating: null } };
    }
    const differs = rating?.ratedCommit && commit && rating.ratedCommit !== commit ? `, installed commit ${commit.slice(0, 12)} is not the rated ${rating.ratedCommit.slice(0, 12)}` : '';
    const text = rating ? `score ${rating.score}, ${rating.flags.length ? `flags ${rating.flags.join(', ')}` : 'no flags'}${differs}` : 'unrated';
    return { id: check, status: 'advice', text: printable(`${label}: ${text}`), directory: { source, installedCommit: commit, rating } };
  }));
}

// todo [--json | --script <file>] [--refresh], and the script's own todo --check <kind> [<target>].
function todoArgs(args: string[]): Extract<Command, { name: 'todo' }> {
  const [first, second, third] = args;
  if (first === '--check') {
    if (!second || args.length > 3) throw new Usage('todo [--json | --script <file>] [--refresh]');
    return { name: 'todo', json: false, refresh: false, check: { kind: second, target: third ?? '' } };
  }
  let json = false, refresh = false;
  let script: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json' && !json && script === undefined) json = true;
    else if (args[i] === '--refresh' && !refresh) refresh = true;
    else if (args[i] === '--script' && !json && script === undefined && args[i + 1]) script = resolve(args[++i] ?? '');
    else throw new Usage('todo [--json | --script <file>] [--refresh]');
  }
  return { name: 'todo', json, refresh, ...(script === undefined ? {} : { script }) };
}

// The owner's steps: each kind finds its open steps from live state and checks one again when the script runs it. A kind with a
// command runs in the script after a y/N, one of the merge kind in cedarloom merge instead; one with a page is printed at the script's
// end. A new kind is one entry of TODO_KINDS.
type Step = { kind: string; target: string; reason: string; command?: string[]; page?: string; sensitive?: string[]; unblocks?: number };
type Kind = { id: string; targets: (notRead: (text: string) => void, refresh?: boolean) => Promise<string[]>; open: (target: string) => Promise<string | null>; command?: (target: string) => Promise<string[] | null>; page?: (target: string) => Promise<string | null>; sensitive?: (target: string) => Promise<string[]> };

const warn = (text: string) => { console.error(`warning: ${text}`); process.exitCode = 1; };
// The plugin's scripts run at most 4 at once: each is a Node process.
const scriptGate = gate(4);
function loaded(out: ReturnType<typeof run>) {
  if (out.status !== 0) throw new Error(`user config: ${out.stderr}`);
  return JSON.parse(out.stdout) as Resolved;
}
// The user config as the loader resolves it outside any project folder.
const resolved = () => loaded(run(process.execPath, [loaderPath(), '--json'], { cwd: tmpdir() }));
// resolved, without waiting for the loader, so other reads run meanwhile.
const resolving = async () => loaded(await started(process.execPath, [loaderPath(), '--json'], { cwd: tmpdir(), timeout: 60_000, killSignal: 'SIGKILL' }));
// The config of each repository as the watcher reads it, the user config with the cedarloom.json text of its default branch (null
// where it has none): one loader process for all of them, which reads each agent's model list once. A repository whose config the
// loader refuses gets the refusal.
async function configsOf(files: Map<string, string | null>): Promise<Map<string, Resolved | Error>> {
  const out = await started(process.execPath, [loaderPath(), '--repos'], { cwd: tmpdir(), timeout: 60_000, killSignal: 'SIGKILL', input: JSON.stringify(Object.fromEntries(files)) });
  if (out.status !== 0) throw new Error(`user config: ${out.stderr}`);
  const printed = JSON.parse(out.stdout) as Record<string, Resolved | { error: string }>;
  return new Map([...files.keys()].map((repo) => {
    const cfg = printed[repo];
    return [repo, cfg === undefined ? new Error(`${repo}: no config printed`) : 'error' in cfg ? new Error(`${repo}: ${cfg.error}`) : cfg];
  }));
}
// repo's config of configsOf, or its refusal thrown.
function configIn(configs: Map<string, Resolved | Error>, repo: string): Resolved {
  const own = configs.get(repo) ?? new Error(`${repo}: no config printed`);
  if (own instanceof Error) throw own;
  return own;
}
// The config of one repository (configsOf).
const repoConfigOf = async (repo: string, text: string | null) => configIn(await configsOf(new Map([[repo, text]])), repo);
type WatchEntry = { path?: string; priority?: string; enabled?: boolean };
type Resolved = { agents: string[]; accounts?: Record<string, { provider: string; layer: 'user' | 'default' }>; models?: { build?: { candidates?: { agent: string }[] } }; providers?: Record<string, string>; experimental?: string[]; merge: boolean; sensitivePaths: string[]; ownerAsk: string | null; readyIssues: { enabled: boolean; label: string }; session: string; maxWorkers: number | 'auto'; usage: { lines: Record<string, { fiveHour: number; weekly: number; layer: 'user' | 'default' }> }; watch: { owners: Record<string, { priority?: string; enabled?: boolean; repos: Record<string, WatchEntry> }>; repos: Record<string, WatchEntry>; paused: string[] } };
// Whether the watcher touches repo, as enabledOf in the plugin's watcher/order.mts decides: its own entry's enabled, else its owner's, else true.
function enabledOf({ watch }: Resolved, repo: string): boolean {
  const owner = Object.entries(watch.owners).find(([login]) => same(login, repo.split('/')[0] ?? ''))?.[1];
  const own = (repos: Record<string, WatchEntry> | undefined) => Object.entries(repos ?? {}).find(([k]) => same(k, repo))?.[1]?.enabled;
  return own(owner?.repos) ?? own(watch.repos) ?? owner?.enabled ?? true;
}
// The repositories with a watch entry, under their owner or in watch.repos, that are switched on.
const entryNames = (cfg: Resolved) => [...Object.values(cfg.watch.owners).flatMap((o) => Object.keys(o.repos)), ...Object.keys(cfg.watch.repos)].filter((r) => enabledOf(cfg, r));

const PUSH = ['ADMIN', 'MAINTAIN', 'WRITE'];
// Whether the watcher polls r: a repository with a watch entry, else one of a watch.owners login it would list (watchable in the
// plugin's watcher/watch.mts): not archived or a fork, one it can push to, switched on.
const watched = (cfg: Resolved, r: Listed) => entryNames(cfg).some((k) => same(k, r.nameWithOwner))
  || (Object.keys(cfg.watch.owners).some((o) => same(o, r.nameWithOwner.split('/')[0] ?? '')) && !r.isArchived && !r.isFork
    && PUSH.includes(r.viewerPermission ?? '') && enabledOf(cfg, r.nameWithOwner));
// The watched repositories: those with a watch entry, and each switched-on watch.owners login's own ones, not archived or forks, that
// it can push to; of them those switched on. When polled holds a fresh discovery entry in pulls.json for a switched-on owner, all of
// that owner's entries in pulls.json stand for its listing without calling the host, so any stale repository among them still reads live.
async function watchedRepos(cfg: Resolved, polled?: PolledPulls | null): Promise<string[]> {
  const { watch } = cfg;
  const all = new Map<string, string>();
  const owners = Object.keys(watch.owners).filter((o) => watch.owners[o]?.enabled !== false);
  const uncached: string[] = [];
  const cachedByOwner = new Map<string, string[]>();
  for (const owner of owners) {
    if (polled?.owners.has(owner.toLowerCase())) cachedByOwner.set(owner, polled.known.filter((r) => same(r.split('/')[0] ?? '', owner) && enabledOf(cfg, r)));
    else uncached.push(owner);
  }
  // Each uncached owner's listing at once; one not listed is left out.
  const listed = new Map<string, Listed[]>();
  await Promise.all(uncached.map(async (owner) => {
    try { listed.set(owner, await ownerRepositories(owner)); } catch (e) { warn(`${owner}: repositories not listed: ${(e as Error).message}`); }
  }));
  for (const owner of owners) {
    const fromFile = cachedByOwner.get(owner);
    if (fromFile) {
      for (const repo of fromFile) all.set(repo.toLowerCase(), repo);
      continue;
    }
    for (const r of listed.get(owner) ?? []) {
      if (REPO.test(r.nameWithOwner) && same(r.nameWithOwner.split('/')[0] ?? '', owner) && watched(cfg, r)) all.set(r.nameWithOwner.toLowerCase(), r.nameWithOwner);
    }
  }
  for (const repo of entryNames(cfg)) all.set(repo.toLowerCase(), repo);
  return [...all.values()];
}

// watch list: each watched repository, by name, with whether it is paused and whether the watcher merges there, as mergeOn reads it:
// each default branch's cedarloom.json, read at once, then one loader process for all of them.
async function watchList(json: boolean) {
  const cfg = resolved();
  const names = (await watchedRepos(cfg)).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  // A file not read ends the command.
  const configs = await configsOf(new Map([...await cedarloomFiles(names)].map(([repo, file]) => { if (file instanceof Error) throw file; return [repo, file]; })));
  const repos = names.map((repo) => ({ repo, paused: cfg.watch.paused.some((p) => same(p, repo)), merge: configIn(configs, repo).merge }));
  if (json) {
    // Where the watcher works in each, as its clones command names it.
    const folders = await watcherAsync<Record<string, { clone: string; cloned: boolean }>>('clones', JSON.stringify(names));
    return console.log(JSON.stringify({ repos: repos.map((r) => ({ ...r, ...folders[r.repo] })) }, null, 2));
  }
  const width = Math.max(0, ...repos.map((r) => r.repo.length));
  for (const r of repos) console.log(`${r.repo.padEnd(width)}  merge ${r.merge ? 'on' : 'off'}${r.paused ? '  paused' : ''}`);
}

// A check of a pull request's head as the repository provider gives it (the plugin's repository contract): workflow null for a commit
// status, conclusion null while pending.
type PrCheck = { name: string; workflow: string | null; state: 'pending' | 'completed'; conclusion: string | null; runId: number | null; startedAt: string; completedAt: string; url: string };
// A pull request as todo reads it: files, the paths of its changed files the read gives, of changedFiles in all.
type Pr = { number: number; url: string; state: string; isDraft: boolean; isCrossRepository: boolean; headRefName: string; baseRefName: string; labels: { name: string }[]; mergeStateStatus: string; reviewDecision: string; checks: PrCheck[]; headRefOid: string; files: { path: string }[]; changedFiles: number };
// A pull request that may be a needs-owner step, or a merge step whatever merge says (ownersMerge): no session on it, and labelled
// needs-owner, or no draft (as mergeable needs) from a fork or release-please.
const isOwnersStep = (pr: Pick<Pr, 'labels' | 'isDraft' | 'isCrossRepository' | 'headRefName'>) =>
  !labelled(pr, 'cl:session') && (labelled(pr, 'needs-owner') || (!pr.isDraft && (pr.isCrossRepository || pr.headRefName.startsWith('release-please--'))));
// Any other pull request without a session and no draft is a merge step only where merge is off.
const isMergeStep = (pr: Pick<Pr, 'labels' | 'isDraft'>) => !labelled(pr, 'cl:session') && !pr.isDraft;
// The watcher's pulls.json: per repository its poll time and config, and per open pull request (owner/repo#n) its listed fields,
// its checks in the plugin's neutral shape and updatedAt. openPrs takes a repository from it while its entry is younger than two polls (6 minutes).
type PolledBucket = { repo: string; polled: string; merge?: boolean; sensitivePaths?: string[]; ownerAsk?: string | null; prs: Pr[] };
type PolledPulls = { owners: Set<string>; fresh: Map<string, PolledBucket>; known: string[] };
const pullsFile = () => join(stateFolder(), 'pulls.json');
const isCheck = (c: unknown): c is PrCheck => isObject(c) && typeof c['name'] === 'string' && (c['workflow'] === null || typeof c['workflow'] === 'string')
  && (c['state'] === 'pending' || c['state'] === 'completed') && (c['conclusion'] === null || typeof c['conclusion'] === 'string')
  && (c['runId'] === null || Number.isInteger(c['runId'])) && typeof c['startedAt'] === 'string' && typeof c['completedAt'] === 'string' && typeof c['url'] === 'string';
const PULLS_TTL = 2 * 3 * 60_000;
function readPolledPulls(): PolledPulls | null {
  let doc: unknown;
  try { doc = JSON.parse(readFileSync(pullsFile(), 'utf8')); } catch { return null; }
  if (!isObject(doc) || !isObject(doc['repos']) || !isObject(doc['pulls'])) return null;
  const now = Date.now();
  const owners = new Set<string>();
  if (isObject(doc['owners'])) {
    for (const [owner, at] of Object.entries(doc['owners'])) {
      if (!LOGIN.test(owner) || typeof at !== 'string') continue;
      const age = now - Date.parse(at);
      if (age >= 0 && age < PULLS_TTL) owners.add(owner.toLowerCase());
    }
  }
  const fresh = new Map<string, PolledBucket>();
  const known: string[] = [];
  for (const [repo, entry] of Object.entries(doc['repos'])) {
    if (!REPO.test(repo) || !isObject(entry) || typeof entry['polled'] !== 'string') continue;
    known.push(repo);
    const age = now - Date.parse(entry['polled']);
    if (!(age >= 0 && age < PULLS_TTL)) continue;
    const bucket: PolledBucket = { repo, polled: entry['polled'], prs: [] };
    if (typeof entry['merge'] === 'boolean') bucket.merge = entry['merge'];
    if (Array.isArray(entry['sensitivePaths']) && entry['sensitivePaths'].every((s) => typeof s === 'string')) bucket.sensitivePaths = entry['sensitivePaths'];
    if (entry['ownerAsk'] === null || typeof entry['ownerAsk'] === 'string') bucket.ownerAsk = entry['ownerAsk'];
    fresh.set(repo.toLowerCase(), bucket);
  }
  const invalid = new Set<string>();
  for (const [k, v] of Object.entries(doc['pulls'])) {
    const m = /^(.+)#(\d+)$/.exec(k);
    if (!m?.[1] || !REPO.test(m[1])) continue;
    const lower = m[1].toLowerCase();
    const bucket = fresh.get(lower);
    if (!bucket || invalid.has(lower)) continue;
    const n = Number(m[2]);
    const validLabels = isObject(v) && Array.isArray(v['labels']) && v['labels'].every((l) => isObject(l) && typeof l['name'] === 'string');
    const validChecks = isObject(v) && Array.isArray(v['checks']) && v['checks'].every(isCheck);
    const validFiles = isObject(v) && (v['files'] === undefined || (Array.isArray(v['files']) && v['files'].every((f) => isObject(f) && typeof f['path'] === 'string')));
    const validChanged = isObject(v) && (v['changedFiles'] === undefined || (typeof v['changedFiles'] === 'number' && v['changedFiles'] >= 0));
    const validReview = isObject(v) && (v['reviewDecision'] === undefined || v['reviewDecision'] === null || typeof v['reviewDecision'] === 'string');
    const validState = isObject(v) && (v['state'] === undefined || typeof v['state'] === 'string');
    if (!isObject(v) || v['number'] !== n || !Number.isInteger(n) || n <= 0 || typeof v['url'] !== 'string' || typeof v['isDraft'] !== 'boolean' || typeof v['isCrossRepository'] !== 'boolean'
      || typeof v['headRefName'] !== 'string' || typeof v['baseRefName'] !== 'string' || typeof v['headRefOid'] !== 'string'
      || typeof v['mergeStateStatus'] !== 'string' || typeof v['updatedAt'] !== 'string' || !validLabels || !validChecks || !validFiles || !validChanged || !validReview || !validState) {
      invalid.add(lower);
      continue;
    }
    const files = (v['files'] as { path: string }[] | undefined) ?? [];
    bucket.prs.push({
      number: n,
      url: v['url'],
      state: (v['state'] as string | undefined) ?? 'OPEN',
      isDraft: v['isDraft'],
      isCrossRepository: v['isCrossRepository'],
      headRefName: v['headRefName'],
      baseRefName: v['baseRefName'],
      labels: v['labels'] as { name: string }[],
      mergeStateStatus: v['mergeStateStatus'],
      reviewDecision: (v['reviewDecision'] as string | null | undefined) ?? '',
      checks: v['checks'] as PrCheck[],
      headRefOid: v['headRefOid'],
      files,
      changedFiles: (v['changedFiles'] as number | undefined) ?? files.length,
    });
  }
  for (const lower of invalid) fresh.delete(lower);
  // A repository with open pull requests must carry its resolved config from the watcher, else read it live so its committed cedarloom.json applies.
  for (const [lower, bucket] of fresh) {
    if (bucket.prs.length && (bucket.merge === undefined || bucket.sensitivePaths === undefined || bucket.ownerAsk === undefined)) fresh.delete(lower);
    else bucket.prs.sort((a, b) => b.number - a.number);
  }
  return { owners, fresh, known };
}
// Pull requests by owner/repo#number: the listing's, read once per run.
const prs = new Map<string, Pr>();
let listedPrs: Promise<string[]> | undefined;
// An open pull request as the repository provider lists it, with its repository's count of open ones.
type OpenRead = { count: number | null; prs: Omit<Pr, 'state' | 'files' | 'changedFiles'>[] | null };
// The open pull requests of the watched repositories that may be an owner's step, newest first, in their order. Without refresh, a
// repository whose entry in the watcher's pulls.json is younger than two polls comes from that file without calling the host; older
// or missing repositories (and all of them with refresh) are read from the host: the newest 100 open pull requests of each, the reads
// at once, then the changed files of those that may be steps and the cedarloom.json of their repositories. A repository whose pull
// requests are not read is left out, and a pull request whose files are not read, each named to notRead. Read once: both kinds that
// list pull requests share it, and a failure reaches each.
const openPrs = (notRead: (text: string) => void, refresh = false) => (listedPrs ??= readOpenPrs(notRead, refresh));
async function readOpenPrs(notRead: (text: string) => void, refresh = false): Promise<string[]> {
  const userCfg = await resolving();
  const cached = refresh ? null : readPolledPulls();
  const repos = await watchedRepos(userCfg, cached);
  const freshRepos: [string, PolledBucket][] = [];
  const staleRepos: string[] = [];
  for (const repo of repos) {
    const bucket = cached?.fresh.get(repo.toLowerCase());
    if (bucket) freshRepos.push([repo, bucket]);
    else staleRepos.push(repo);
  }
  const byRepo = new Map<string, string[]>();
  // Repositories from pulls.json: populate repoConfigs without calling the host, then keep ownersStep and, where merge is off, mergeStep.
  const freshWithSteps = freshRepos.map(([repo, bucket]): [string, PolledBucket, Pr[]] => [repo, bucket, bucket.prs.filter((pr) => isOwnersStep(pr) || isMergeStep(pr))]).filter(([, , list]) => list.length);
  for (const [repo, bucket] of freshWithSteps) {
    repoConfigs.set(repo, Promise.resolve({ ...userCfg, merge: bucket.merge!, sensitivePaths: bucket.sensitivePaths!, ownerAsk: bucket.ownerAsk! }));
  }
  const mergeOff = async (repo: string) => { try { return !(await repoConfig(repo)).merge; } catch { return true; } };
  for (const [repo, bucket, list] of freshWithSteps) {
    const off = !bucket.merge;
    const targets: string[] = [];
    for (const pr of list) {
      if (!isOwnersStep(pr) && !off) continue;
      const target = `${repo}#${pr.number}`;
      prs.set(target, pr);
      targets.push(target);
    }
    byRepo.set(repo, targets);
  }
  if (staleRepos.length) {
    const read = await hostEach<(OpenRead | null)[]>('repository', 'openPullRequests', staleRepos.map((repo) => ({ repo, args: [[{ repo, list: 100 }]] })));
    const possible = staleRepos.flatMap((repo, i): [string, string, Pr][] => {
      const answer = read[i];
      const page = answer instanceof Error ? null : answer?.[0]?.prs;
      if (!page) {
        notRead(`${repo}: pull requests not read: ${answer instanceof Error ? answer.message : 'the host found no such repository'}`);
        return [];
      }
      // shortcut: the newest 100 open pull requests only; read on once a repository has more.
      if ((answer instanceof Error ? 0 : answer?.[0]?.count ?? 0) > 100) warn(`${repo}: only the newest 100 open pull requests are read`);
      return page.filter((pr) => isOwnersStep(pr) || isMergeStep(pr)).map((pr) => [`${repo}#${pr.number}`, repo, { ...pr, state: 'OPEN', files: [], changedFiles: 0 }]);
    });
    const withSteps = [...new Set(possible.map(([, repo]) => repo))];
    const files = await cedarloomFiles(withSteps);
    const configs = configsOf(new Map(withSteps.flatMap((repo) => { const f = files.get(repo); return f instanceof Error ? [] : [[repo, f ?? null] as const]; })));
    for (const repo of withSteps) {
      const file = files.get(repo);
      const cfg = file instanceof Error ? Promise.reject(file) : configs.then((all) => configIn(all, repo));
      // Awaited by the steps that need it; a failure is theirs.
      cfg.catch(() => { /* named by its step */ });
      repoConfigs.set(repo, cfg);
    }
    // A repository whose config is not read keeps its other pull requests too, so each merge step names the failure.
    const off = new Set((await Promise.all(withSteps.map(async (repo) => ((await mergeOff(repo)) ? [repo] : [])))).flat());
    const steps = possible.filter(([, repo, pr]) => isOwnersStep(pr) || off.has(repo));
    const changed = await hostEach<string[]>('repository', 'pullRequestFiles', steps.map(([, repo, pr]) => ({ repo, args: [repo, pr.number] })));
    steps.forEach(([target, repo, pr], i) => {
      const paths = changed[i];
      if (paths instanceof Error || paths === undefined) return notRead(`${target}: changed files not read: ${paths?.message ?? 'no answer'}`);
      prs.set(target, { ...pr, files: paths.map((path) => ({ path })), changedFiles: paths.length });
      byRepo.set(repo, [...(byRepo.get(repo) ?? []), target]);
    });
  }
  return repos.flatMap((repo) => byRepo.get(repo) ?? []);
}
// The head repository of each run, by run id, as run-heads.json in the watcher's state folder keeps it with the time it was read:
// it never changes, so a run is read from the host once, and the file keeps the entries of the last 30 days.
type RunHead = { repo: string; at: string };
const runHeadsFile = () => join(stateFolder(), 'run-heads.json');
const RUN_HEADS_KEPT = 30 * 24 * HOUR;
let runHeads: Map<number, RunHead> | undefined;
// A file that cannot be read or holds no entries is read as empty: a run it lacks is read from the host again.
function knownHeads(): Map<number, RunHead> {
  if (runHeads) return runHeads;
  let doc: unknown = {};
  try { doc = JSON.parse(readFileSync(runHeadsFile(), 'utf8')); } catch { /* none yet, or written again below */ }
  const since = Date.now() - RUN_HEADS_KEPT;
  runHeads = new Map(Object.entries(isObject(doc) ? doc : {}).flatMap(([id, e]): [number, RunHead][] => (
    Number(id) > 0 && isObject(e) && typeof e['repo'] === 'string' && (e['repo'] === '' || REPO.test(e['repo'])) && typeof e['at'] === 'string' && Date.parse(e['at']) > since ? [[Number(id), { repo: e['repo'], at: e['at'] }]] : [])));
  return runHeads;
}
function keepHeads(heads: Map<number, RunHead>) {
  const file = runHeadsFile();
  const own = `${file}.${process.pid}`;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(own, JSON.stringify(Object.fromEntries(heads)));
  renameSync(own, file);
}
// The checks that repo's own CI runs report, as the watcher reads them (ownChecks in the plugin's watcher/merge.mjs): a fork pull
// request's runs at the same commit are left out; a run whose head repository cannot be read counts as pending, and a check that
// names no run stays as reported. The head comes from run-heads.json, else from the host's run; a new one goes into run-heads.json, so
// todo --check reads none again.
const runReads = new Map<number, Promise<string | undefined>>();
async function ownChecks(repo: string, checks: PrCheck[]): Promise<PrCheck[]> {
  const heads = knownHeads();
  // The runs the host is asked for, at once; one read per run, though several pull requests report it.
  const unread = [...new Set(checks.flatMap((c) => (c.workflow && c.runId !== null && !heads.has(c.runId) && !runReads.has(c.runId) ? [c.runId] : [])))];
  const reading = unread.length ? hostEach<string>('repository', 'runHeadRepository', unread.map((id) => ({ repo, args: [repo, id] }))) : null;
  unread.forEach((id, i) => runReads.set(id, reading!.then((all) => { const head = all[i]; return head instanceof Error ? undefined : head; })));
  let added = false;
  const own = await Promise.all(checks.map(async (c): Promise<PrCheck[]> => {
    if (!c.workflow || c.runId === null) return [c];
    const head = heads.get(c.runId)?.repo ?? await runReads.get(c.runId);
    if (head === undefined) return [{ ...c, state: 'pending', conclusion: null }];
    if (!heads.has(c.runId)) {
      heads.set(c.runId, { repo: head, at: new Date().toISOString() });
      added = true;
    }
    return same(head, repo) ? [c] : [];
  }));
  // A failed write costs the next run its reads again, not this one its steps.
  if (added) try { keepHeads(heads); } catch (e) { console.error(`warning: ${runHeadsFile()}: not written: ${(e as Error).message}`); }
  return own.flat();
}
// A pull request as owner/repo#number: the listing's, or the one the script checks, with only its repository's own checks (ownChecks;
// a fork's own runs have the fork as head, so its checks stay). Read once per run: the kinds share it.
const prReads = new Map<string, Promise<[string, number, Pr]>>();
function prOf(target: string): Promise<[string, number, Pr]> {
  let read = prReads.get(target);
  if (!read) prReads.set(target, read = readPr(target));
  return read;
}
async function readPr(target: string): Promise<[string, number, Pr]> {
  const m = /^(.+)#(\d+)$/.exec(target);
  if (!m?.[1] || !REPO.test(m[1])) throw new Usage(`not a pull request as owner/repo#number: ${target}`);
  const repo = m[1], n = Number(m[2]);
  let pr = prs.get(target);
  if (!pr) {
    const [read, checks, paths] = await Promise.all([
      host<Omit<Pr, 'checks' | 'files' | 'changedFiles'>>('repository', 'pullRequest', repo, repo, n),
      host<PrCheck[]>('repository', 'pullRequestChecks', repo, String(n), repo),
      host<string[]>('repository', 'pullRequestFiles', repo, repo, n),
    ]);
    pr = { ...read, checks, files: paths.map((path) => ({ path })), changedFiles: paths.length };
  // The listing gives the first 100 checks only.
  } else if (pr.checks.length >= 100) pr = { ...pr, checks: await host<PrCheck[]>('repository', 'pullRequestChecks', repo, String(n), repo) };
  if (!pr.isCrossRepository) pr = { ...pr, checks: await ownChecks(repo, pr.checks) };
  return [repo, n, pr];
}
const labelled = (pr: Pick<Pr, 'labels'>, name: string) => pr.labels.some((l) => l.name.toLowerCase() === name);
// Green as the watcher reads checks (checkStates in the plugin's watcher/merge.mjs): only the newest run of each check counts, a commit
// status by its name and any other check by its name and workflow, and of runs that started in the same second one that is not green.
const GOOD = ['SUCCESS', 'SKIPPED', 'NEUTRAL'];
function allGreen(checks: PrCheck[]) {
  const startOf = (c: PrCheck) => [c.startedAt, c.completedAt].map(Date.parse).find((at) => at > 0) ?? Infinity;
  const green = (c: PrCheck) => c.state === 'completed' && GOOD.includes(c.conclusion ?? '');
  const newest = new Map<string, PrCheck>();
  for (const c of checks) {
    const key = c.workflow === null ? `status\n${c.name}` : `run\n${c.name}\n${c.workflow}`;
    const kept = newest.get(key);
    if (!kept || startOf(kept) < startOf(c) || (startOf(kept) === startOf(c) && green(kept))) newest.set(key, c);
  }
  return newest.size > 0 && [...newest.values()].every(green);
}
// As the watcher merges: open, no draft, no session on it, every check green (a head with none passes) and the host's merge state CLEAN.
const mergeable = (pr: Pr) => pr.state === 'OPEN' && !pr.isDraft && !labelled(pr, 'cl:session') && pr.mergeStateStatus === 'CLEAN' && (!pr.checks.length || allGreen(pr.checks));
// Why the watcher leaves a mergeable pull request to the owner whatever merge says (skipReason in the plugin's watcher/watch.mts).
const ownersMerge = (pr: Pr) => (labelled(pr, 'needs-owner') ? 'labelled needs-owner' : pr.isCrossRepository ? 'from a fork' : pr.headRefName.startsWith('release-please--') ? 'a release-please pull request' : null);
// The cedarloom.json of each repository's default branch, as the watcher reads it: null where it has none or the repository has no
// commits; an Error where it is not read, or the host gives no whole text of it.
async function cedarloomFiles(repos: string[]): Promise<Map<string, string | null | Error>> {
  const read = await hostEach<{ files: (string | null | false)[] } | null>('repository', 'defaultBranch', repos.map((repo) => ({ repo, args: [repo, ['cedarloom.json']] })));
  return new Map(repos.map((repo, i) => {
    const branch = read[i];
    if (branch instanceof Error || branch === undefined) return [repo, new Error(`${repo}: cedarloom.json not read: ${branch?.message ?? 'no answer'}`)];
    const file = branch?.files[0] ?? null;
    return [repo, file === false ? new Error(`${repo}: cedarloom.json not read: no text file, or one the host cuts`) : file];
  }));
}
// One repository's cedarloom.json (cedarloomFiles), its failure thrown.
async function cedarloomFile(repo: string): Promise<string | null> {
  const file = (await cedarloomFiles([repo])).get(repo) ?? null;
  if (file instanceof Error) throw file;
  return file;
}
// repo's config as the watcher reads it: the user config with the cedarloom.json of the default branch, when there is one. Read once
// per run; openPrs reads those of its repositories together.
const repoConfigs = new Map<string, Promise<Resolved>>();
function repoConfig(repo: string): Promise<Resolved> {
  let cfg = repoConfigs.get(repo);
  if (!cfg) repoConfigs.set(repo, cfg = cedarloomFile(repo).then((file) => repoConfigOf(repo, file)));
  return cfg;
}
const mergeOn = async (repo: string) => (await repoConfig(repo)).merge;
// The changed files that bring a removed needs-owner back: the watcher's merge gate labels a pull request again while it changes one
// (ownerFiles in the plugin's watcher/watch.mts, through its script). null where it never does: no label, from a fork or
// release-please, or merge off.
// shortcut: the changed files by path, and no links of the base followed; read them as the watcher does (the comparison and the base's
// tree) once a missed hold shows.
const heldFiles = new Map<Pr, Promise<string[] | null>>();
function comesBack(repo: string, pr: Pr): Promise<string[] | null> {
  let files = heldFiles.get(pr);
  if (!files) heldFiles.set(pr, files = (async () => {
    if (!labelled(pr, 'needs-owner') || pr.isCrossRepository || pr.headRefName.startsWith('release-please--')) return null;
    const { merge, sensitivePaths, ownerAsk } = await repoConfig(repo);
    return merge ? (pr.files.length ? scriptGate(() => watcherAsync<string[]>('sensitive', JSON.stringify({ files: pr.files.map((f) => f.path), sensitivePaths, ownerAsk: ownerAsk ?? 'strict' }))) : []) : null;
  })());
  return files;
}
// The reason's part for comesBack: at most 3 paths and a count; with none among fewer files than it changes, that the rest is unread.
async function backText(repo: string, pr: Pr): Promise<string> {
  const files = await comesBack(repo, pr);
  if (files === null) return '';
  if (files.length) return `; comes back after removal: changes ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}; merge or close it yourself`;
  return pr.changedFiles > pr.files.length ? `; ${pr.files.length} of its ${pr.changedFiles} changed files read: the label may come back after removal` : '';
}
const UNMERGEABLE: Record<string, string> = { DIRTY: 'a merge conflict', BEHIND: 'behind its base', UNSTABLE: 'a failed check', CLEAN: 'a check not green' };
// Whether a commit of the pull request may have no verified signature, as the watcher reads it (unverified in the plugin's watcher):
// GitHub lists a pull request's first 250 commits only, so a listing of 250 counts too.
async function unverified(repo: string, n: number) {
  const verified = await host<string[]>('repository', 'commitVerifications', repo, repo, n);
  return verified.length >= 250 || verified.includes('false');
}
// What blocks a pull request the host reports BLOCKED: the unmet rules of its base branch, with its unresolved review threads. A
// review the host's review decision misses counts, whichever rule asks for it; names from the host are made printable.
async function blocker(repo: string, n: number, pr: Pr): Promise<string> {
  const [threads, rules, types] = await Promise.all([
    host<unknown[]>('repository', 'unresolvedThreads', repo, repo, n).then((t) => t.length),
    host<{ approvals: number; threadResolution: boolean; checks: string[] }>('repository', 'pullRequestRules', repo, repo, pr.baseRefName),
    host<string[]>('repository', 'ruleTypes', repo, repo, pr.baseRefName),
  ]);
  const notGreen = rules.checks.filter((name) => !allGreen(pr.checks.filter((c) => c.name === name)));
  const unsigned = types.includes('required_signatures') && await unverified(repo, n);
  const unmet = [
    ...(threads && rules.threadResolution ? [`${threads} unresolved review thread(s); the rules require thread resolution`] : []),
    ...(['REVIEW_REQUIRED', 'CHANGES_REQUESTED'].includes(pr.reviewDecision) ? [`${pr.reviewDecision === 'CHANGES_REQUESTED' ? 'changes requested' : 'a required review missing'}${rules.approvals ? `; the rules require ${rules.approvals} approving review(s)` : ''}`] : []),
    ...(notGreen.length ? [`${notGreen.join(', ')} not green; the rules require these checks`] : []),
    ...(unsigned ? ['a commit without a verified signature; the rules require signed commits'] : []),
  ];
  return printable(`blocked: ${unmet.length ? unmet.join('; ') : `none of the ${pr.baseRefName} rules todo reads (thread resolution, reviews, checks, signed commits; not classic branch protection), ${threads} unresolved review thread(s)`}`);
}
// A read that fails (a plan without rulesets, say) keeps the step, with what was not read.
async function blocked(repo: string, n: number, pr: Pr): Promise<string> {
  try { return await blocker(repo, n, pr); } catch (e) { return printable(`blocked, its rules or review threads not read: ${(e as Error).message}`); }
}
// The tag of the newest CedarLoom release, from GitHub's REST API without a login, as the plugin is released there whatever host the
// user's repositories are on: within limit ms, a failure thrown.
async function releasedTag(limit: number): Promise<string> {
  const answer = await fetch(`https://api.github.com/repos/${REPO_SOURCE}/releases/latest`, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(limit) });
  if (!answer.ok) throw new Error(`the latest release of ${REPO_SOURCE} not read: HTTP ${answer.status}`);
  const tag = ((await answer.json()) as { tag_name?: unknown } | null)?.tag_name;
  if (typeof tag !== 'string') throw new Error(`the latest release of ${REPO_SOURCE} names no tag`);
  return tag;
}

const TODO_KINDS: Kind[] = [
  {
    // The repository host's login, as doctor checks it; the user logs in with the host's own CLI, as the page of the providers says.
    id: 'login', targets: async () => [''],
    open: async () => { try { await host<string>('repository', 'login', null); return null; } catch (e) { return printable((e as Error).message); } },
    page: async () => 'https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/index.md#support',
  },
  {
    // A plugin that is not installed is doctor's.
    id: 'plugin-update', targets: async () => (pluginInstall() ? [''] : []), command: async () => ['cedarloom', 'update'],
    open: async () => {
      const own = pluginInstall();
      const latest = versionOf(await releasedTag(60_000));
      if (!own || !latest) throw new Error(own ? `no version in the latest release tag of ${REPO_SOURCE}` : `${PLUGIN}@${MARKETPLACE} is not installed`);
      const have = versionOf(own.version);
      return !have || below(have, latest) ? `${PLUGIN} ${own.version} is installed, ${latest.join('.')} is released` : null;
    },
  },
  {
    id: 'watcher', targets: async () => (pluginInstall() ? [''] : []), command: async () => ['cedarloom', 'start'],
    open: async () => ((await watcherAsync('status'))['running'] === true ? null : 'the watcher is not running'),
  },
  {
    // A green pull request the watcher leaves to the owner: cedarloom merge merges it, or, labelled needs-owner, the owner by hand.
    id: 'merge', targets: openPrs,
    open: async (t) => {
      const [repo, , pr] = await prOf(t);
      const why = !mergeable(pr) ? null : ownersMerge(pr) ?? ((await mergeOn(repo)) ? null : 'merge is off');
      return why && printable(`${pr.checks.length ? 'green and clean' : 'clean, no checks'}, ${why}${await backText(repo, pr)}: ${pr.url}`);
    },
    sensitive: async (t) => { const [repo, , pr] = await prOf(t); return (await comesBack(repo, pr)) ?? []; },
    command: async (t) => { const [, , pr] = await prOf(t); return labelled(pr, 'needs-owner') ? null : ['cedarloom', 'merge']; },
    page: async (t) => { const [, , pr] = await prOf(t); return labelled(pr, 'needs-owner') ? pr.url : null; },
  },
  {
    id: 'needs-owner', targets: openPrs,
    open: async (t) => {
      const [repo, n, pr] = await prOf(t);
      if (pr.state !== 'OPEN' || !labelled(pr, 'needs-owner') || labelled(pr, 'cl:session') || mergeable(pr)) return null;
      return `labelled needs-owner: ${pr.mergeStateStatus === 'BLOCKED' ? await blocked(repo, n, pr) : UNMERGEABLE[pr.mergeStateStatus] ?? 'not mergeable yet'}${printable(await backText(repo, pr))}`;
    },
    sensitive: async (t) => { const [repo, , pr] = await prOf(t); return (await comesBack(repo, pr)) ?? []; },
    page: async (t) => { const [, , pr] = await prOf(t); return pr.url; },
  },
  {
    // A step the running watcher left to the owner (its note held for the owner), as a failed push-only run on a default branch, with
    // the first page its line links.
    id: 'owner', targets: async () => [...watcherNotes().values()].filter((n) => n.hold === 'owner').map((n) => n.key),
    open: async (t) => { const n = watcherNotes().get(t.toLowerCase()); return n?.hold === 'owner' ? n.text : null; },
    page: async (t) => /https:\/\/[^\s,]+/.exec(watcherNotes().get(t.toLowerCase())?.text ?? '')?.[0] ?? '',
  },
  {
    // An open issue that waits for the owner's answer, with its page; one labelled cl:deferred the owner put off.
    id: 'owner-issue', targets: (notRead) => (listedIssues ??= readOwnerIssues(notRead)),
    open: async (t) => {
      const [, , issue] = await issueOf(t);
      const on = OWNER_ISSUE_LABELS.filter((l) => issue.labels.includes(l));
      return issue.state === 'OPEN' && on.length && !issue.labels.includes('cl:deferred') ? printable(`labelled ${on.join(', ')}: ${issue.title}`) : null;
    },
    page: async (t) => { const [, , issue] = await issueOf(t); return issue.url; },
  },
];

// The labels of an issue that waits for the owner.
const OWNER_ISSUE_LABELS = ['needs-owner', 'cl:needs-human'];
type Issue = { title: string; state: string; labels: string[]; url: string };
type ListedIssue = { number: number; title: string; state: string; url: string; labels: { name: string }[]; createdAt: string };
// Issues by owner/repo#number: the listing's, read once per run.
const issues = new Map<string, Issue>();
let listedIssues: Promise<string[]> | undefined;
// The open issues of the watched repositories labelled with one of OWNER_ISSUE_LABELS, newest first, in the repositories' order: one
// read per repository and label, the reads at once. A repository not read is named to notRead and left out.
// shortcut: the newest 100 issues of a repository with each label; page when one holds more.
async function readOwnerIssues(notRead: (text: string) => void): Promise<string[]> {
  const repos = await watchedRepos(await resolving(), readPolledPulls());
  const asks = repos.flatMap((repo) => OWNER_ISSUE_LABELS.map((label) => ({ repo, args: [repo, { state: 'open', label, limit: 100 }] })));
  const read = await hostEach<ListedIssue[]>('issues', 'list', asks);
  return repos.flatMap((repo, r) => {
    const lists = OWNER_ISSUE_LABELS.map((_, l) => read[r * OWNER_ISSUE_LABELS.length + l]);
    const failed = lists.find((list) => list instanceof Error || list === undefined);
    if (failed !== undefined) {
      notRead(`${repo}: owner issues not read: ${(failed as Error | undefined)?.message ?? 'no answer'}`);
      return [];
    }
    const found = new Map((lists as ListedIssue[][]).flat().map((i) => [i.number, i]));
    return [...found.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((i) => {
      const target = `${repo}#${i.number}`;
      issues.set(target, { title: i.title, state: i.state, url: i.url, labels: i.labels.map((l) => l.name.toLowerCase()) });
      return target;
    });
  });
}
// An issue as owner/repo#number: the listing's, or the one the script checks.
async function issueOf(target: string): Promise<[string, number, Issue]> {
  const m = /^(.+)#(\d+)$/.exec(target);
  if (!m?.[1] || !REPO.test(m[1])) throw new Usage(`not an issue as owner/repo#number: ${target}`);
  const repo = m[1], n = Number(m[2]);
  const listed = issues.get(target);
  if (listed) return [repo, n, listed];
  const read = await host<{ title: string; state: string; url: string; labels: { name: string }[] }>('issues', 'read', repo, repo, n);
  return [repo, n, { title: read.title, state: read.state, url: read.url, labels: read.labels.map((l) => l.name.toLowerCase()) }];
}

// Every kind of kinds and target reads at once; the steps keep the order of TODO_KINDS and of each kind's targets.
async function openSteps(notRead = warn, refresh = false, kinds = TODO_KINDS): Promise<Step[]> {
  const found = await Promise.all(kinds.map(async (kind): Promise<Step[]> => {
    let targets: string[];
    try { targets = await kind.targets(notRead, refresh); } catch (e) { notRead(`${kind.id}: not read: ${(e as Error).message}`); return []; }
    const steps = await Promise.all(targets.map(async (target): Promise<Step[]> => {
      try {
        const reason = await kind.open(target);
        if (reason === null) return [];
        const sensitive = (await kind.sensitive?.(target)) ?? [];
        const command = (await kind.command?.(target)) ?? null, page = (await kind.page?.(target)) ?? null;
        return [{ kind: kind.id, target, reason, ...(command ? { command } : {}), ...(page ? { page } : {}), ...(sensitive.length ? { sensitive } : {}) }];
      } catch (e) { notRead(`${kind.id} ${target}: not read: ${(e as Error).message}`); return []; }
    }));
    return steps.flat();
  }));
  return found.flat();
}
// steps with the open issues each one's issue or pull request blocks (unblocks: an issue's own, a pull request's summed over the issues
// it closes), those that unblock the most first; steps without a target (setup) stay ahead, and equal ones keep their order. The reads
// run at once; an item not read is named to notRead and its step counts none.
async function byUnblocked(steps: Step[], notRead: (text: string) => void): Promise<Step[]> {
  const items = new Map<string, { repo: string; n: number; pr: boolean }>();
  for (const s of steps) {
    const m = /^(.+)#(\d+)$/.exec(s.target);
    if (m?.[1] && REPO.test(m[1])) items.set(s.target, { repo: m[1], n: Number(m[2]), pr: s.kind === 'merge' || s.kind === 'needs-owner' });
  }
  const prs = [...items].filter(([, i]) => i.pr);
  const closing = await hostEach<{ repo: string; number: number }[]>('repository', 'closingIssues', prs.map(([, i]) => ({ repo: i.repo, args: [i.repo, i.n] })));
  // Each step's issues: its own, or those its pull request closes.
  const owned = new Map<string, { repo: string; number: number }[]>();
  for (const [target, i] of items) if (!i.pr) owned.set(target, [{ repo: i.repo, number: i.n }]);
  prs.forEach(([target], k) => {
    const found = closing[k];
    if (found instanceof Error || found === undefined) notRead(`${target}: blocked issues not read: ${found?.message ?? 'no answer'}`);
    else owned.set(target, found);
  });
  const asked = [...owned.values()].flat();
  const read = await hostEach<{ state: string }[]>('issues', 'blocking', asked.map((i) => ({ repo: i.repo, args: [i.repo, i.number] })));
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
const forMergeCommand = (s: Step) => s.kind === 'merge' && s.command !== undefined;

const stepLine = (s: Step) => `${s.kind}${s.target ? ` ${s.target}` : ''}: ${s.reason}${s.unblocks ? `; unblocks ${s.unblocks} issue(s)` : ''}${s.command ? ` (run: ${s.command.join(' ')})` : s.page ? ` (by hand: ${s.page})` : ''}`;
const quoted = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

// One bash script: each step checks its state again through todo --check, skips when it is done, asks y/N before it acts and
// reports a failure without stopping the run; the merge steps without needs-owner are left to cedarloom merge, and the steps no script
// can take follow at its end, each checked again the same way.
function script(steps: Step[]): string {
  const self = [process.execPath, realpathSync(process.argv[1] ?? '')].map(quoted).join(' ');
  return [
    '#!/usr/bin/env bash',
    `# The owner's open steps as cedarloom todo found them at ${new Date().toISOString()}. Each step checks its state again first.`,
    'set -u',
    `cedarloom() { ${self} "$@"; }`,
    'failed=0',
    'step() {',
    '  local kind=$1 target=$2 state answer',
    '  shift 2',
    '  if ! state=$(cedarloom todo --check "$kind" ${target:+"$target"}); then echo "FAILED $kind $target: not checked"; failed=1; return; fi',
    '  if [[ $state != open:* ]]; then echo "skip $kind $target: ${state#*: }"; return; fi',
    '  echo "$kind $target: ${state#open: }"',
    '  read -r -p "  run $* ? [y/N] " answer || answer=',
    '  if [[ $answer != [yY] ]]; then echo "  not run"; return; fi',
    '  "$@" || { echo "FAILED $kind $target: exit status $?"; failed=1; }',
    '}',
    ...steps.filter((s) => s.command && !forMergeCommand(s)).map((s) => `step ${[s.kind, s.target, ...(s.command ?? [])].map(quoted).join(' ')}`),
    ...(steps.some(forMergeCommand) ? [`echo ${quoted(`Merge steps: ${steps.filter(forMergeCommand).length}, run cedarloom merge in a terminal`)}`] : []),
    'hand() {',
    '  local kind=$1 target=$2 state',
    '  if ! state=$(cedarloom todo --check "$kind" ${target:+"$target"}); then echo "FAILED $kind $target: not checked"; failed=1; return; fi',
    '  if [[ $state == open:* ]]; then echo "$kind $target: ${state#open: } (by hand: $3)"; fi',
    '}',
    ...(steps.some((s) => s.page) ? ["echo 'Steps no script can take:'"] : []),
    ...steps.filter((s) => !s.command && s.page).map((s) => `hand ${[s.kind, s.target, s.page ?? ''].map(quoted).join(' ')}`),
    'exit $failed',
    '',
  ].join('\n');
}

async function todo(c: Extract<Command, { name: 'todo' }>) {
  if (c.check) {
    const kind = TODO_KINDS.find((k) => k.id === c.check?.kind);
    if (!kind) throw new Usage(`not a step kind: ${c.check.kind}`);
    const reason = await kind.open(c.check.target);
    return console.log(reason === null ? 'done: no longer open' : `open: ${reason}`);
  }
  const steps = await byUnblocked(await openSteps(warn, c.refresh), warn);
  if (c.json) return console.log(JSON.stringify({ steps }, null, 2));
  if (c.script) {
    writeFileSync(c.script, script(steps), { mode: 0o755 });
    return console.log(`written: ${c.script}, ${steps.filter((s) => s.command && !forMergeCommand(s)).length} steps to run, ${steps.filter((s) => !s.command).length} by hand, ${steps.filter(forMergeCommand).length} for cedarloom merge; run it with bash ${c.script}`);
  }
  if (!steps.length) return console.log('no open owner steps');
  for (const s of steps) console.log(stepLine(s));
}

// A merge step of cedarloom merge, with its pull request as listed: head, base, and whether it may change the watcher's own code (a
// file under WATCHER_CODE, or more changed files than the listing read).
export type MergeStep = { target: string; head: string; base: string; watcher: boolean };
// A merge step read again: its head and base, why it is still the owner's merge step (null: no longer one), and whether the host still
// computes its merge state (UNKNOWN), which a merge to its base leaves for a while.
export type Reread = { head: string; base: string; why: string | null; unknown: boolean };
// The watcher's own code: its folder, and the repository and issue providers it reads and merges through.
const WATCHER_CODE = ['plugins/cedarloom/watcher/', 'plugins/cedarloom/providers/repository/', 'plugins/cedarloom/providers/issues/'];
// A merge of the watcher's own code restarts the watcher, so those merge after the others.
const watcherLast = <T extends MergeStep>(steps: T[]): T[] => [...steps.filter((s) => !s.watcher), ...steps.filter((s) => s.watcher)];
// Waits for the host's merge state: at most this many reads again, each after a pause.
const UNKNOWN_READS = 5;
// The merges cedarloom merge makes of listed, the watcher's own code last, for an answer: all, the numbers of steps in that order (1 3),
// or none (empty). Each step is read again first, its merge state up to UNKNOWN_READS times more while the host computes it; a changed head
// or base, a step no longer open, a failed read or merge stops the run, which names the steps not merged. False when it stopped or the answer is none of these.
export async function mergeRun(listed: MergeStep[], answer: string, io: { reread: (target: string) => Promise<Reread>; merge: (step: MergeStep) => Promise<string | null>; say: (line: string) => void; pause: () => Promise<void> }): Promise<boolean> {
  const steps = watcherLast(listed);
  const words = answer.trim().toLowerCase().split(/[\s,]+/).filter(Boolean);
  const numbers = words.map(Number);
  let chosen: MergeStep[];
  if (!words.length || (words.length === 1 && words[0] === 'none')) chosen = [];
  else if (words.length === 1 && words[0] === 'all') chosen = steps;
  else if (numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= steps.length) && new Set(numbers).size === numbers.length) chosen = steps.filter((_, i) => numbers.includes(i + 1));
  else {
    io.say(`not an answer: ${answer.trim()}; nothing merged`);
    return false;
  }
  if (!chosen.length) io.say('nothing merged');
  for (const [i, step] of chosen.entries()) {
    const stop = (why: string) => {
      io.say(`stopped at ${step.target}: ${why}; not merged: ${chosen.slice(i).map((s) => s.target).join(', ')}`);
      return false;
    };
    let now: Reread;
    try {
      now = await io.reread(step.target);
      for (let read = 0; now.unknown && read < UNKNOWN_READS; read += 1) {
        await io.pause();
        now = await io.reread(step.target);
      }
    } catch (e) { return stop(`not read again: ${(e as Error).message}`); }
    if (now.head !== step.head) return stop(`its head is ${now.head} now, not the listed ${step.head}`);
    if (now.base !== step.base) return stop(`its base is ${now.base} now, not the listed ${step.base}`);
    if (now.why === null) return stop(now.unknown ? 'the host still computes its merge state' : 'no longer a merge step of yours');
    let failed: string | null;
    try { failed = await io.merge(step); } catch (e) { failed = (e as Error).message; }
    if (failed !== null) return stop(failed);
    io.say(`merged ${step.target}`);
  }
  return true;
}

// cedarloom merge: in a terminal only, before any read, lists the merge steps without needs-owner, the watcher's own code last, asks
// once which to merge and merges them by mergeRun, each pinned to its listed head.
async function mergeSteps() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.exitCode = 1;
    return console.error('cedarloom merge asks you which to merge; run it in a terminal');
  }
  const kind = TODO_KINDS.find((k) => k.id === 'merge');
  if (!kind) throw new Error('todo has no merge kind');
  const listed: (MergeStep & { reason: string })[] = [];
  for (const s of (await openSteps(warn, true, [kind])).filter(forMergeCommand)) {
    const [, , pr] = await prOf(s.target);
    listed.push({ target: s.target, reason: s.reason, head: pr.headRefOid, base: pr.baseRefName, watcher: pr.changedFiles > pr.files.length || pr.files.some((f) => WATCHER_CODE.some((code) => f.path.startsWith(code))) });
  }
  const steps = watcherLast(listed);
  if (!steps.length) return console.log('no merge steps');
  for (const [i, s] of steps.entries()) console.log(`${i + 1}. ${s.target} ${s.reason}${s.watcher ? ' (the watcher\'s own code: last)' : ''}`);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  let answer: string;
  try { answer = await terminal.question('merge which? all, numbers (1 3), or none: '); } finally { terminal.close(); }
  const done = await mergeRun(steps, answer, {
    reread: async (target) => {
      prs.delete(target);
      prReads.delete(target);
      const [, , pr] = await prOf(target);
      return { head: pr.headRefOid, base: pr.baseRefName, why: labelled(pr, 'needs-owner') ? null : await kind.open(target), unknown: pr.mergeStateStatus === 'UNKNOWN' };
    },
    merge: async (step) => {
      const [repo, n, pr] = await prOf(step.target);
      // A merge call may only turn auto-merge on or queue the pull request, and may fail after the host acted: merged is what the host
      // says after it, either way.
      let failed = '';
      try { await host('repository', 'mergePullRequest', repo, repo, n, step.head); } catch (e) { failed = `merge failed (${(e as Error).message}); `; }
      try {
        const after = await host<{ state: string; autoMerge: boolean }>('repository', 'pullRequest', repo, repo, n);
        if (after.state === 'MERGED') return null;
        if (after.autoMerge) {
          await host('repository', 'disableAutoMerge', repo, repo, n);
          return `${failed}the host turned auto-merge on in place of a merge; turned off again`;
        }
        return `${failed}not merged: it is ${after.state.toLowerCase()}`;
      } catch (e) {
        // Not read, or auto-merge not turned off: once more, so the stop leaves no merge for later.
        try { await host('repository', 'disableAutoMerge', repo, repo, n); } catch { /* none on, or still not reachable */ }
        return `not confirmed merged (${(e as Error).message}); auto-merge may be on: check ${pr.url}`;
      }
    },
    say: (line) => console.log(line),
    pause: () => new Promise((go) => setTimeout(go, 3000)),
  });
  if (!done) process.exitCode = 1;
}

// A note of notes.json, which the watcher writes at its start and after each poll (log in the plugin's watcher/cedarloom.mts): the newest
// line it logged of a key since it started, at any level, with its time, the text after the key and what it says is held (start: a
// start; merges: the merges of a repository whose default branch is red, with its fix; owner: a step it leaves to the owner, as a
// failed push-only run), else null. By key in lower case.
type Note = { at: string; key: string; text: string; hold: 'start' | 'merges' | 'owner' | null };
function watcherNotes(): Map<string, Note> {
  const file = join(stateFolder(), 'notes.json');
  let notes: unknown = [];
  try { notes = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const isNote = (n: unknown) => isObject(n) && typeof n['at'] === 'string' && typeof n['key'] === 'string' && typeof n['text'] === 'string' && [null, 'start', 'merges', 'owner'].includes(n['hold'] as string | null);
  if (!(Array.isArray(notes) && notes.every(isNote))) throw new Error(`${file}: not the watcher's notes; it writes them again after its next poll`);
  return new Map((notes as Note[]).map((n) => [n.key.toLowerCase(), n]));
}
// owner.json, which the watcher writes as it labels a pull request needs-owner (ownerLabel in the plugin's watcher/cedarloom.mts): by
// owner/repo#n in lower case, the line it logged for it and, for a worker it stopped past its usage cap, that cap's metric, else null.
type Owned = { reason: string; cap: string | null };
function ownerReasons(): Map<string, Owned> {
  const file = join(stateFolder(), 'owner.json');
  let owned: unknown = {};
  try { owned = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const entries = isObject(owned) ? Object.entries(owned) : null;
  if (!entries?.every(([, o]) => isObject(o) && typeof o['reason'] === 'string' && (o['cap'] === null || typeof o['cap'] === 'string'))) throw new Error(`${file}: not the watcher's needs-owner reasons`);
  return new Map(entries.map(([k, o]) => [k.toLowerCase(), o as Owned]));
}

const ago = (time: string) => {
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(time)) / 60_000));
  return Number.isNaN(m) ? '?' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
};
// By code points, so no emoji is split; a wide character still counts as one column.
const cut = (text: string, width: number) => (Array.from(text).length <= width ? text : `${Array.from(text).slice(0, Math.max(0, width - 3)).join('')}...`);
const printable = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');
// Rows under their header, each column as wide as its widest cell, with control and bidirectional characters escaped. The flex
// column takes what width leaves it, at least 8, and is cut to it; a last column that is not flex (a URL) follows uncut. A row's
// detail follows it on a line of its own, indented and cut to width.
function table(head: string[], rows: string[][], flex: number, details: string[] = [], width = 80): string {
  const cells = [head, ...rows].map((r) => r.map(printable));
  const widths = head.map((_, i) => Math.max(...cells.map((r) => Array.from(r[i] ?? '').length)));
  const last = head.length - 1;
  const room = width - widths.reduce((sum, w, i) => sum + (i === flex || i === last ? 0 : w + 2), 0) - (flex === last ? 0 : 2);
  widths[flex] = Math.min(widths[flex] ?? 0, Math.max(8, room));
  return cells.map((r, k) => {
    const pad = (c: string, w: number) => `${c}${' '.repeat(Math.max(0, w - Array.from(c).length))}`;
    const line = r.map((c, i) => (i === last && i !== flex ? c : pad(cut(c, widths[i] ?? 0), i === last ? 0 : widths[i] ?? 0))).join('  ').trimEnd();
    const detail = k > 0 && details[k - 1] ? `\n  ${cut(printable(details[k - 1] ?? ''), width - 2)}` : '';
    return line + detail;
  }).join('\n');
}

// The leaves of a JSON value as dotted paths and their text, in its order; null is empty.
const leaves = (v: unknown, path = ''): [string, string][] => (v !== null && typeof v === 'object' && !Array.isArray(v)
  ? Object.entries(v).flatMap(([k, x]) => leaves(x, path ? `${path}.${k}` : k))
  : [[path, v === null ? '' : String(v)]]);
// The kaizen script's JSON as columns: a window's measures one per line, a series one column per period by its start, rows one line per
// job with a column per signal.
function printMeasures(doc: Doc | Doc[], rows: boolean) {
  if (rows && Array.isArray(doc) && !doc.length) return console.log('no jobs');
  const docs = (Array.isArray(doc) ? doc : [doc]).map((d) => new Map(leaves(d)));
  const paths = [...new Set(docs.flatMap((d) => [...d.keys()]))];
  let cells: string[][];
  if (rows) cells = [paths.map((p) => p.toUpperCase()), ...docs.map((d) => paths.map((p) => d.get(p) ?? ''))];
  else if (Array.isArray(doc)) {
    const measures = paths.filter((p) => !p.startsWith('window.'));
    cells = [['MEASURE', ...docs.map((d) => (d.get('window.since') ?? '').slice(0, 16).replace('T', ' '))], ...measures.map((p) => [p, ...docs.map((d) => d.get(p) ?? '')])];
  } else cells = [['MEASURE', 'VALUE'], ...paths.map((p) => [p, docs[0]!.get(p) ?? ''])];
  cells = cells.map((r) => r.map(printable));
  const widths = cells[0]!.map((_, i) => Math.max(...cells.map((r) => Array.from(r[i]!).length)));
  for (const r of cells) console.log(r.map((c, i) => `${c}${' '.repeat(widths[i]! - Array.from(c).length)}`).join('  ').trimEnd());
}

// The score script's report: a table of each scorer's days, then the failed runs with the judge's reason under each.
type TokenTotals = { input: number; output: number; cacheWrite: number; unread: number };
type ScoreReport = {
  window: { since: string; until: string };
  tokens: { judge: TokenTotals; kaizen: TokenTotals };
  scorers: { scorer: string; days: { day: string; graded: number; passed: number }[] }[];
  failed: { at: string; scorer: string; label: string; reason: string; repo: string | null; issue: number | null; pr: number | null; job: string | null }[];
};
function printScores(r: ScoreReport) {
  console.log(`rubric scores from ${r.window.since} to ${r.window.until}${r.scorers.length ? '' : ': none'}`);
  for (const s of r.scorers) console.log(`\n${printable(s.scorer)}\n${table(['DAY', 'GRADED', 'PASSED', 'RATE'], s.days.map((d) => [d.day, String(d.graded), String(d.passed), `${Math.round((d.passed / d.graded) * 100)}%`]), 3)}`);
  const failed = r.failed.map((f) => [f.at.slice(0, 16).replace('T', ' '), f.scorer, f.label, f.repo === null ? 'local session' : `${f.repo}${f.issue === null ? '' : `#${f.issue}`}`]);
  if (failed.length) console.log(`\nFailed (${failed.length})\n${table(['AT', 'SCORER', 'LABEL', 'WHERE'], failed, 3, r.failed.map((f) => f.reason))}`);
  const line = (name: string, t: TokenTotals, unit: string) => `${name} tokens: input ${t.input}, output ${t.output}, cache write ${t.cacheWrite}${t.unread ? `, ${t.unread} ${unit} unread` : ''}`;
  console.log(`\n${line('judge', r.tokens.judge, 'rows')}\n${line('kaizen', r.tokens.kaizen, 'runs')}`);
}

// The improve script's report: the ranked causes with their issues, the rank's reason under each, then the counts.
type Improvements = {
  window: { since: string; until: string };
  causes: { cause: string; score: number; reason: string; issue: { number: number; url: string; state: string } | null }[];
  counts: { open: number; closed: number };
};
function printImprovements(r: Improvements) {
  console.log(`ranked causes from ${r.window.since} to ${r.window.until}${r.causes.length ? '' : ': none'}`);
  const rows = r.causes.map((c) => [String(c.score), c.cause, c.issue?.state ?? '', c.issue?.url ?? '']);
  if (rows.length) console.log(`\n${table(['SCORE', 'CAUSE', 'STATE', 'URL'], rows, 1, r.causes.map((c) => c.reason))}`);
  console.log(`\nissues: ${r.counts.open} open, ${r.counts.closed} closed`);
}

// The follow-up comment the watcher posts and counts (countLine and COUNT in the plugin's watcher/watch.mts).
const FOLLOW_UP = /^CedarLoom follow-up \d+ of \d+\b/;
// The state of a pull request head's checks: none, success (allGreen), failure where a run ended not green, else pending.
// shortcut: an older failed run of a check that runs again reads as failure; pick the newest run of each, as allGreen does, if that misleads.
const checksState = (checks: PrCheck[]) => (!checks.length ? 'none' : allGreen(checks) ? 'success' : checks.some((c) => c.state === 'completed' && !GOOD.includes(c.conclusion ?? '')) ? 'failure' : 'pending');
// A scope's use against its limits after the watcher's last poll (Scope in the plugin's watcher/order.mts): the host has no maxWorkers there.
type Scope = { name: string; maxWorkers?: number; maxOpenPullRequests: number; workers: number; open: number; starting: number };
type Overview = Awaited<ReturnType<typeof overview>>;
// The causes a task waits for, as the plugin's watcher/tasks.mts gives them (docs/monitor.md#task-records).
const CAUSES = ['queue', 'owner', 'ci', 'limit'] as const;
type TaskWaitCause = (typeof CAUSES)[number];

// What the watcher does, from its status, list and log and the host reads, at once: the open and recently merged pull requests of the
// host login in the watched repositories, and the titles of the issues and pull requests its jobs work on. A host read that fails warns
// and leaves its part empty.
async function overview(since: number) {
  const s = watcher('status');
  const cfg = resolved();
  const jobs = inProgress(watcher<Job[]>('list'));
  // Notes or reasons that cannot be read warn and leave those parts empty, as the host reads do theirs.
  let notes = new Map<string, Note>(), owned = new Map<string, Owned>();
  try { notes = watcherNotes(); } catch (e) { warn((e as Error).message); }
  try { owned = ownerReasons(); } catch (e) { warn((e as Error).message); }
  // While the watcher runs, status gives no end: the newest run of status's runs that ended gives it.
  const lastRun = ((s['runs'] as { end: string | null; cause: string | null }[] | undefined) ?? []).findLast((r) => r.end !== null);
  let permissions: string | undefined;
  const probeAgent = cfg.models?.build?.candidates?.find((c) => c.agent !== 'opencode')?.agent ?? 'claude';
  const probed = run(process.execPath, [join(pluginFolder(), 'providers', 'session', 'run.mts'), cfg.session, 'capabilities', '--agent', probeAgent], { timeout: 15_000, killSignal: 'SIGKILL' });
  if (probed.status !== 0) warn(`session provider capabilities not read: ${printable(probed.stderr.split('\n')[0] || `exit status ${probed.status}`)}`);
  else {
    try {
      const caps = JSON.parse(probed.stdout) as { permissionMode?: unknown };
      if (caps.permissionMode === false) permissions = "the provider's app";
    } catch { warn('session provider capabilities not read: invalid JSON'); }
  }
  const health = { running: s['running'] === true, pid: (s['pid'] as number | undefined) ?? null, polled: (s['polled'] as string | null) ?? null, ended: 'ended' in s ? (s['ended'] as string | null) : lastRun ? `${lastRun.end} ended: ${lastRun.cause}` : null, sessionProvider: cfg.session, ...(permissions ? { permissions } : {}), maxWorkers: cfg.maxWorkers, log: String(s['log']) };
  const kindOf = (j: Job) => (j.schedule ? 'scheduled' : j.alerts || j.red ? 'fix' : j.followUp ? 'follow-up' : 'worker');
  // Whole numbers only.
  const numbersOf = (j: Job) => [...(j.issue === undefined ? [] : [j.issue]), ...(j.pr === undefined ? [] : [j.pr])].filter((n) => Number.isInteger(n) && n > 0);

  // The notes that say a start or merges are held, the newest line of each key since the watcher's start; an issue a job works on is
  // no longer held.
  const taken = new Set(jobs.flatMap((j) => numbersOf(j).map((n) => `${j.repo}#${n}`.toLowerCase())));
  const holds = [...notes.values()].filter((l) => (l.hold === 'start' || l.hold === 'merges') && !taken.has(l.key.toLowerCase()));
  // A start order that cannot be read warns and leaves next empty, as the host reads do theirs.
  let order: StartRow[] = [];
  try { order = startOrder(); } catch (e) { warn((e as Error).message); }
  // The hold text of each ready issue and follow-up the last poll held, from the start order: while a hold keeps its reason class, the
  // log holds its changed text at level debug only. Only these starts log under owner/repo#number; an alert's number is the alert's.
  const current = new Map(order.flatMap((r) => (r.held !== null && r.number !== null && ['ready', 'follow-up'].includes(r.class) ? [[`${r.repo}#${r.number}`.toLowerCase(), r.held] as const] : [])));
  const itemOf = (key: string) => { const m = /^(\S+)#(\d+)$/.exec(key); return m?.[1] && REPO.test(m[1]) ? { repo: m[1], n: Number(m[2]) } : null; };
  const redRepo = (l: Note) => (l.hold === 'merges' && REPO.test(l.key.split(' ')[0] ?? '') ? l.key.split(' ')[0] : undefined);

  // The items whose titles and states are read, of each repository: its jobs' and held items and, for a red default branch line, that
  // branch's checks now (head); the names come from jobs.json and the log and are checked first.
  const refs = new Map<string, { repo: string; numbers: Set<number>; head: boolean }>();
  const ref = (repo: string) => refs.get(repo.toLowerCase()) ?? refs.set(repo.toLowerCase(), { repo, numbers: new Set(), head: false }).get(repo.toLowerCase())!;
  for (const j of jobs) if (REPO.test(j.repo)) numbersOf(j).forEach((n) => ref(j.repo).numbers.add(n));
  // The ready issues read their state and how many open issues they block.
  let board: ReturnType<typeof readyBoard> = [];
  try { board = readyBoard(); } catch (e) { warn((e as Error).message); }
  for (const b of board) b.issues.forEach((i) => ref(b.repo).numbers.add(i.number));
  for (const l of holds) {
    const item = itemOf(l.key), red = redRepo(l);
    if (item) ref(item.repo).numbers.add(item.n);
    if (red) ref(red).head = true;
  }
  // One cutoff, to the second, for the reads and the filter.
  const from = `${new Date(Date.now() - since).toISOString().slice(0, 19)}Z`;
  type Item = { title: string; state: string };
  type Ref = { repo: string; number: number };
  const items = [...refs.values()].flatMap((r) => [...r.numbers].map((number): Ref => ({ repo: r.repo, number })));
  const readyItems = board.flatMap((b) => b.issues.map((i): Ref => ({ repo: b.repo, number: i.number })));
  const reds = [...refs.values()].filter((r) => r.head).map((r) => r.repo);
  const ask = (list: Ref[]) => list.map((i) => ({ repo: i.repo, args: [i.repo, i.number] }));
  let login = '';
  let repos: string[] = [];
  try { [login, repos] = await Promise.all([host<string>('repository', 'login', null), watchedRepos(cfg, readPolledPulls())]); } catch (e) { warn(`pull requests not read: ${(e as Error).message}`); }
  type OpenPr = { number: number; title: string; url: string; author: { login: string } | null; mergeStateStatus: string; labels: { name: string }[]; checks: PrCheck[] };
  type Merged = { number: number; title: string; url: string; closedAt: string | null };
  const [openRead, mergedRead, itemRead, blockRead, headRead] = await Promise.all([
    hostEach<({ prs: OpenPr[] | null } | null)[]>('repository', 'openPullRequests', login ? repos.map((repo) => ({ repo, args: [[{ repo, list: 100 }]] })) : []),
    // shortcut: the newest 100 merged pull requests of the login in each repository; read on once the watcher merges more within since.
    hostEach<Merged[]>('repository', 'pullRequests', login ? repos.map((repo) => ({ repo, args: [repo, { state: 'merged', author: login, limit: 100 }] })) : []),
    hostEach<Item>('issues', 'read', ask(items)),
    hostEach<{ state: string }[]>('issues', 'blocking', ask(readyItems)),
    hostEach<{ head: { state: string | null } | null } | null>('repository', 'defaultBranch', reds.map((repo) => ({ repo, args: [repo, []] }))),
  ]);
  // A read that failed warns where it leaves a part empty; an item's, a default branch's or its blocked issues' only leaves it unread.
  const value = <T,>(answer: T | Error | undefined, what?: string): T | undefined => {
    if (answer instanceof Error && what) warn(`${what} not read: ${answer.message}`);
    return answer instanceof Error ? undefined : answer;
  };
  const itemOfRef = new Map(items.map((i, k) => [`${i.repo}#${i.number}`.toLowerCase(), value(itemRead[k])]));
  const lookup = (repo: string, n: number) => itemOfRef.get(`${repo}#${n}`.toLowerCase());
  const mine = repos.flatMap((repo, k) => (value(openRead[k], `${repo}: open pull requests`)?.[0]?.prs ?? []).filter((p) => p.author?.login === login).map((p) => ({ repo, p })));
  const comments = await hostEach<{ author: string | null; body: string }[]>('issues', 'comments', mine.map(({ repo, p }) => ({ repo, args: [repo, p.number, false] })));

  const pullRequests = mine.map(({ repo, p }, k) => {
    const reason = p.labels.some((l) => l.name.toLowerCase() === 'needs-owner') ? owned.get(`${repo}#${p.number}`.toLowerCase()) ?? { reason: 'needs-owner, reason not logged', cap: null } : null;
    const read = value(comments[k], `${repo}#${p.number}: comments`);
    return {
      repo, number: p.number, title: p.title, url: p.url,
      checks: checksState(p.checks), mergeState: p.mergeStateStatus.toLowerCase(),
      watcher: current.get(`${repo}#${p.number}`.toLowerCase()) ?? notes.get(`${repo}#${p.number}`.toLowerCase())?.text ?? null,
      // null where the comments were not read.
      followUps: read ? read.filter((c) => c.author === login && FOLLOW_UP.test(c.body)).length : null,
      needsOwner: reason?.reason ?? null,
      // Its needs-owner came from the stop of its worker past its usage cap of metric cap, which `cap` lifts.
      capped: (reason?.cap ?? null) !== null,
      cap: reason?.cap ?? null,
    };
  }).sort((a, b) => a.repo.localeCompare(b.repo) || a.number - b.number);
  const merged = repos.flatMap((repo, k) => (value(mergedRead[k], `${repo}: merged pull requests`) ?? []).filter((p) => p.closedAt !== null && Date.parse(p.closedAt) >= Date.parse(from))
    .map((p) => ({ repo, number: p.number, title: p.title, url: p.url, mergedAt: p.closedAt! }))).sort((a, b) => b.mergedAt.localeCompare(a.mergedAt));
  // The hours per wait cause of the tasks that ended within since, from the plugin's watcher/tasks.mts; tasks it cannot list warn and leave null.
  let waits: Record<TaskWaitCause, number> | null = null;
  const listed = run(process.execPath, [join(pluginFolder(), 'watcher', 'tasks.mts'), '--json', '--since', from], { maxBuffer: 2 ** 30 });
  try {
    if (listed.status !== 0) throw new Error(listed.stderr.split('\n')[0] || `exit status ${listed.status}`);
    const ended = (JSON.parse(listed.stdout) as { end: string | null; waits: Record<TaskWaitCause, number> }[]).filter((t) => t.end !== null);
    waits = Object.fromEntries(CAUSES.map((c) => [c, Math.round(ended.reduce((s, t) => s + t.waits[c], 0) * 100) / 100])) as Record<TaskWaitCause, number>;
  } catch (e) { warn(`task waits not read: ${(e as Error).message}`); }

  const inProgressJobs = jobs.map((j) => ({ kind: kindOf(j), repo: j.repo, numbers: numbersOf(j), titles: numbersOf(j).map((n) => lookup(j.repo, n)?.title ?? ''), ...(j.schedule ? { schedule: j.schedule } : {}), ...(j.alerts ? { alerts: j.alerts } : {}), sessionProvider: j.sessionProvider, branch: j.branch, worktree: j.worktree, started: j.started, status: j.status, job: j.job, metrics: j.metrics, active: j.active, waits: j.waits, lastProgress: j.lastProgress }));
  // Once it was read, a hold on an issue or pull request that is no longer open, or on a default branch no longer red, is over; one
  // not read (deleted or transferred too) keeps its hold.
  const heads = new Map(reds.map((repo, k) => [repo.toLowerCase(), value(headRead[k])]));
  const over = (l: Note) => {
    const item = itemOf(l.key), red = redRepo(l);
    if (item) { const read = lookup(item.repo, item.n); return read !== undefined && read.state !== 'OPEN'; }
    const head = heads.get((red ?? '').toLowerCase());
    return head !== undefined && !['FAILURE', 'ERROR'].includes(head?.head?.state ?? '');
  };
  const held = holds.filter((l) => !over(l)).map((l) => ({ at: l.key, time: l.at, reason: current.get(l.key.toLowerCase()) ?? l.text }));
  // Once it was read, an issue no longer open is no longer ready; blocks, the open issues it blocks: null while not read.
  const blocking = new Map(readyItems.map((i, k) => [`${i.repo}#${i.number}`.toLowerCase(), value(blockRead[k])]));
  const ready = board.map((b) => ({ repo: b.repo, read: b.read, issues: b.issues.flatMap((i) => {
    const found = lookup(b.repo, i.number);
    if (found !== undefined && found.state !== 'OPEN') return [];
    return [{ ...i, blocks: blocking.get(`${b.repo}#${i.number}`.toLowerCase())?.filter((x) => x.state === 'OPEN').length ?? null }];
  }) }));
  return { since: from, health, limits: (s['scopes'] as Scope[] | undefined) ?? [], waits, inProgress: inProgressJobs, pullRequests, merged, held, ready, next: order.slice(0, 10) };
}

function printOverview(o: Overview) {
  const h = o.health;
  console.log(`watcher: ${h.running ? `running, process ${h.pid}` : 'not running'}; last poll ${h.polled ? `${ago(h.polled)} ago (${h.polled})` : 'never'}`);
  console.log(`last end: ${h.ended === null ? 'none logged' : printable(h.ended)}`);
  console.log(`session ${h.sessionProvider}, maxWorkers ${h.maxWorkers}, ${o.inProgress.length} in progress`);
  if (h.permissions) console.log(`permissions: ${h.permissions}`);
  // The tasks ended since o.since, as the merged section's.
  console.log(`ops waits: ${o.waits === null ? 'not read' : CAUSES.map((c) => `${c} ${o.waits![c]}h`).join(', ')}`);
  const section = (title: string, rows: unknown[], text: () => string) => console.log(`\n${title} (${rows.length})${rows.length ? `\n${text()}` : ''}`);
  const limits = o.limits.map((l) => [l.name, `${l.workers}${l.maxWorkers === undefined ? '' : `/${l.maxWorkers}`}`, `${l.open}+${l.starting}/${l.maxOpenPullRequests}`]);
  section('Limits: workers, open pull requests + starting ones', limits, () => table(['SCOPE', 'WORKERS', 'OPEN'], limits, 0));
  const work = o.inProgress.map((j) => [j.kind, j.sessionProvider, ago(j.started), j.status, usage(j), `${j.repo}${j.numbers.map((n) => ` #${n}`).join('')}`]);
  section('In progress', work, () => table(['KIND', 'SESSION', 'AGE', 'STATUS', 'USAGE', 'WHAT'], work, 5, o.inProgress.map((j) => [j.schedule, ...(j.alerts ?? []).map((a) => `alert ${a}`), ...j.titles].filter(Boolean).join('; '))));
  const prs = o.pullRequests.map((p) => [`${p.repo}#${p.number}`, p.checks, p.mergeState, String(p.followUps ?? '?'), p.title, p.url]);
  section('Open pull requests', prs, () => table(['PR', 'CHECKS', 'MERGE', 'FU', 'TITLE', 'URL'], prs, 4, o.pullRequests.map((p) => (p.capped ? `${p.needsOwner}; to go on: cedarloom cap ${p.repo}#${p.number} ${p.cap === 'tokens' ? '<tokens|x2|unlimited>' : '<x2|unlimited>'}` : p.needsOwner ?? p.watcher ?? ''))));
  const merged = o.merged.map((p) => [`${p.repo}#${p.number}`, `${ago(p.mergedAt)} ago`, p.title, p.url]);
  section(`Merged since ${o.since}`, merged, () => table(['PR', 'MERGED', 'TITLE', 'URL'], merged, 2));
  const held = o.held.map((l) => [`${ago(l.time)} ago`, l.at]);
  const ready = o.ready.map((b) => {
    const unread = b.issues.filter((i) => i.blockers === null).length;
    return [b.repo, String(b.issues.length), `${b.issues.filter((i) => i.blockers?.length).length}${unread ? ` (${unread} not read)` : ''}`, `${ago(b.read)} ago`];
  });
  section('Ready issues: ready, blocked by an open issue', ready, () => table(['REPOSITORY', 'READY', 'BLOCKED', 'READ'], ready, 0));
  section('Held starts', held, () => table(['SINCE', 'WHERE'], held, 1, o.held.map((l) => l.reason)));
  section('Next starts, the first 10 of the last poll', o.next, () => startTable(o.next));
}

type AgentName = 'claude-code' | 'codex' | 'antigravity' | 'opencode';
// A row of config compare: CedarLoom's suggested value of an agent's key, the machine's, and for a difference the fix. missing: a
// value is not set or not read (null), or the agent is not installed.
type Row = { agent: AgentName; key: string; suggested: unknown; actual: unknown; state: 'match' | 'differs' | 'missing'; fix?: string };
const compared = (agent: AgentName, key: string, suggested: unknown, actual: unknown, fix: string): Row => {
  const state = suggested === null || actual === null ? 'missing' : JSON.stringify(suggested) === JSON.stringify(actual) ? 'match' : 'differs';
  return { agent, key, suggested, actual, state, ...(state === 'match' ? {} : { fix }) };
};

// A source as owner/repo#branch where it is a GitHub repository, else its URL or path. GitHub names ignore case, so CedarLoom's
// repository keeps its own spelling.
const sourceOf = (url: string | undefined, ref: string | undefined) => {
  if (url === undefined) return null;
  const repo = SOURCE.split('#')[0] ?? '';
  const found = url.replace(/^(https:\/\/|ssh:\/\/git@|git@)github\.com[:/]/i, '').replace(/\/$/, '').replace(/\.git$/, '');
  return `${same(found, repo) ? repo : found}${ref ? `#${ref}` : ''}`;
};

// The tables of a TOML file, each as its header text and its key = value lines.
// shortcut: reads only one-line `key = value` pairs, enough for Codex's plugin and marketplace tables; parse TOML fully if a value spans lines.
function tomlTables(text: string): Map<string, Record<string, string>> {
  const tables = new Map<string, Record<string, string>>();
  let at: Record<string, string> = {};
  for (const line of text.split('\n').map((l) => l.trim())) {
    // An array of tables keeps its keys out of the table before it.
    if (line.startsWith('[[')) at = {};
    const header = /^\[([^[\]]+)\]\s*(#.*)?$/.exec(line)?.[1];
    if (header !== undefined) tables.set(header.trim(), (at = tables.get(header.trim()) ?? {}));
    // A quoted value without its quotes, else the value up to a comment.
    const pair = /^([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#\s]*))/.exec(line);
    if (pair) at[pair[1] ?? ''] = pair[2] ?? pair[3] ?? pair[4] ?? '';
  }
  return tables;
}

const readJson = (file: string): unknown => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };
const versionText = (text: string) => versionOf(text)?.join('.') ?? null;

// Each agent's CedarLoom config beside the suggested one, read only: the plugin's version against the latest release, its source,
// whether it and its hooks are on, the features and each model role as the config loader resolves them for this folder. The release,
// the Codex trust check and the loaders run at once; each installed agent's rows wait for the reads they need.
async function compare(): Promise<{ rows: Row[]; folders: Partial<Record<AgentName, string>> }> {
  const rows: Row[] = [];
  const agentRows: Promise<Row[]>[] = [];
  // Each installed agent's plugin folder, in the order of the agents below.
  const folders: Partial<Record<AgentName, string>> = {};
  const releasing = releasedTag(15_000).then((tag) => {
    const latest = versionText(tag);
    return { latest, versionFix: (fix: string) => (latest === null ? `latest release not read: no version in ${JSON.stringify(tag)}` : fix) };
  }, (e: unknown) => ({ latest: null, versionFix: () => `latest release not read: ${(e as Error).message}` }));
  const absent = (agent: AgentName, fix: string) => rows.push({ agent, key: 'installed', suggested: true, actual: false, state: 'missing', fix });
  const installedAgents: AgentName[] = [];
  const active = pluginAgent();
  // cedarloom update brings every installed host plugin and the command to the npm version.
  const updateFix = () => 'cedarloom update';
  const sourceMatches = (actual: string | null) => actual !== null && (actual === SOURCE || new RegExp(`^${REPO_SOURCE.replace('/', '\\/')}#v\\d+\\.\\d+\\.\\d+$`).test(actual));

  const claudeDir = process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude');
  const own = claudeInstall();
  if (!own) absent('claude-code', PLUGIN_AGENTS.claude.install);
  else {
    installedAgents.push('claude-code');
    folders['claude-code'] = own.folder;
    const settings = readJson(join(claudeDir, 'settings.json')) as { enabledPlugins?: Record<string, boolean>; disableAllHooks?: boolean } | undefined;
    const source = (readJson(join(dirname(installedList()), 'known_marketplaces.json')) as Record<string, { source?: { repo?: string; url?: string; path?: string; ref?: string } }> | undefined)?.[MARKETPLACE]?.source;
    agentRows.push(releasing.then(({ latest, versionFix }) => [
      compared('claude-code', 'installed', true, true, ''),
      compared('claude-code', 'version', latest, own.version, versionFix(updateFix())),
      (() => { const actual = sourceOf(source?.repo ?? source?.url ?? source?.path, source?.ref); return compared('claude-code', 'source', sourceMatches(actual) ? actual : SOURCE, actual, `claude plugin marketplace remove ${MARKETPLACE} && claude plugin marketplace add ${SOURCE} && claude plugin install ${PLUGIN}@${MARKETPLACE}`); })(),
      compared('claude-code', 'enabled', true, settings?.enabledPlugins?.[`${PLUGIN}@${MARKETPLACE}`] ?? null, `claude plugin enable ${PLUGIN}@${MARKETPLACE}`),
      compared('claude-code', 'hooks', true, settings?.disableAllHooks !== true, `set disableAllHooks to false in ${join(claudeDir, 'settings.json')}`),
    ]));
  }

  const cache = codexCache();
  const codexVersion = newest(cache);
  if (!codexVersion) absent('codex', PLUGIN_AGENTS.codex.install);
  else {
    installedAgents.push('codex');
    folders.codex = join(cache, codexVersion);
    const configFile = join(codexHome(), 'config.toml');
    let tables = new Map<string, Record<string, string>>();
    try { tables = tomlTables(readFileSync(configFile, 'utf8')); } catch { /* no config: nothing set */ }
    const market = tables.get(`marketplaces.${MARKETPLACE}`);
    const id = `${PLUGIN}@${MARKETPLACE}`;
    const enabled = tables.get(`plugins."${id}"`)?.['enabled'];
    // The plugin's trust check, run from the plugin agent's install, whose watcher runs the session providers, else from Codex's; a reply of
    // another shape reads as not read.
    const checking = started(process.execPath, [join(installOf(active)?.folder ?? folders.codex, 'providers', 'agent', 'codex.mts')], { timeout: 30_000, killSignal: 'SIGKILL' });
    agentRows.push(Promise.all([releasing, checking]).then(([{ latest, versionFix }, check]) => {
      let trust: { trusted?: unknown; fix?: unknown } = {};
      try { trust = JSON.parse(check.stdout) ?? {}; } catch { /* not read */ }
      const read = (trust.trusted === null || typeof trust.trusted === 'boolean') && typeof trust.fix === 'string';
      // Node prints the error after the source line it points at; an install older than the check has no such script.
      const error = check.stderr.split('\n').find((line) => /^\w*Error\b/.test(line)) ?? (check.stderr.split('\n')[0] || `exit ${check.status}`);
      return [
        compared('codex', 'installed', true, true, ''),
        compared('codex', 'version', latest, codexVersion, versionFix(updateFix())),
        (() => { const actual = sourceOf(market?.['source'], market?.['ref']); return compared('codex', 'source', sourceMatches(actual) ? actual : SOURCE, actual, `codex plugin marketplace remove ${MARKETPLACE} && codex plugin marketplace add ${SOURCE.replace('#', '@')} && codex plugin add ${id}`); })(),
        compared('codex', 'enabled', true, enabled === undefined ? null : enabled === 'true', `set enabled = true under [plugins."${id}"] in ${configFile}`),
        compared('codex', 'hooks', true, read ? trust.trusted : null, read ? String(trust.fix) : `Codex hook trust not read: ${/Cannot find module/.test(error) ? 'the plugin install has no trust check: cedarloom update' : error}`),
      ];
    }));
  }

  const agy = agyPlugin();
  if (!agy) absent('antigravity', AGY_INSTALL);
  else {
    installedAgents.push('antigravity');
    if (typeof agy['path'] === 'string' && isAbsolute(agy['path'])) folders.antigravity = agy['path'];
    agentRows.push(releasing.then(({ latest, versionFix }) => [
      compared('antigravity', 'installed', true, true, ''),
      compared('antigravity', 'version', latest, typeof agy['version'] === 'string' ? agy['version'] : null, versionFix(updateFix())),
      compared('antigravity', 'enabled', true, typeof agy['enabled'] === 'boolean' ? agy['enabled'] : null, `agy plugin enable ${PLUGIN}`),
    ]));
  }

  // OpenCode loads the plugin folder its global config's plugins list names, relative to that file; a later "-<id>" entry, or a
  // pattern of it ("-*", "-<prefix>.*"), turns it off and a later "<id>" back on.
  // shortcut: reads opencode.json as plain JSON (no comments, not opencode.jsonc) and IDs only after the folder's entry; parse JSONC if a setup goes unseen.
  const openFile = join(dirname(dirname(userFile())), 'opencode', 'opencode.json');
  const openPlugins = onPath('opencode') ? (readJson(openFile) as { plugins?: unknown } | undefined)?.plugins : undefined;
  const entries = Array.isArray(openPlugins) ? openPlugins : [];
  // A folder entry: a path, a file:// URL, or either as the object form's package; a URL Node cannot convert names no folder.
  const entryFolder = (entry: unknown) => {
    const e = isObject(entry) ? entry['package'] : entry;
    if (typeof e !== 'string' || !/^(\.{0,2}\/|file:\/\/)/.test(e)) return undefined;
    try { return resolve(dirname(openFile), e.startsWith('file://') ? fileURLToPath(e) : e); } catch { return undefined; }
  };
  const at = entries.findIndex((e) => { const f = entryFolder(e); return f !== undefined && (readJson(join(f, 'package.json')) as Doc | undefined)?.['name'] === PLUGIN; });
  const openFolder = entryFolder(entries[at]);
  if (openFolder === undefined) absent('opencode', `git clone --branch stable https://github.com/${SOURCE.split('#')[0]}.git <folder>/cedarloom && node <folder>/cedarloom/plugins/${PLUGIN}/opencode/install.mts, then add "<folder>/cedarloom/plugins/${PLUGIN}" to plugins in ${openFile}`);
  else {
    installedAgents.push('opencode');
    folders.opencode = openFolder;
    const matches = (pattern: string) => pattern === '*' || pattern === PLUGIN || (pattern.endsWith('.*') && PLUGIN.startsWith(pattern.slice(0, -1)));
    let on = true;
    for (const e of entries.slice(at + 1)) if (typeof e === 'string' && entryFolder(e) === undefined && matches(e.replace(/^-/, ''))) on = !e.startsWith('-');
    const version = (readJson(join(openFolder, 'package.json')) as Doc)['version'];
    agentRows.push(releasing.then(({ latest, versionFix }) => [
      compared('opencode', 'installed', true, true, ''),
      compared('opencode', 'version', latest, typeof version === 'string' ? version : null, versionFix(`git -C ${quoted(openFolder)} pull && node ${quoted(join(openFolder, 'opencode', 'install.mts'))}`)),
      compared('opencode', 'enabled', true, on, `add "${PLUGIN}" after the last "-" entry that matches it in plugins in ${openFile}`),
    ]));
  }

  // The folder of the plugin agent's install, else the first agent's, whose config loader resolves the features and model roles.
  const loader = folders[active === 'claude' ? 'claude-code' : active] ?? Object.values(folders)[0];
  const loaderFile = loader && (loaderOf(loader) ?? new Error(`config not read: ${join(loader, 'hooks', 'claude-code.json')} names no config loader`));
  type Resolved = { files: Record<string, string>; grades: Record<string, Record<string, Doc>>; models: Record<'build' | 'light', Doc> & { review: Doc[] }; verifier: Doc; features: Record<string, boolean> };
  const resolved = async (file: string, args: string[], options: SpawnOptions & { input?: string } = {}): Promise<Resolved> => {
    const out = await started(process.execPath, [file, ...args, '--json'], { timeout: 60_000, killSignal: 'SIGKILL', ...options });
    if (out.status !== 0) throw new Error(`config not read: ${out.stderr}`);
    return JSON.parse(out.stdout);
  };
  const empty = typeof loaderFile === 'string' && mkdtempSync(join(tmpdir(), 'cedarloom-'));
  const [installs, loaded] = await Promise.allSettled([
    Promise.all(agentRows),
    loaderFile instanceof Error ? Promise.reject(loaderFile) : loaderFile && empty ? Promise.all([
      resolved(loaderFile, ['--repository', '-'], { cwd: empty, input: '{}', env: { ...process.env, XDG_CONFIG_HOME: empty } }).finally(() => rmSync(empty, { recursive: true, force: true })),
      resolved(loaderFile, [process.cwd()]),
    ]) : undefined,
  ]);
  if (installs.status === 'rejected') throw installs.reason;
  rows.push(...installs.value.flat());
  if (loaded.status === 'rejected') throw loaded.reason;
  if (!loaded.value) return { rows, folders };
  const [suggested, actual] = loaded.value;
  // The fix of a feature goes to the last layer that sets it, which the loader takes: the project config, the user config's
  // repos section (files.local names it as <user config> repos["<owner/repo>"]), else the user config.
  const projectFile = actual.files['project'];
  const localRepo = /repos\[(".*")\]$/.exec(actual.files['local'] ?? '')?.[1];
  const featureFix = (key: string, on: boolean) => {
    const setIn = (doc: unknown) => isObject(doc) && isObject(doc['features']) && typeof doc['features'][key] === 'boolean';
    if (projectFile && setIn(readJson(projectFile))) return `edit features.${key} in ${projectFile}`;
    const repo = localRepo === undefined ? undefined : String(JSON.parse(localRepo));
    const repos = (readJson(userFile()) as { repos?: Doc } | undefined)?.repos;
    if (repo !== undefined && setIn(repos?.[repo])) return `cedarloom config set --scope local features.${key} ${on}`;
    return `cedarloom config set features.${key} ${on}`;
  };
  for (const agent of installedAgents) {
    for (const [key, on] of Object.entries(suggested.features)) rows.push(compared(agent, `features.${key}`, on, actual.features[key] ?? null, featureFix(key, on)));
    // OpenCode's defaults hold no grade row and setup proposes no roles on it, so its roles have no suggestion to compare.
    if (agent === 'opencode') continue;
    // A candidate's model and effort; a graded role's row on the agent, else its first candidate there, else the agent's default, as the
    // loader's session line names build and light; for a graded reviewer, the row on the agent, without the usage room pick.
    const model = (c: Doc | undefined) => (c ? [c['model'], c['effort']].filter(Boolean).join(' ') : 'default');
    const own = agent === 'claude-code' ? 'claude' : agent;
    const pair = (r: Resolved, v: Doc) => model((typeof v['grade'] === 'string' ? r.grades[own]?.[v['grade']] : undefined) ?? (v['candidates'] as Doc[]).find((c) => c['agent'] === own));
    // Each reviewer as its grade and row on the agent, its candidate list in order, or a command by its text.
    const reviewers = (r: Resolved) => r.models.review.map((v) => (v['command'] !== undefined ? `command ${String(v['command'])}` : typeof v['grade'] === 'string' ? `${v['grade']} ${pair(r, v)}` : (v['candidates'] as Doc[]).map((c) => [c['agent'], c['model'], c['effort']].filter(Boolean).join(' ')).join(' or '))).join('; ');
    const verifier = (r: Resolved) => (agent === 'claude-code' ? model(r.verifier) : 'default');
    // A default role differs only by the user config's row of its grade.
    const fix = (role: string, v: Doc | undefined) => {
      const layer = v?.['layer'];
      if (layer === 'user') return `cedarloom config set models.${role} null`;
      if ((layer === 'default' || layer === undefined) && typeof v?.['grade'] === 'string') return `cedarloom config set grades.${own}.${v['grade']} null`;
      return `edit models.${role} in ${actual.files[String(layer)] ?? 'the layer cedarloom config show names'}`;
    };
    for (const role of ['build', 'light'] as const) rows.push(compared(agent, `models.${role}`, pair(suggested, suggested.models[role]), pair(actual, actual.models[role]), fix(role, actual.models[role])));
    rows.push(compared(agent, 'models.review', reviewers(suggested), reviewers(actual), fix('review', actual.models.review.find((r) => r['layer'] !== 'default') ?? actual.models.review[0])));
    rows.push(compared(agent, 'verifier', verifier(suggested), verifier(actual), 'follows models.review: its strongest Claude candidate'));
  }
  const order: AgentName[] = ['claude-code', 'codex', 'antigravity', 'opencode'];
  return { rows: rows.sort((a, b) => order.indexOf(a.agent) - order.indexOf(b.agent)), folders };
}

// The forbidden call doctor plants in the guard's input.
const PLANTED = 'gh pr merge 1 --squash';
type HookEntry = { matcher?: string; hooks?: HookEntry[]; command?: string; args?: string[] };
// The hooks agent runs at a session's startup and before its shell tool, as argvs from the plugin's hook file in folder, with the
// folder each runs in and the shell tool's name.
function hooksOf(agent: AgentName, folder: string): { event: string; argv: string[]; cwd: string; tool: string }[] {
  const program = (name: string) => (isAbsolute(name) ? name : onPath(name) ?? name);
  if (agent === 'opencode') {
    const hooks = (readJson(join(folder, 'opencode', 'plugin.json')) as { hooks?: { SessionStart?: HookEntry[]; PreToolUse?: Record<string, HookEntry[]> } } | undefined)?.hooks;
    const of = (event: string, list: HookEntry[] = []) => list.map(({ args: [script = '', ...rest] = [] }) => ({ event, argv: [program('node'), join(folder, script), ...rest], cwd: process.cwd(), tool: 'shell' }));
    return [...of('SessionStart', hooks?.SessionStart), ...of('PreToolUse', hooks?.PreToolUse?.['shell'])];
  }
  const [file, tool, cwd] = ({ 'claude-code': ['hooks/claude-code.json', 'Bash', process.cwd()], codex: ['hooks/codex.json', 'Bash', process.cwd()], antigravity: ['hooks.json', 'run_command', folder] } as const)[agent];
  const doc = readJson(join(folder, file)) as { hooks?: Record<string, HookEntry[]>; cedarloom?: Record<string, HookEntry[]> } | undefined;
  const events = agent === 'antigravity' ? doc?.cedarloom : doc?.hooks;
  // An entry with args runs without a shell, as Claude Code runs it; a command line runs in the shell, which expands $PLUGIN_ROOT.
  const of = (event: string, name: string) => (events?.[event] ?? []).filter((g) => g.matcher === undefined || new RegExp(`^(?:${g.matcher})$`).test(name)).flatMap((g) => g.hooks ?? [g])
    .map((h) => ({ event, cwd, tool, argv: h.args ? [program(h.command ?? ''), ...h.args.map((a) => a.replaceAll('${CLAUDE_PLUGIN_ROOT}', folder))] : ['/bin/sh', '-c', h.command ?? ''] }));
  return [...of('SessionStart', 'startup'), ...of('PreToolUse', tool)];
}

// Runs each hook of hooksOf once with planted input, as the agent would, in a temporary state and plugin data folder, so no state is
// written. The problems found: no hook in the hook file, a hook that does not start, exits non-zero, prints output that is no JSON
// object or warns that it failed (a stderr line that starts with "cedarloom: ", as a config it cannot load or the Antigravity
// adapter's caught failure), the planted merge let through while the guard is on, and a startup without the working rules while
// they are on. The hooks of one event run at once, as Claude Code runs them, the startup's before the shell tool's.
async function hookRuns(agent: AgentName, folder: string, guard: boolean, rules: boolean): Promise<string[]> {
  const state = mkdtempSync(join(tmpdir(), 'cedarloom-hooks-'));
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, XDG_STATE_HOME: state, CLAUDE_PLUGIN_DATA: state, CLAUDE_PLUGIN_ROOT: folder, PLUGIN_ROOT: folder };
    delete env['CLAUDE_ENV_FILE'];
    const problems: string[] = [];
    let refused = false, context = '';
    const hooks = hooksOf(agent, folder);
    if (!hooks.length) problems.push(`no hook read from the plugin's hook file in ${folder}`);
    const outs: ReturnType<typeof run>[] = [];
    for (const step of ['SessionStart', 'PreToolUse']) {
      await Promise.all(hooks.map(async ({ event, argv: [file = '', ...args], cwd, tool }, i) => {
        if (event !== step) return;
        const input = agent === 'antigravity'
          ? { hookEventName: event, cwd: process.cwd(), ...(event === 'PreToolUse' ? { toolCall: { name: tool, args: { CommandLine: PLANTED } } } : {}) }
          : { hook_event_name: event, session_id: 'cedarloom-doctor', cwd: process.cwd(), ...(event === 'PreToolUse' ? { tool_name: tool, tool_input: { command: PLANTED }, permission_mode: 'default' } : { source: 'startup' }) };
        outs[i] = await started(file, args, { cwd, env, input: JSON.stringify(input), timeout: 30_000, killSignal: 'SIGKILL' });
      }));
    }
    for (const [i, { event, argv: [file = '', ...args] }] of hooks.entries()) {
      const out = outs[i] ?? { status: 1, stdout: '', stderr: `no ${event} hook run` };
      // The hook by its script, the last one its command names (Antigravity's adapter names the script it runs after its own).
      const script = args.join(' ').split(/[\s"]+/).filter((w) => /\.m[jt]s$/.test(w)).at(-1);
      const name = `${event} ${script ? relative(folder, resolve(folder, script.replace('$PLUGIN_ROOT', folder))) : file}`;
      const lines = out.stderr.split('\n').filter(Boolean);
      const warning = lines.find((l) => l.startsWith('cedarloom: '));
      let doc: unknown;
      try { doc = out.stdout.trim() ? JSON.parse(out.stdout) : {}; } catch { /* reported below */ }
      if (out.status !== 0 || !isObject(doc) || warning) {
        const why = out.status !== 0 ? `exited with status ${out.status}: ${warning ?? lines.find((l) => /^\w*Error:/.test(l)) ?? lines[0] ?? ''}` : warning ?? 'printed output that is no JSON object';
        problems.push(`${name} ${printable(why)}`);
        // A warning beside JSON output of a hook that exited 0, as a broken organization rules file gives, still counts what it added.
        if (out.status !== 0 || !isObject(doc)) continue;
      }
      // Claude Code's output shape, else Antigravity's.
      const hook = isObject(doc['hookSpecificOutput']) ? doc['hookSpecificOutput'] : {};
      refused ||= hook['permissionDecision'] === 'deny' || doc['decision'] === 'deny';
      const steps = Array.isArray(doc['injectSteps']) ? doc['injectSteps'] : [];
      context += [hook['additionalContext'], ...steps.map((s) => (isObject(s) && isObject(s['systemMessage']) ? s['systemMessage']['systemMessage'] : undefined))].filter((t) => typeof t === 'string').join('\n');
    }
    if (guard && !refused) problems.push(`the guard let the planted \`${PLANTED}\` through`);
    let wanted: string | undefined;
    try { wanted = readFileSync(join(folder, 'instructions', 'global.md'), 'utf8'); } catch { /* reported below */ }
    const hasRules = wanted !== undefined && (
      context.includes(wanted)
      || (() => {
        const parts = wanted.split(/^## Classify the risk\r?\n[\s\S]*?(?=\r?\n## )/m);
        return parts.length === 2 && context.includes(parts[0]!) && context.includes('## Classify the risk\n') && context.includes(parts[1]!);
      })()
    );
    if (rules && !hasRules) problems.push('the startup added no working rules');
    return problems;
  } finally { rmSync(state, { recursive: true, force: true }); }
}

// Above report.mts's own two calls of 10 minutes each and its GitHub reads of at most 2 minutes, so a stalled scan ends with its message there.
// The output goes straight to this process's own: the report's data runs to megabytes, past any buffer.
const REPORT_LIMITS: SpawnSyncOptions = { timeout: 1_440_000, killSignal: 'SIGKILL', stdio: ['ignore', 'inherit', 'pipe'] };
// The usage table of scan.mts, or with --json the data report.mts prints, with its warnings; a refusal or timeout exits 1.
function usageReport(c: Extract<Command, { name: 'report' }>) {
  const args = [`--since=${c.since}`, ...(c.agent === undefined ? [] : [`--agent=${c.agent}`]), ...(c.project === undefined ? [] : [`--project=${c.project}`]), ...(c.hashProjects ? ['--hash-projects'] : [])];
  const script = c.json ? 'report.mts' : 'scan.mts';
  const out = run(process.execPath, [join(pluginFolder(), 'monitor', script), ...args], REPORT_LIMITS);
  if (out.status !== 0) throw new Error(out.stderr || `${script} failed`);
  if (out.stderr) console.error(out.stderr);
}

type UsageWindow = { pct: number; resetsAt: string | null };
type UsageDoc = { agents: { agent: string; readAt: string; accounts: { account: number; fiveHour: UsageWindow; sevenDay: UsageWindow; lines: { fiveHour: number; weekly: number; from: string } }[] }[] };
// The plugin's watcher/usage-report.mts: its JSON, or one row per account.
function usageCommand(json: boolean) {
  const out = run(process.execPath, [join(pluginFolder(), 'watcher', 'usage-report.mts')]);
  if (out.status !== 0) throw new Error(out.stderr || 'the usage report failed');
  if (json) return process.stdout.write(out.stdout);
  const { agents } = JSON.parse(out.stdout) as UsageDoc;
  if (!agents.length) return console.log('no usage reading kept yet: the watcher keeps one per agent at its capacity check before a start');
  const time = (iso: string | null) => (iso === null ? '-' : `${iso.slice(0, 16).replace('T', ' ')}Z`);
  const rows = agents.flatMap((h) => h.accounts.map((a) => [h.agent, String(a.account), `${Math.round(a.fiveHour.pct)}%`, time(a.fiveHour.resetsAt), `${Math.round(a.sevenDay.pct)}%`, time(a.sevenDay.resetsAt), `${a.lines.fiveHour}/${a.lines.weekly}% ${a.lines.from}`, time(h.readAt)]));
  console.log(table(['AGENT', 'ACCOUNT', '5-HOUR', 'RESET', '7-DAY', 'RESET', 'LINES', 'READ'], rows, 6, [], 120));
}

async function main(c: Command) {
  switch (c.name) {
    case 'help': return console.log(`${USAGE}\n\n${agentLine()}`);
    case 'version': return console.log(VERSION);
    case 'start': return start(c.debug);
    case 'stop': mismatchAllowed = true; return stop();
    case 'status': return status(c.json);
    // Claude Code shows stdout only after exit status 0: a status line that fails says why there instead of going blank.
    case 'statusline': try { return statusLine(); } catch (e) { return console.log(`cedarloom: ${(e as Error).message.split('\n')[0]}`); }
    case 'list': return list(c.json);
    case 'resources': return resources(c.json, c.since);
    case 'cap': return cap(c.task, c.value);
    case 'take': case 'release': return take(c.name, c.task);
    case 'ready': return ready(c.issue);
    case 'answer': return answer(c);
    case 'ready-check': {
      const out = run(process.execPath, [join(pluginFolder(), 'skills', 'workflow', 'scripts', 'text.mts'), 'ready', c.file, ...(c.redFirst ? ['--red-first'] : [])], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'issue new': return issueNew(c.repo, c.file);
    case 'issue': {
      const out = run(process.execPath, [join(pluginFolder(), 'providers', 'issues', 'issue.mts'), ...c.args], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'kaizen improve': {
      const out = run(process.execPath, [join(pluginFolder(), 'monitor', 'improve.mts'), ...c.args], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'logs': return logs(c.follow, c.lines);
    case 'logs json': {
      const out = run(process.execPath, [join(pluginFolder(), 'watcher', 'cedarloom.mts'), 'logs', ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the watcher\'s logs failed');
      return console.log(JSON.stringify(JSON.parse(out.stdout), null, 2));
    }
    case 'poll': return console.log(`watcher: ${String(watcher('poll')['watcher'])}`);
    case 'update': mismatchAllowed = true; return update();
    case 'doctor': mismatchAllowed = true; if (await doctor(c.json)) process.exitCode = 1; return;
    case 'usage': return usageCommand(c.json);
    case 'clean': {
      const out = await watcherAsync<{ rows?: CleanRow[]; watcher?: string }>('clean', ...(c.dryRun ? ['--dry-run'] : []));
      if (c.json) return console.log(JSON.stringify(out, null, 2));
      if (!out.rows) return console.log(`cleanup requested: the watcher ${out.watcher ?? 'was not woken'}`);
      if (!out.rows.length) return console.log('no job folders');
      return console.log(table(['JOB', 'REPOSITORY', 'PR', 'AGE', 'SIZE', 'VERDICT'], out.rows.map((r) => [r.job.slice(0, 8), r.repo ?? '-', r.pr === null ? '-' : `#${r.pr}`, `${r.age}d`, r.bytes === null ? '?' : gib(r.bytes), r.verdict]), 1, out.rows.map((r) => r.reason)));
    }
    case 'mishaps': {
      const out = run(process.execPath, [join(pluginFolder(), 'monitor', 'mishap.mts'), 'list', ...(c.json ? ['--json'] : [])], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the mishap list failed');
      return process.stdout.write(out.stdout);
    }
    case 'todo': return todo(c);
    case 'merge steps': return mergeSteps();
    case 'watch list': return watchList(c.json);
    case 'report': return usageReport(c);
    // The plugin's lint prints its findings and exits 0, 1 on an error or 2 on a usage error; its status is this command's.
    case 'lint': {
      const out = run(process.execPath, [join(pluginFolder(), 'lint.mts'), c.path, ...(c.json ? ['--json'] : [])], { maxBuffer: 2 ** 30 });
      process.stdout.write(out.stdout);
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    // The plugin's bench prints its progress and the matrix as it goes; its status is this command's.
    case 'bench run': {
      const out = run(process.execPath, [join(pluginFolder(), 'bench', 'bench.mts'), 'run', ...(c.suite === undefined ? [] : [c.suite]), ...(c.k === undefined ? [] : ['--k', String(c.k)]), ...(c.split === undefined ? [] : ['--split', c.split]), ...(c.compare === undefined ? [] : ['--compare', c.compare])], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'bench': {
      const out = run(process.execPath, [join(pluginFolder(), 'bench', 'bench.mts'), ...c.args], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'ext': {
      const out = run(process.execPath, [join(pluginFolder(), 'extensions', 'ext.mts'), ...c.args], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'backlog': {
      const out = run(process.execPath, [join(pluginFolder(), 'watcher', 'backlog.mts'), ...c.args], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'proposals': {
      const out = run(process.execPath, [join(pluginFolder(), 'watcher', 'proposals.mts'), ...c.args], { stdio: 'inherit', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'tasks': case 'choices': {
      const out = run(process.execPath, [join(pluginFolder(), 'watcher', `${c.name}.mts`), ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || `the watcher's ${c.name} failed`);
      return process.stdout.write(out.stdout);
    }
    case 'measures': {
      const out = run(process.execPath, [join(pluginFolder(), 'monitor', 'kaizen.mts'), ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the kaizen script failed');
      return c.json ? process.stdout.write(out.stdout) : printMeasures(JSON.parse(out.stdout) as Doc | Doc[], c.args.includes('--rows'));
    }
    case 'scores': {
      const out = run(process.execPath, [join(pluginFolder(), 'monitor', 'score.mts'), 'report', ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the score script failed');
      return c.json ? process.stdout.write(out.stdout) : printScores(JSON.parse(out.stdout) as ScoreReport);
    }
    case 'score': {
      const out = run(process.execPath, [join(pluginFolder(), 'monitor', 'score.mts'), '--task', c.target, ...(c.dryRun ? ['--dry-run'] : [])], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the score script failed');
      // A judge call that failed is logged and skipped: its line goes on.
      process.stderr.write(out.stderr);
      if (c.json) return process.stdout.write(out.stdout);
      const answer = JSON.parse(out.stdout) as { jobs?: { job: string | null; scorers: string[]; tokens: number }[]; tokens?: number; rows?: { job: string | null; scorer: string; label: string; score: number; passed: boolean; reason: string }[] };
      if (answer.jobs) {
        for (const j of answer.jobs) console.log(printable(`${j.job ?? 'session'}: ${j.scorers.join(', ')} (about ${j.tokens} tokens)`));
        return console.log(`${answer.jobs.length ? `about ${answer.tokens ?? 0} input tokens in all` : 'nothing to grade'}: a dry run, no judge call`);
      }
      for (const r of answer.rows ?? []) console.log(printable(`${r.job ?? 'session'}: ${r.scorer} ${r.label} (${r.score}${r.passed ? ', passed' : ''}): ${r.reason}`));
      return answer.rows?.length ? undefined : console.log('nothing graded: no job of the task was due, or each judge call failed (see the lines above)');
    }
    case 'improvements': {
      const out = run(process.execPath, [join(pluginFolder(), 'monitor', 'improve.mts'), 'report', ...c.args], { maxBuffer: 2 ** 30 });
      if (out.status !== 0) throw new Error(out.stderr || 'the improve script failed');
      return c.json ? process.stdout.write(out.stdout) : printImprovements(JSON.parse(out.stdout) as Improvements);
    }
    case 'overview': {
      const o = await overview(c.since);
      return c.json ? console.log(JSON.stringify(o, null, 2)) : printOverview(o);
    }
    case 'config show': {
      const out = run(process.execPath, [loaderPath(), process.cwd(), ...(c.json ? ['--json'] : [])], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'config schema': {
      const out = run(process.execPath, [loaderPath(), '--schema'], { stdio: 'inherit' });
      process.exitCode = out.status;
      return;
    }
    case 'capabilities': {
      const out = run(process.execPath, [loaderPath(), process.cwd(), '--capabilities'], { stdio: 'inherit', timeout: 15_000, killSignal: 'SIGKILL', windowsHide: true });
      if (out.stderr) console.error(out.stderr);
      process.exitCode = out.status;
      return;
    }
    case 'config compare': return console.log(JSON.stringify({ rows: (await compare()).rows }, null, 2));
    case 'setup': return setupCommand(c);
    case 'queue': case 'queue add': case 'queue move': case 'queue remove': return queue(c);
    default: return write(c);
  }
}

// Compared as real paths: npm links the command to this file.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    await main(parse(process.argv.slice(2)));
  } catch (e) {
    console.error(e instanceof Usage ? `${e.message}\n\n${USAGE}` : (e as Error).message);
    process.exitCode = e instanceof Usage ? 2 : 1;
  }
}
