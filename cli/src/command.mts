// The cedarloom command line: its usage text, the parse of its arguments into a Command, and the edit a config command makes to
// the user config.
import { resolve } from 'node:path';

// As the loader checks them (the plugin's registry.mts REPO_NAME): owner/repo or org/project/repo (without .git), a GitHub login.
export const REPO = /^(?!.*\.[Gg][Ii][Tt]$)[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:\/|$))[A-Za-z0-9._-]+){1,2}$/;
// An issue as owner/repo#number or org/project/repo#number (ENTRY of the plugin's watcher/queue.mts).
const ISSUE = /^(?!.*\.[Gg][Ii][Tt]#)[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}#[1-9]\d{0,9}$/;
// A queue entry: an issue as above, or an outside tracker's KEY-number (the plugin's watcher/queue.mts entryOf).
const ENTRY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}-[1-9]\d{0,9}$/;
// An attention entry's id (ENTRY_ID of the plugin's watcher/attention-marks.mts): its kind, then its subject; never a flag or a space.
const ENTRY_ID = /^[a-z][a-z-]*(?::[\x21-\x7E]{1,200})?$/;
export const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
export const HOUR = 3_600_000;
const LOGS_USAGE = 'logs --json [--since <t>] [--level <level>] [-n <lines>]';
const MEASURES_USAGE = 'measures [--json] [--since <t>] [--by day|week | --rows] [--repo <owner/repo>]... [--owner <owner>]...';
const REPORT_USAGE = 'report [24h | 7d | 30d | all] [--since <period or date>] [--agent <agent>] [--project <name>] [--hash-projects] [--json]';
export const USAGE = `usage: cedarloom <command>

  start [--debug]                  start the watcher, with --debug at log level debug
  stop | status [--json]           stop or check the watcher (stop also stops its workers); status also counts running jobs, owner steps and your attention marks and names the next start;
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
  cap <owner/repo#n|KEY-n> <tokens|x2|unlimited>
                                   set the usage caps of a task's running job and its next jobs until it merges or closes:
                                   tokens replace each job's tokens cap, x2 doubles each cap (active minutes too),
                                   unlimited removes them
  take <owner/repo#n> [--json] [--open]
                                   take a task's running job from the watcher: stops its worker and hands you its worktree; until
                                   its handback the watcher holds the job's slot and does not follow up, continue or merge it;
                                   --open then opens the worker's session where its session provider links one
  handback <owner/repo#n> [--push | --discard] [--stage build|review|merge] [--summary <text>] [--json]
                                   hand a task you took back to the watcher, which goes on from the job's status; --push first
                                   pushes the worktree's head to the job's branch, --discard first resets the worktree to the
                                   head origin holds; --stage build continues the worker, review starts a review follow-up on the
                                   head, merge starts no follow-up and leaves the pull request to the merge checks; --summary
                                   records what you did
  cancel <owner/repo#n>            end a task's running or waiting watcher job without stopping the others, else its open flow run
  gate approve|reject <owner/repo#n> [--head <sha>] [--reason <text>] [--json]
                                   resolve the open owner gate of a task's pull request at its current head; refused when a
                                   worker of the task ran without a sandbox
  poll                             wake the watcher for a poll now
  clean [--dry-run] [--json]       ask the running watcher for its daily cleanup now; --dry-run lists each job folder it covers
                                   with its age, size, verdict and reason, and changes nothing
  ready <owner/repo#n>             add the ready label to an open issue without the session or needs-human label, in a watched
                                   repository with the default trigger ready on that you can push to, and wake the watcher; else print why and add none
  hold <owner/repo#n>              hold an open issue's start: add its repository's deferred label, which the watcher's ready read holds the issue for, a
                                   queued issue too, until release; its reason shows on the board
  release <owner/repo#n>           lift a hold: remove the deferred label
  answer <owner/repo#n> <letter> [<text>] [--question <id>]
                                   post your option letter (and text) on an open pull request or issue after reading its newest
                                   CedarLoom question again; refuses when the letter is not an option, a newer question or answer
                                   exists, or the needs-human label is no longer on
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
  claim <ref> --owner <name> [--json]
                                   claim an issue for a worker outside the watcher: sets the session label and posts an owner comment;
                                   run again it is the heartbeat, and the watcher releases a claim with none for sessionHours
  claim release --owner <name> [--repo <repo>] [--json]
                                   remove the session label from every open issue of the repository (default: this clone's) that
                                   the owner claimed
  watch add <owner>                watch every repository of a user or organization on the host
  watch add <owner/repo> [<path>]  watch a repository: its clone's path, or none when its owner is watched
  watch remove <owner | owner/repo>
  watch list [--json]              the repositories the watcher polls, with whether each is paused and whether it merges there
  pause | resume <owner/repo>      start and merge nothing in a watched repository, or again
  merge on | off <owner/repo>      let the watcher merge there, or not
  merge                            in a terminal: merge the pull requests of todo's merge steps you confirm, those without
                                   the needs-human label, the watcher's own code last; each read again first, the first failure stops it
  update                           update the plugin in the plugin agent (pluginAgent) and this command, and restart a running watcher; its workers keep running
  config show [--json]             the config here, with the layer that set each model role, feature and setting and the instruction layers the rules hook adds
  config compare                   each agent's config against CedarLoom's suggestions, as JSON
  config schema --json             the JSON Schema of every config key, with the scopes config set writes it in and its security or merging effect
  config set [--scope user|owner|local|project] <key> <value>
                                   set a config key: a dotted path, a JSON value or text; null removes it. user (the default): the
                                   user config; project: the cedarloom.json of the repository whose top folder is here; local: the
                                   user config's repos entry of the repository whose origin is here
  capabilities --json              verify an installed CedarLoom plugin and print its version, JSON contract version, active features, providers, active skills and GitHub host as JSON, with zero network or model calls
  setup [<path>] [--yes] [--agents <list>] [--plan <file>]
                                   set up CedarLoom for a repository (the current folder) and this machine: the user config keys it
                                   lacks (agents and model roles of the agents found, or of those --agents names of claude, codex,
                                   agy and opencode, the watch entry) and the labels the repository lacks; prints the plan, applies it
                                   after one yes (--yes: without asking), then the warnings; --plan also saves the plan in a file
  setup --apply <file>             apply the plan setup --plan saved, without asking, only while a plan made now is the same
  lint [<path>] [--json]           check the agent instruction files of a repository (the current folder): skill, agent and command
                                   front matter, dead links, imports and paths, CLAUDE.md beside AGENTS.md, long files; exit 1 on an error
  doctor [--json]                  check the plugin in the plugin agent (pluginAgent), the repository host login, Claude Code, cswap, free disk, the user config, the heartbeat, usage lines, rulesets, the watcher and each agent's hooks; advise on installed skills
  accounts [--json]                each agent's accounts as its accounts provider reads them now: id, active, disabled, status,
                                   5-hour, 7-day and model windows with their resets, and the usage lines in force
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
  queue add <issue> [<pos>]        add an issue (owner/repo#n, or KEY-n of a tracker providers.issueMap maps) to the queue, at position pos (1 is the top) or last
  queue move <issue> <pos>         move a queued issue to position pos
  queue remove <issue>             take an issue out of the queue
  model [--json]                   the model overrides you set, each task's, with where and when you set it
  model set <issue> <text>... [--json]
                                   run issue on another model or effort: model:[<step>:]<target>, effort:[<step>:]<effort>, as the
                                   cl:model and cl:effort labels name them; refused below the floor of the issue's risk class
  model clear <issue> [--json]     drop an issue's override; its labels count again
  attention list [--json]          your seen and resolved marks on the entries that ask for you, each with when you set it
  attention seen|resolve|restore <id>... [--json]
                                   mark entries seen (off Home, the bell and badges), resolved (out of their list too) or new again
  bench init                       write your default suite of this clone's repository: 12 tasks bench suggest --pick 12 picks, with
                                   the build role's first candidate of each agent that runs a worker in workerPermissionMode; prints
                                   the planned runs; refuses to replace one
  bench run [<suite>] [--task <title>]... [--config <agent>:<model>[:<effort>]]... [--grade fast|standard|frontier]
            [--effort <level>[,<level>]...] [--k <n>] [--split dev|heldout|all] [--risk routine|elevated|critical] [--compare <version>]
            [--dry-run [--json]]
                                   run each task of a suite (a suite name, as bench list names it, or a suite file; the first of
                                   bench.suites without one) in the split (dev), of one risk class with --risk, in each of its
                                   configurations k times (bench.k), graded by its checks, and print a matrix of tasks by
                                   configurations; --task runs only the named tasks (a title or owner/repo#n, any split, no --split), --config
                                   runs these configurations instead of the suite's, --grade the grades rows of the suite's
                                   agents, --effort each listed effort on each agent that takes it; --dry-run prints the planned runs and starts
                                   none, --json as JSON; --compare adds each Claude Code configuration pinned to a CedarLoom tag,
                                   branch, commit or pull/<n>; needs features.bench; works with bench.auto off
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
  bench rescore [<suite>] [--missing] [--scorer checks|findings]
                                   grade the suite's retained runs (bench.retainTrials) again by their checks and review, with no
                                   worker run: where a scorer has no grade yet, and without --missing where its checks or review
                                   changed since; a second call changes nothing; needs features.bench
  bench screen [<suite name or file>]
                                   list each task of the suite whose prompt does not state what its reference tests check; exits 1 with
                                   one; reads the reference files in this clone
  bench clean                      remove the kept trials (bench.retainTrials) last written more than 14 days ago
  bench report [<suite>] [--since <t>]
                                   each configuration's solve rate in bench.jsonl with its 95% interval clustered by task, and the
                                   paired difference of two configurations on the same tasks (--since: m, h, d or a date)
  bench promote [<suite>] [--json]
                                   per risk class of the suite's held-out runs: each configuration's solve rate with its 95%
                                   interval, tokens and minutes per solved task, the cheapest one not significantly worse than the
                                   best, or what would decide it, and the models.build and models.review changes it suggests; applies nothing
  ext add <git url | catalog id> [--commit <sha>]
                                   fetch one commit of an extension into the user-scope store, check its cedarloom-extension.json
                                   and record it as not approved; nothing from the extension runs
  ext list [--json] [--catalog]    each installed extension's id, version, commit, approval, catalog status, source and contributions,
                                   or the approved catalog with --catalog
  ext approve <id> [--yes | --confirm <id>]
                                   show an installed extension's source, commit, catalog status and contributions, then approve it
                                   (--yes only for an exact catalog match; unlisted or different commits require typing the id or --confirm <id>)
  ext update <id> [--commit <sha>] fetch a new commit for an installed extension, check its manifest and reset approval when changed
  ext set <id> <key> <value>       validate a JSON setting value against an installed extension's settings schema and store it in the user-scope store
  ext grant <id> <action> [--commit <sha>]
                                   let the app run an action of an approved extension without asking, until the extension changes
  ext revoke <id> <action>         have the app ask before each run of that action again
  ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--json]
                                   run a declared command or action of an approved extension from its approved commit, with a scrubbed environment, timeout, output cap and JSON Schema check (not a sandbox)
  ext view <id> <view> [--json]    print a view's data as ext run prints it: the watcher's last refresh of a view with refresh
                                   while younger than twice its interval, else its command's output now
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
  proposals dismiss <id> [--type wontfix|fixed|wrong] [--reason <text>] [--json]
                                   dismiss a local proposal: as wontfix (the default) its fingerprint stays suppressed; as fixed or wrong
                                   a later proposal of it opens again, naming the dismissed one in recurrenceOf
  proposals restore <id> [--json]  restore a dismissed local proposal to open
  flow list [--json]               list the flow templates: builtin, user and project, each with its planHash or why it is invalid
  flow catalog [--json]            list what template steps can name: skills that resolve, static scripts and model roles
  flow show <id> [--json]          print a flow template: its steps and transitions, and the extension checks at the flow points
  flow validate <file|-> [--scope user|project] [--json]
                                   check a flow template file (or stdin for -) for the user or project folder (project by default)
  flow resolve <id> [--json]       print the skill each agent step of a flow template resolves to
  flow preview <file|-> [--scope user|project] [--json]
                                   compare a flow template file (or stdin for -) with the saved template of its id: planHash and steps changed
  flow save <file|-> --expect <planHash|none> [--scope user|project] [--json]
                                   save a flow template to the user or project folder while the saved one has the expected planHash
  flow delete <id> --expect <planHash> [--scope user|project] [--json]
                                   delete a flow template from the user or project folder while it has the expected planHash
  triggers list [--json]           list merged flow triggers with layer, enabled state, event support and cursor
  triggers events [--json]         list the events a trigger can fire on, whether the providers here report each, and the labels here
  triggers preview <file|-> [--json]
                                   dry-run a draft trigger (a file, or stdin for -): what it would match here now, with no write
  triggers enable|disable <name> [--scope user|owner|local|project] [--json]
                                   switch a flow trigger on or off in the chosen config layer (the most specific of user, owner and local wins; project only switches off)
  triggers remove <name> [--scope user|owner|local|project] [--json]
                                   delete a flow trigger's entry from the chosen config layer (user by default), keeping a backup
  triggers test <name> [--json]    dry-run a flow trigger against current state with no side effects
  triggers run <name> [--json]     fire a flow trigger now, checking supportedEvents, readyHold and locks
  run show <runId> [--json]        print a run of the watcher's run journal: its state and, with --json, its events
  run list [--since <t>] [--json]  each open run of the watcher, and each that ended since then (m, h, d or a date), as its state:
                                   task, flow, current step, status, claim, verdicts and gates
  run artifact <runId> <artifactId>
                                   write the bytes of an artifact a run recorded, found by its ID; refused when the file is a link
                                   or changed since
  run log <runId> [--step <id>] [--from <byte>] [--json]
                                   a flow step's worker output from a byte offset, ANSI-stripped and secret-redacted, with the offset
                                   to read next
  --help | --version`;
export type Command =
  | { name: 'stop' | 'statusline' | 'poll' | 'update' | 'config compare' | 'help' | 'version' }
  | { name: 'status'; json: boolean }
  | { name: 'start'; debug: boolean }
  | { name: 'list'; json: boolean }
  | { name: 'resources'; json: boolean; since?: string }
  | { name: 'cap'; task: string; value: string }
  | { name: 'take'; task: string; json: boolean; open: boolean }
  | { name: 'handback'; task: string; push: boolean; discard: boolean; json: boolean; summary?: string; stage?: string }
  | { name: 'cancel'; task: string }
  | { name: 'gate'; args: string[]; json?: true }
  | { name: 'ready'; issue: string }
  | { name: 'hold' | 'release'; issue: string }
  | { name: 'answer'; target: string; letter: string; text?: string; question?: string }
  | { name: 'ready-check'; file: string; redFirst: boolean }
  | { name: 'issue new'; repo: string; file: string }
  | { name: 'issue'; args: string[] }
  | { name: 'kaizen improve'; args: string[] }
  | { name: 'config show'; json: boolean }
  | { name: 'config schema' }
  | { name: 'capabilities' }
  | { name: 'doctor'; json: boolean }
  | { name: 'usage' | 'accounts'; json: boolean }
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
  // present: the key must be set in the scope's file, else nothing is written.
  | { name: 'config set'; scope: ConfigScope; key: string[]; value: unknown; present?: true }
  | { name: 'report'; since: string; agent?: string; project?: string; hashProjects: boolean; json: boolean }
  | { name: 'lint'; path: string; json: boolean }
  | { name: 'bench run'; args: string[] }
  | { name: 'setup'; path: string; yes: boolean; agents?: string[]; plan?: string; apply?: string }
  | { name: 'bench'; args: string[] }
  | { name: 'ext'; args: string[] }
  | { name: 'backlog'; args: string[] }
  | { name: 'proposals'; args: string[] }
  | { name: 'flow'; args: string[] }
  | { name: 'triggers'; sub: 'list' | 'events' | 'preview' | 'test' | 'run'; nameArg?: string; json: boolean }
  | { name: 'triggers toggle'; enable: boolean; trigger: string; scope: ConfigScope; json: boolean }
  | { name: 'triggers remove'; trigger: string; scope: ConfigScope; json: boolean }
  | { name: 'run'; args: string[] }
  | { name: 'model'; verb: 'list' | 'set' | 'clear'; issue: string; texts: string[]; json: boolean }
  | { name: 'attention'; verb: 'list' | 'seen' | 'resolve' | 'restore'; ids: string[]; json: boolean }
  | { name: 'queue'; json: boolean } | { name: 'queue add' | 'queue move'; issue: string; position?: number } | { name: 'queue remove'; issue: string };
export class Usage extends Error {}
// The config files config set writes, named as the loader names its layers.
const SCOPES = ['user', 'project', 'owner', 'local'] as const;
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
// gate: approve or reject, the task, then --head, --reason and --json, each once.
function gateArgs(argv: string[]): Command {
  const [verb = '', task = '', ...flags] = argv, args = [verb, task], seen = new Set<string>(), usage = 'gate approve|reject <owner/repo#n> [--head <sha>] [--reason <text>] [--json]';
  if (!['approve', 'reject'].includes(verb) || !ISSUE.test(task)) throw new Usage(usage);
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i] ?? '', value = flags[i + 1];
    if (seen.has(flag)) throw new Usage(`gate: ${flag} given twice`);
    seen.add(flag);
    if ((flag === '--head' || flag === '--reason') && value !== undefined && !value.startsWith('--')) args.push(flag, flags[++i] ?? '');
    else if (flag !== '--json') throw new Usage(usage);
  }
  return { name: 'gate', args, ...(seen.has('--json') ? { json: true as const } : {}) };
}
// model's arguments: [--json], set <issue> <text>... or clear <issue>, each with --json once.
function modelArgs(argv: string[]): Command {
  const usage = 'model [--json] | model set <owner/repo#n | KEY-n> <model:[<step>:]<target> | effort:[<step>:]<effort>>... [--json] | model clear <owner/repo#n | KEY-n> [--json]';
  const json = argv.includes('--json'), words = argv.filter((a) => a !== '--json');
  if (argv.length - words.length > 1) throw new Usage(usage);
  const [verb, issue = '', ...texts] = words;
  if (verb === undefined) return { name: 'model', verb: 'list', issue, texts, json };
  if (!(verb === 'set' ? texts.length > 0 : verb === 'clear' && !texts.length)) throw new Usage(usage);
  if (!(ISSUE.test(issue) || ENTRY.test(issue))) throw new Usage(`not an issue as owner/repo#number or KEY-number: ${issue || '(none)'}`);
  return { name: 'model', verb: verb === 'set' ? 'set' : 'clear', issue, texts, json };
}
// attention's arguments: list [--json], or seen, resolve or restore, then one or more entry ids and --json once.
function attentionArgs([verb = '', ...rest]: string[]): Command {
  const usage = 'attention list [--json] | attention seen|resolve|restore <id>... [--json]';
  const json = rest.includes('--json'), ids = rest.filter((a) => a !== '--json');
  if (rest.length - ids.length > 1) throw new Usage(usage);
  if (verb === 'list' && !ids.length) return { name: 'attention', verb, ids, json };
  if (!(verb === 'seen' || verb === 'resolve' || verb === 'restore') || !ids.length) throw new Usage(usage);
  const bad = ids.find((id) => !ENTRY_ID.test(id));
  if (bad !== undefined) throw new Usage(`not an attention entry id: ${bad}`);
  return { name: 'attention', verb, ids, json };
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
  if (first === 'flow') return flowArgs(argv.slice(1));
  if (first === 'triggers') return triggersArgs(argv.slice(1));
  if (first === 'run') return runArgs(argv.slice(1));
  if (first === 'issue') return issueArgs(argv.slice(1));
  if (first === 'claim') {
    if (argv.length < 2) throw new Usage('claim <ref> --owner <name> [--json] | claim release --owner <name> [--repo <repo>] [--json]');
    return { name: 'issue', args: argv };
  }
  if (first === 'kaizen') return kaizenArgs(argv.slice(1));
  if (first === 'ready-check') return readyCheckArgs(argv.slice(1));
  if (first === 'logs') return logsArgs(argv.slice(1));
  if (first === 'setup') return setupArgs(argv.slice(1));
  if (first === 'todo') return todoArgs(argv.slice(1));
  if (first === 'answer') return answerArgs(argv.slice(1));
  if (first === 'gate') return gateArgs(argv.slice(1));
  if (first === 'attention') return attentionArgs(argv.slice(1));
  if (first === 'model') return modelArgs(argv.slice(1));
  if (first === 'scores' || first === 'improvements') return scoresArgs(first, argv.slice(1));
  if (first === 'score') {
    const flags = argv.slice(2);
    if (!second || !ISSUE.test(second) || flags.some((f, i) => !['--dry-run', '--json'].includes(f) || flags.indexOf(f) !== i)) throw new Usage('score <owner/repo#n> [--dry-run] [--json]');
    return { name: 'score', target: second, dryRun: flags.includes('--dry-run'), json: flags.includes('--json') };
  }
  if (first === 'handback') {
    const usage = 'handback <owner/repo#n> [--push | --discard] [--stage build|review|merge] [--summary <text>] [--json]';
    const flags = argv.slice(2);
    let summary: string | undefined;
    let stage: string | undefined;
    const seen: string[] = [];
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i] ?? '';
      if (!['--push', '--discard', '--json', '--summary', '--stage'].includes(f) || seen.includes(f)) throw new Usage(usage);
      seen.push(f);
      if (f === '--summary') {
        summary = flags[++i];
        if (summary === undefined) throw new Usage(usage);
      }
      if (f === '--stage') {
        stage = flags[++i];
        if (!['build', 'review', 'merge'].includes(stage ?? '')) throw new Usage(usage);
      }
    }
    if (seen.includes('--push') && seen.includes('--discard')) throw new Usage(`--push and --discard exclude each other: ${usage}`);
    if (!second || !ISSUE.test(second)) throw new Usage(`not a task as owner/repo#number: ${second ?? '(none)'}`);
    return { name: 'handback', task: second, push: seen.includes('--push'), discard: seen.includes('--discard'), json: seen.includes('--json'), ...(summary === undefined ? {} : { summary }), ...(stage === undefined ? {} : { stage }) };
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
      if (!second || !(ISSUE.test(second) || ENTRY.test(second))) throw new Usage(`not a task as owner/repo#number or KEY-number: ${second ?? '(none)'}`);
      if (!/^([1-9]\d{0,11}|x2|unlimited)$/.test(third ?? '')) throw new Usage(`not tokens, x2 or unlimited: ${third ?? '(none)'}`);
      return { name: 'cap', task: second, value: third ?? '' };
    case 'take': {
      const flags = argv.slice(2);
      if (flags.some((f) => f !== '--json' && f !== '--open') || new Set(flags).size < flags.length) throw new Usage('take <owner/repo#n> [--json] [--open]');
      if (!second || !ISSUE.test(second)) throw new Usage(`not a task as owner/repo#number: ${second ?? '(none)'}`);
      return { name: 'take', task: second, json: flags.includes('--json'), open: flags.includes('--open') };
    }
    case 'cancel':
      count(2);
      if (!second || !ISSUE.test(second)) throw new Usage(`not a task as owner/repo#number: ${second ?? '(none)'}`);
      return { name: 'cancel', task: second };
    case 'ready':
      count(2);
      if (!second || !ISSUE.test(second)) throw new Usage(`not an issue as owner/repo#number: ${second}`);
      return { name: 'ready', issue: second };
    case 'hold':
    case 'release':
      count(2);
      if (!second || !ISSUE.test(second)) throw new Usage(`not an issue as owner/repo#number: ${second}`);
      return { name: first, issue: second };
    case 'doctor':
      if (argv.length > 2 || (second !== undefined && second !== '--json')) throw new Usage('doctor [--json]');
      return { name: 'doctor', json: second === '--json' };
    case 'usage':
    case 'accounts':
      if (argv.length > 2 || (second !== undefined && second !== '--json')) throw new Usage(`${first} [--json]`);
      return { name: first, json: second === '--json' };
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
      if (second !== 'add' && second !== 'move' && second !== 'remove') throw new Usage('queue [--json] | queue add | move | remove <owner/repo#n | KEY-n> [<position>]');
      if (!third || !(ISSUE.test(third) || ENTRY.test(third))) throw new Usage(`not an issue as owner/repo#number or KEY-number: ${third ?? '(none)'}`);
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
      throw new Usage('config show | compare | schema --json | set [--scope user|owner|local|project] <key> <value>');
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
// bench's arguments: init; run [<suite>] [--task <t>]... [--config <c>]... [--grade <g>] [--effort <e>[,<e>]...] [--k <n>] [--split <split>] [--risk <class>] [--compare <version>] [--dry-run [--json]]; add or remove <owner/repo#n> [--suite <name>]
// [--scope <scope>], add also [--dry-run] [--json]; list [--json]; suggest [--repo <owner/repo>] [--pick <n>]; report [<suite>]
// [--since <t>]; clean; screen [<suite>]; rescore [<suite>] [--missing] [--scorer <name>]. bench.mts checks the suite, the split, the version and the option values.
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
  if ((sub === 'init' || sub === 'clean') && args.length === 1) return { name: 'bench', args };
  if (sub === 'list') return only(args.slice(1), [], ['--json']);
  if (sub === 'suggest') return only(args.slice(1), ['--repo', '--pick']);
  if (sub === 'rescore') {
    let suite = false;
    for (let i = 1; i < args.length; i++) {
      const arg = args[i] ?? '';
      if (arg === '--missing' && !args.slice(1, i).includes(arg)) continue;
      if (arg === '--scorer' && !args.slice(1, i).includes(arg) && args[i + 1] && !args[i + 1]!.startsWith('-')) { i++; continue; }
      if (!suite && arg && !arg.startsWith('-')) suite = true;
      else throw new Usage(`bench rescore: not an argument here: ${arg}; bench rescore [<suite>] [--missing] [--scorer checks|findings]`);
    }
    return { name: 'bench', args };
  }
  if (sub === 'screen') {
    if (args.length > 2 || args[1]?.startsWith('-')) throw new Usage(`bench screen: not an argument here: ${args[1]}; bench screen [<suite name or file>]`);
    return { name: 'bench', args };
  }
  if (sub === 'promote') {
    const rest = args.slice(1).filter((arg) => arg !== '--json');
    if (rest.length > 1 || rest[0]?.startsWith('-') || args.filter((arg) => arg === '--json').length > 1) throw new Usage(`bench promote: not an argument here: ${rest.find((arg) => arg.startsWith('-')) ?? rest[1]}; bench promote [<suite name or file>] [--json]`);
    return { name: 'bench', args };
  }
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
  if (sub !== 'run') throw new Usage('bench init, bench run [<suite>] [--task <title>]... [--config <agent>:<model>[:<effort>]]... [--grade <grade>] [--effort <level>[,<level>]...] [--k <n>] [--split dev|heldout|all] [--risk routine|elevated|critical] [--compare <version>] [--dry-run [--json]], bench add <owner/repo#n> [--suite <name>] [--scope user|project] [--dry-run] [--json], bench remove <owner/repo#n> [--suite <name>] [--scope user|project], bench list [--json], bench suggest [--repo <owner/repo>] [--pick <n>], bench rescore [<suite>] [--missing] [--scorer checks|findings], bench screen [<suite name or file>], bench promote [<suite name or file>] [--json], bench clean or bench report [<suite>] [--since <t>]');
  // --task and --config repeat; every other option once.
  const seen = new Set<string>(), repeat = ['--task', '--config'], valued = [...repeat, '--split', '--risk', '--compare', '--grade', '--effort'];
  let suite = false;
  for (let i = 1; i < args.length; i++) {
    const arg = args[i] ?? '', value = args[i + 1] ?? '';
    const once = !seen.has(arg) || repeat.includes(arg);
    seen.add(arg);
    if (arg === '--k' ? once && /^[1-9]\d?$/.test(value) : valued.includes(arg) && once && /^[^-]/.test(value)) i++;
    else if ((arg === '--dry-run' || arg === '--json') && once) continue;
    else if (!suite && arg && !arg.startsWith('-')) suite = true;
    else throw new Usage(`bench run: not an argument here: ${arg}; --k takes 1 to 99, --task a task title or owner/repo#n, --config <agent>:<model>[:<effort>], --grade fast, standard or frontier`);
  }
  if (seen.has('--json') && !seen.has('--dry-run')) throw new Usage('bench run --json prints the plan: give --dry-run with it');
  return { name: 'bench run', args: args.slice(1) };
}
// ext's arguments: add <git url | catalog id> [--commit <sha>], list [--json] [--catalog], approve <id> [--yes | --confirm <id>],
// update <id> [--commit <sha>], set <id> <key> <value>, grant <id> <action>, revoke <id> <action>, run <id> <command> [--row <json>] [--input <json>] [--json], view <id> <view>
// [--json], remove <id>.
// ext.mts checks the URL, commit, catalog, command, setting, row, input and id values.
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
  if (sub === 'set') {
    if (rest.length !== 3 || !rest[0] || rest[0].startsWith('-') || !rest[1] || rest[1].startsWith('-') || !rest[2]) {
      throw new Usage('ext set <id> <key> <value>');
    }
    return { name: 'ext', args };
  }
  if (sub === 'run') {
    let id = false, command = false, json = false, input = false, row = false, commit = false;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] ?? '';
      if (arg === '--json' && !json) json = true;
      else if (arg === '--input' && !input && rest[i + 1] !== undefined) { input = true; i++; }
      else if (arg === '--row' && !row && rest[i + 1] !== undefined) { row = true; i++; }
      else if (arg === '--commit' && !commit && rest[i + 1] !== undefined) { commit = true; i++; }
      else if (!id && arg && !arg.startsWith('-')) id = true;
      else if (!command && arg && !arg.startsWith('-')) command = true;
      else throw new Usage('ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--json]');
    }
    if (!id || !command) throw new Usage('ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--json]');
    return { name: 'ext', args };
  }
  if (sub === 'grant' || sub === 'revoke') {
    // grant takes --commit <sha> beside its two names.
    const flag = sub === 'grant' ? rest.indexOf('--commit') : -1;
    const names = flag < 0 ? rest : rest.filter((_, k) => k !== flag && k !== flag + 1);
    const given = flag < 0 || (rest[flag + 1] !== undefined && !rest[flag + 1]!.startsWith('-'));
    if (!given || names.length !== 2 || names.some((arg) => !arg || arg.startsWith('-'))) throw new Usage(sub === 'grant' ? 'ext grant <id> <action> [--commit <sha>]' : 'ext revoke <id> <action>');
    return { name: 'ext', args };
  }
  if (sub === 'view') {
    const names = rest.filter((arg) => arg !== '--json');
    if (names.length !== 2 || rest.length - names.length > 1 || names.some((arg) => !arg || arg.startsWith('-'))) throw new Usage('ext view <id> <view> [--json]');
    return { name: 'ext', args };
  }
  if (sub === 'remove') {
    if (rest.length !== 1 || !rest[0] || rest[0].startsWith('-')) throw new Usage('ext remove <id>');
    return { name: 'ext', args };
  }
  throw new Usage('ext add <git url | catalog id> [--commit <sha>], ext list [--json] [--catalog], ext approve <id> [--yes | --confirm <id>], ext update <id> [--commit <sha>], ext set <id> <key> <value>, ext grant <id> <action> [--commit <sha>], ext revoke <id> <action>, ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--json], ext view <id> <view> [--json] or ext remove <id>');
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
// proposals's arguments: list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin <origin>] [--json], file <id> [--json], dismiss <id> [--type wontfix|fixed|wrong] [--reason <text>] [--json], restore <id> [--json].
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
  if (sub === 'file' || sub === 'restore') {
    let id: string | undefined, json = false;
    const usage = `proposals ${sub} <id> [--json]`;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] ?? '';
      if (arg === '--json' && !json) json = true;
      else if (id === undefined && arg && !arg.startsWith('-')) id = arg;
      else throw new Usage(usage);
    }
    if (id === undefined) throw new Usage(usage);
    return { name: 'proposals', args: [sub, id, ...(json ? ['--json'] : [])] };
  }
  if (sub === 'dismiss') {
    let id: string | undefined, type: string | undefined, reason: string | undefined, json = false;
    const usage = 'proposals dismiss <id> [--type wontfix|fixed|wrong] [--reason <text>] [--json]';
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] ?? '', value = rest[i + 1];
      if (arg === '--json' && !json) json = true;
      else if (arg === '--type' && type === undefined && value !== undefined && ['wontfix', 'fixed', 'wrong'].includes(value)) { type = value; i++; }
      else if (arg === '--reason' && reason === undefined && value !== undefined && value !== '' && !value.startsWith('-')) { reason = value; i++; }
      else if (id === undefined && arg && !arg.startsWith('-')) id = arg;
      else throw new Usage(usage);
    }
    if (id === undefined) throw new Usage(usage);
    return { name: 'proposals', args: ['dismiss', id, ...(type === undefined ? [] : ['--type', type]), ...(reason === undefined ? [] : ['--reason', reason]), ...(json ? ['--json'] : [])] };
  }
  throw new Usage('proposals list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin backlog|kaizen|maintain] [--json], proposals file <id> [--json], proposals dismiss <id> [--type wontfix|fixed|wrong] [--reason <text>] [--json] or proposals restore <id> [--json]');
}
const FLOW_USAGE = 'flow list|catalog [--json], flow show|resolve <id> [--json], flow validate|preview <file|-> [--scope user|project] [--json], flow save <file|-> --expect <planHash|none> [--scope user|project] [--json] or flow delete <id> --expect <planHash> [--scope user|project] [--json]';
// A flow template id, as the plugin's core/flow.mts checks it: a builtin/ one is refused there, as read-only.
const TEMPLATE_ID = /^(?:builtin\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
// flow's arguments, forwarded to the plugin's core/flows.mts, which checks the ids, files and templates: a file as an absolute path.
function flowArgs(args: string[]): Command {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return { name: 'help' };
  const [sub = '', ...rest] = args;
  const positional: string[] = [], options: string[] = [];
  let json = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? '', value = rest[i + 1];
    if (arg === '--json' && !json) json = true;
    else if ((arg === '--scope' || arg === '--expect') && !options.includes(arg) && value && !value.startsWith('-')) { options.push(arg, value); i++; }
    else if (arg === '-' && (sub === 'validate' || sub === 'preview' || sub === 'save')) positional.push(arg);
    else if (arg && !arg.startsWith('-')) positional.push(arg);
    else throw new Usage(FLOW_USAGE);
  }
  const named = (o: string) => options.includes(o);
  const ok = sub === 'list' || sub === 'catalog' ? !positional.length && !options.length
    : sub === 'show' || sub === 'resolve' ? positional.length === 1 && !options.length
    : sub === 'validate' || sub === 'preview' ? positional.length === 1 && !named('--expect')
    : sub === 'save' ? positional.length === 1 && named('--expect')
    : sub === 'delete' ? positional.length === 1 && TEMPLATE_ID.test(positional[0] ?? '') && named('--expect')
    : false;
  if (!ok) throw new Usage(FLOW_USAGE);
  const target = positional.map((p) => (sub === 'show' || sub === 'resolve' || sub === 'delete' || p === '-' ? p : resolve(p)));
  return { name: 'flow', args: [sub, ...target, ...options, ...(json ? ['--json'] : [])] };
}

const TRIGGERS_USAGE = 'triggers list|events [--json], triggers preview <file|-> [--json], triggers enable|disable|remove <name> [--scope user|owner|local|project] [--json] or triggers run|test <name> [--json]';
// A trigger name, as the plugin's core/journal.mts checks it: 2 to 64 lowercase letters, digits and -, from a letter to a letter or digit.
const TRIGGER_NAME = /^[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
function triggersArgs(args: string[]): Command {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return { name: 'help' };
  const [sub = '', ...rest] = args;
  let nameArg: string | undefined;
  let scope: ConfigScope | undefined;
  let json = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? '', value = rest[i + 1];
    if (arg === '--json' && !json) json = true;
    else if (arg === '--scope' && scope === undefined && value && SCOPES.includes(value as ConfigScope)) { scope = value as ConfigScope; i++; }
    else if (arg && (!arg.startsWith('-') || (arg === '-' && sub === 'preview')) && nameArg === undefined) nameArg = arg;
    else throw new Usage(TRIGGERS_USAGE);
  }
  if ((sub === 'list' || sub === 'events') && nameArg === undefined && scope === undefined) return { name: 'triggers', sub, json };
  if ((sub === 'test' || sub === 'run' || sub === 'preview') && nameArg !== undefined && scope === undefined) return { name: 'triggers', sub, nameArg, json };
  if ((sub === 'enable' || sub === 'disable') && nameArg !== undefined) {
    return { name: 'triggers toggle', enable: sub === 'enable', trigger: nameArg, scope: scope ?? 'user', json };
  }
  if (sub === 'remove' && nameArg !== undefined && TRIGGER_NAME.test(nameArg)) return { name: 'triggers remove', trigger: nameArg, scope: scope ?? 'user', json };
  throw new Usage(TRIGGERS_USAGE);
}

// run's arguments: show <runId> [--json], list [--since <t>] [--json] or artifact <runId> <artifactId>, forwarded to the plugin's
// watcher/run-show.mts, which checks the run id and the time; log <runId> [--step <id>] [--from <byte>] [--json], to core/log-tail.mts, which checks its flags.
function runArgs(args: string[]): Command {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return { name: 'help' };
  const [sub, id, ...rest] = args, usage = 'run show <runId> [--json], run list [--since <t>] [--json], run artifact <runId> <artifactId> or run log <runId> [--step <id>] [--from <byte>] [--json]';
  if (sub === 'list') {
    const json = args.at(-1) === '--json', flags = args.slice(1, json ? -1 : undefined);
    if (flags.length && (flags.length !== 2 || flags[0] !== '--since' || flags[1]?.startsWith('-'))) throw new Usage(usage);
    return { name: 'run', args };
  }
  if (sub === 'artifact' && id && !id.startsWith('-') && rest.length === 1 && !rest[0]?.startsWith('-')) return { name: 'run', args };
  if (sub === 'log' && id && !id.startsWith('-')) return { name: 'run', args };
  if (sub !== 'show' || !id || id.startsWith('-') || rest.length > 1 || (rest.length === 1 && rest[0] !== '--json')) throw new Usage(usage);
  return { name: 'run', args: ['show', id, ...rest] };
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
const REPO_KEYS = ['models', 'features', 'mode', 'merge', 'sensitivePaths', 'trustedAuthors', 'reviewBots', 'alerts', 'resumeOnReply', 'daysKept', 'labels', 'schedules', 'dispatchWorkflows', 'scoring', 'bench', 'providers', 'flow'];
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
export type Doc = Record<string, unknown>;
export const isObject = (v: unknown): v is Doc => v !== null && typeof v === 'object' && !Array.isArray(v);
export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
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
export const keyOf = (doc: Doc, repo: string) => Object.keys(doc).find((k) => same(k, repo)) ?? repo;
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
    if (c.present && !Object.hasOwn(at, last)) throw new Error(`${path.join('.')}: not set in this file, so nothing is written`);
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
// The agents setup selects by their programs on PATH, under the names the plugin's skills/setup/scripts/agents.mts takes.
export const AGENTS = { claude: 'claude', codex: 'codex', antigravity: 'agy', opencode: 'opencode' } as const;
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
