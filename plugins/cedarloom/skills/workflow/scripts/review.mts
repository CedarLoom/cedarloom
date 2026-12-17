// Usage: node review.mts before <base> <brief file> --risk routine|elevated|critical [--round <n>] [--blocking-fixed]
//        node review.mts run <base> <brief file> --risk routine|elevated|critical [--round <n>] [--blocking-fixed] [--agent claude|codex|antigravity|opencode] [--skip <agent>|<candidate>]...
//        node review.mts verdict <base> --risk routine|elevated|critical --reviewer <name> [--round <n>] (--findings <blocking>,<important>,<minor> | --void)
//        node review.mts findings <base> <reviews file> --risk routine|elevated|critical [--round <n>]
// Run in the repository's checkout. --round 0 (the default) is the review of the branch, --round n the recheck of fix round n's diff,
// which the config's flow.gates allow per risk class: any round where review is 0, a round past fixRounds, or a recheck the recheck rule
// leaves out (at blocking, one after a round that fixed no Blocking finding, which --blocking-fixed says it did), is refused with exit 2
// before anything runs. before, which the session runs first, checks the same gates, then runs each flow.points.review.before step
// (core/point-step.mts) in the checkout with { point, risk, round, base, head, files } (the merge base, HEAD and the changed files): a step
// that does not pass prints a warning, and at critical stops the call with exit 2. It prints `brief: <file>`, the brief every reviewer gets:
// the brief with each passing step's text under `## Context from review.before`, written to a new folder below the temp folder, or the
// brief file itself without such text. run makes a new folder below the temp folder ($TMPDIR), writes the brief and then
// `git diff <base>...HEAD` to review.txt there, and runs in it, in parallel, each configured reviewer that runs by a run line (config.mts . --json): a command, and a
// candidate that pickReviewer() picks on the agent (claude without --agent) from another agent. A reviewer it picks on the agent itself, or
// none, is a review agent: the session runs it as a subagent, and this script names it. --skip leaves each named agent's candidates,
// or the one candidate named as this script prints it (codex gpt-x high), out of the pick, so the next candidate takes over from a
// reviewer that could not run while a reviewer on another candidate of that agent keeps it; a reviewer with none left is refused. A
// candidate whose run ends at its agent's usage limit, as the agent's own error record says (limitOf), is skipped the same way, and the
// next one runs; one with none left after such skips runs no review and blocks nothing. Prints the path of review.txt, then each
// reviewer's name, its exit code, and its review (else its output) and errors, each skipped candidate with its reset time, and last
// one line naming every skipped candidate. Exit 1 when a reviewer exits non-zero, cannot start or, as an agent candidate, ends
// without a review, other than at its usage limit; exit 2 on a usage error, a round flow.gates refuse, a brief it cannot read, a
// refused config, a failed diff, or a reviewer whose every candidate the sandbox leaves out (config.mts pickReviewer). The reviewers
// run in the call's process group: stopping the group stops them.
// verdict appends one reviewer's verdict on the branch to .cedarloom/verdicts.jsonl in the checkout (core/verdict.mts): void with --void
// (its context compacted), else fail on any Blocking or Important finding taken, else pass, bound to HEAD, its tree, the merge base of
// <base> and HEAD, and the hash of the risk class's flow.gates. It keeps the file out of commits by the repository's info/exclude,
// prints the line, and exits 2 on a usage error, a refused config or a failed git call. The watcher records each line at a job's end.
// findings runs each flow.points.review.findings step on the reviews in <reviews file>, after the session merged them, with { point, risk,
// round, base, head, reviews }. A step's verdict may hold raise: [{ id, severity, why }], each taking finding id to at least severity,
// Important or Blocking: it prints `raise <id> to at least <severity>`; a raise to another severity is refused, so no finding goes down.
// A step that does not pass prints a warning, and at critical the call exits 1. Each step's output, of before and findings alike, goes to
// .cedarloom/points/<point>.<round>.<n>.json in the checkout, kept out of commits, which the watcher records in the job's run journal.
// Both run steps the project config may set, as the gate does: they run as the repository's code.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gitProgram, program } from '../../../core/git.mts';
import { agent as providerOf, AGENTS, type Agent } from '../../../providers/agent/contract.mts';
import { RISKS, type Gate, type PointStep, type Risk } from '../../../core/flow.mts';
import { MAX_EXT_INPUT, POINT_FILES, runStep, type StepVerdict } from '../../../core/point-step.mts';
import { readAccounts } from '../../../providers/accounts/run.mts';
import { accountsMap, commandLabel, defaultModel, described, gitEnv, GRADES, pickReviewer, Refused, resolveConfig, rowOn, SANDBOXED_REVIEW, type Reviewer } from '../../../core/config.mts';
import { openRoutes } from '../../../providers/model/run.mts';
import { help } from '../../../core/help.mts';
import { REVIEWER, ruleHashOf, verdictOf, VERDICTS, type Findings } from '../../../core/verdict.mts';

const USAGE = 'usage: node review.mts before <base> <brief file> --risk routine|elevated|critical [--round <n>] [--blocking-fixed]\n       node review.mts run <base> <brief file> --risk routine|elevated|critical [--round <n>] [--blocking-fixed] [--agent claude|codex|antigravity|opencode] [--skip <agent>|<candidate>]...\n       node review.mts verdict <base> --risk routine|elevated|critical --reviewer <name> [--round <n>] (--findings <blocking>,<important>,<minor> | --void)\n       node review.mts findings <base> <reviews file> --risk routine|elevated|critical [--round <n>]';
// The severities a review.findings raise may take a finding to.
const RAISES = ['Important', 'Blocking'];
// The bytes of changed file names a review.before input holds at most: an extension's check takes the input as one argument, which
// leaves room for the input's other fields.
const MAX_FILES_BYTES = MAX_EXT_INPUT - 4096;

// git's output in the checkout, trimmed; a failure is refused with git's own message.
function gitOut(git: string, args: string[]): string {
  try {
    return execFileSync(git, ['-c', 'core.fsmonitor=false', ...args], { env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true }).trim();
  } catch (e) {
    throw new Refused(`git ${args.join(' ')} failed: ${String((e as { stderr?: unknown }).stderr || (e as Error).message).trim()}`);
  }
}

// Appends text to file, never through a link or into a FIFO.
function append(file: string, text: string) {
  const fd = openSync(file, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 0o600);
  try { appendFileSync(fd, text); } finally { closeSync(fd); }
}

// The verdict command: one line for reviewer on HEAD.
function verdict(base: string, risk: Risk, reviewer: string, round: number, findings: Findings | null): void {
  const git = gitProgram();
  if (!git) throw new Refused('git not found on PATH');
  const top = gitOut(git, ['rev-parse', '--show-toplevel']);
  const gate = resolveConfig({ project: top }).flow.gates[risk];
  const headSha = gitOut(git, ['rev-parse', '--verify', 'HEAD^{commit}']);
  const line = { at: new Date().toISOString(), reviewer, round, verdict: verdictOf(findings), headSha, treeSha: gitOut(git, ['rev-parse', '--verify', `${headSha}^{tree}`]), baseSha: gitOut(git, ['merge-base', base, headSha]), ruleHash: ruleHashOf(risk, gate), ...(findings ? { findings } : {}) };
  kept(git, top, VERDICTS, VERDICTS);
  append(join(top, VERDICTS), `${JSON.stringify(line)}\n`);
  console.log(JSON.stringify(line));
}

// Keeps file, a path of the checkout top, out of commits: makes its folder and the one above, never through a link, then adds rule, file
// or a folder that holds it, to the repository's info/exclude where git does not ignore file yet. The check runs on file in its made
// folder, so a .gitignore rule that keeps a folder in counts. A session provider excludes rule before the worker starts, also where the
// git folder is read-only.
function kept(git: string, top: string, file: string, rule: string) {
  const folder = join(top, dirname(file));
  for (const f of [dirname(folder), folder]) {
    mkdirSync(f, { recursive: true });
    if (!lstatSync(f).isDirectory()) throw new Refused(`${f} is no folder`);
  }
  const ignored = () => { try { gitOut(git, ['-C', top, 'check-ignore', '-q', '--', file]); return true; } catch { return false; } };
  if (!ignored()) exclude(git, rule);
  if (!ignored()) throw new Refused(`${file} would enter commits: a .gitignore rule keeps it in; fix that first`);
}

// Adds path to the repository's info/exclude.
function exclude(git: string, path: string) {
  const exclude = resolve(gitOut(git, ['rev-parse', '--git-path', 'info/exclude']));
  let listed = '';
  // The workers share this git directory: a FIFO in its place must not make the read wait.
  let fd: number | undefined;
  try { fd = openSync(exclude, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Refused(`${exclude}: ${(e as Error).message}`); }
  if (fd !== undefined) {
    try {
      if (!fstatSync(fd).isFile()) throw new Refused(`${exclude} is no regular file`);
      listed = readFileSync(fd, 'utf8');
    } finally { closeSync(fd); }
  }
  const rule = `/${path}`;
  if (listed.split(/\r?\n/).includes(rule)) return;
  try {
    mkdirSync(dirname(exclude), { recursive: true });
    append(exclude, `${listed && !listed.endsWith('\n') ? '\n' : ''}${rule}\n`);
  } catch (e) { throw new Refused(`${exclude}: ${(e as Error).message}`); }
}

// Runs steps of point in the checkout top with input, each output, with what more record gives, written to POINT_FILES as
// <point>.<round>.<n>.json, and prints a warning for each step that does not pass. Returns the verdicts.
function runPoint<T extends Record<string, unknown>>(git: string, top: string, point: 'review.before' | 'review.findings', steps: PointStep[], input: Record<string, unknown>, round: number, record: (v: StepVerdict) => T): (StepVerdict & T)[] {
  return steps.map((step, i) => {
    const name = `${POINT_FILES}/${point}.${round}.${i + 1}.json`;
    kept(git, top, name, POINT_FILES);
    const v = { ...runStep(point, step, { point, ...input }, top) };
    const more = record(v);
    const fd = openSync(join(top, name), constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 0o600);
    try { writeFileSync(fd, `${JSON.stringify({ point, round, step: v.step, verdict: v.verdict, text: v.text, ...more })}\n`); } finally { closeSync(fd); }
    if (v.verdict !== 'pass') console.log(`${point}: ${shown(v.step)}: ${v.verdict === 'void' ? 'no verdict' : 'failed'}: ${shown(v.text) || 'no reason given'}`);
    return { ...v, ...more };
  });
}

// Text from a step on its way to the terminal, one line: a control or format character, a line break too, becomes a ?, so a step prints
// no line of its own, as a brief: or a raise line.
const shown = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');

type Raise = { id: string; severity: string; why?: string };
// Whether reviews names finding id, as a whole word: claude-1 is not named by claude-12.
const names = (reviews: string, id: string) => new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(reviews);
// The raises of verdict v of a review.findings step, each upward and of a finding the reviews name, and why each other one is refused.
function raisesOf(v: StepVerdict, reviews: string): { raise: Raise[]; refused: string[] } {
  const raise: Raise[] = [];
  const refused: string[] = [];
  const given: unknown = v.data['raise'] ?? [];
  for (const r of Array.isArray(given) ? given : [given]) {
    const { id, severity, why } = (r ?? {}) as Record<string, unknown>;
    if (typeof id !== 'string' || !REVIEWER.test(id) || typeof severity !== 'string' || (why !== undefined && typeof why !== 'string')) refused.push('a raise refused: it must be { id, severity, why }');
    else if (!RAISES.includes(severity)) refused.push(`raise of ${shown(id)} to ${shown(severity)} refused: a raise takes a finding to Important or Blocking, never lower`);
    else if (!names(reviews, id)) refused.push(`raise of ${shown(id)} refused: the reviews name no such finding`);
    else raise.push({ id, severity, ...(why ? { why } : {}) });
  }
  return { raise, refused };
}

// The findings command: runs the review.findings steps on the reviews in file and prints each raise they make, upward only.
function findings(base: string, file: string, risk: Risk, round: number): number {
  const git = gitProgram();
  if (!git) throw new Refused('git not found on PATH');
  const top = gitOut(git, ['rev-parse', '--show-toplevel']);
  let reviews: string;
  try { reviews = readFileSync(file, 'utf8'); } catch (e) { throw new Refused(`${file}: ${(e as Error).message}`); }
  const steps = resolveConfig({ project: top }).flow.points.review.findings;
  const head = gitOut(git, ['rev-parse', '--verify', 'HEAD^{commit}']);
  const ran = runPoint(git, top, 'review.findings', steps, { risk, round, base: gitOut(git, ['merge-base', base, head]), head, reviews }, round, (v) => raisesOf(v, reviews));
  for (const v of ran) {
    for (const why of v.refused) console.log(`review.findings: ${shown(v.step)}: ${why}`);
    for (const r of v.raise) console.log(`raise ${shown(r.id)} to at least ${r.severity} (${shown(v.step)})${r.why ? `: ${shown(r.why)}` : ''}`);
  }
  const failed = ran.filter((v) => v.verdict !== 'pass').length;
  if (failed && risk === 'critical') console.log(`review.findings: ${failed} of ${ran.length} steps did not pass, which fails a critical change's review`);
  return failed && risk === 'critical' ? 1 : 0;
}

// The before command: checks the gates as run does, runs the review.before steps and prints the brief every reviewer gets: brief with
// the text of each step that passed under `## Context from review.before`, in a new folder below the temp folder, or brief itself
// without such text. A step that does not pass stops a critical change's review.
function before(base: string, brief: string, risk: Risk, round: number, blockingFixed: boolean) {
  const git = gitProgram();
  if (!git) throw new Refused('git not found on PATH');
  const top = gitOut(git, ['rev-parse', '--show-toplevel']);
  const config = resolveConfig({ project: top });
  const refused = refusal(risk, config.flow.gates[risk], round, blockingFixed);
  if (refused) throw new Refused(refused);
  let text: string;
  try { text = readFileSync(brief, 'utf8'); } catch (e) { throw new Refused(`${brief}: ${(e as Error).message}`); }
  const steps = config.flow.points.review.before;
  if (!steps.length) { console.log(`brief: ${brief}`); return; }
  const head = gitOut(git, ['rev-parse', '--verify', 'HEAD^{commit}']);
  let names: string[];
  try {
    names = execFileSync(git, ['-c', 'core.fsmonitor=false', 'diff', '--name-only', '-z', `${base}...HEAD`, '--'], { env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 << 20, timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true }).split('\0').filter(Boolean);
  } catch (e) {
    throw new Refused(`git diff ${base}...HEAD failed: ${String((e as { stderr?: unknown }).stderr || (e as Error).message).trim()}`);
  }
  let bytes = 2, listed = 0;
  while (listed < names.length && (bytes += Buffer.byteLength(JSON.stringify(names[listed])) + 1) <= MAX_FILES_BYTES) listed++;
  const files = { files: names.slice(0, listed), ...(listed < names.length ? { filesLeftOut: names.length - listed } : {}) };
  const ran = runPoint(git, top, 'review.before', steps, { risk, round, base: gitOut(git, ['merge-base', base, head]), head, ...files }, round, () => ({}));
  const failed = ran.filter((v) => v.verdict !== 'pass').length;
  if (failed && risk === 'critical') throw new Refused(`review.before: ${failed} of ${ran.length} steps did not pass, which stops a critical change's review: no review ran`);
  const context = ran.filter((v) => v.verdict === 'pass' && v.text.trim()).map((v) => `### ${shown(v.step)}\n\n${v.text.trim()}`).join('\n\n');
  if (!context) { console.log(`brief: ${brief}`); return; }
  const out = join(mkdtempSync(join(tmpdir(), 'cedarloom-brief-')), 'brief.md');
  writeFileSync(out, `${text.trimEnd()}\n\n## Context from review.before\n\n${context}\n`, { flag: 'wx', mode: 0o600 });
  console.log(`brief: ${out}`);
}

// Why gate, the flow.gates of risk, refuses the review run of round (0: the review; n: the recheck of fix round n), or null.
function refusal(risk: Risk, gate: Gate, round: number, blockingFixed: boolean): string | null {
  const key = `flow.gates.${risk}`;
  if (gate.review === 0) return `a ${risk} change gets no review (${key}.review is 0)`;
  if (round > gate.fixRounds) return `fix round ${round} is past the ${gate.fixRounds} a ${risk} change allows (${key}.fixRounds): the findings left go to the owner`;
  if (round > 0 && gate.recheck === 'never') return `a ${risk} change gets no recheck (${key}.recheck is never)`;
  if (round > 0 && gate.recheck === 'blocking' && !blockingFixed) return `a ${risk} change gets a recheck only after a fix round that fixed a Blocking finding (${key}.recheck is blocking); --blocking-fixed says it did`;
  return null;
}

// One reviewer to run: its name, its program's name and arguments, and whether review.txt is its stdin (a candidate, with its agent)
// or not (a command's run line, which reads the file itself).
type Run = { name: string; command: string; args: string[]; stdin: boolean; agent?: Agent };
type Ran = { name: string; code: number | string; stdout: string; stderr: string };
type Pick = Parameters<typeof pickReviewer>;

// A reviewer's effective grade row on agent, where it is a grade and agent has one (an unlisted session agent or a routed OpenCode model).
const gradeRow = (r: Reviewer, agent: Agent, grades: Pick[2], routes: NonNullable<Pick[5]>) =>
  'candidates' in r && r.grade !== undefined ? rowOn(grades, agent, r.grade, routes) : undefined;

// A reviewer as a run, or as the name of a review agent the session runs as a subagent, past the skipped agents and candidates.
function plan(r: Reviewer, agent: Agent, grades: Pick[2], skip: string[], read: Pick[3], routes: NonNullable<Pick[5]>): Run | string {
  if (!('candidates' in r)) return { name: commandLabel(r), command: 'sh', args: ['-c', r.run], stdin: false };
  const out = (x: (typeof r.candidates)[number]) => skip.includes(x.agent) || skip.includes(described(x));
  const left = r.candidates.filter((x) => !out(x));
  const row = gradeRow(r, agent, grades, routes);
  // A skipped session agent, or its skipped grade row (listed or synthesized), loses that row too, which pickReviewer would otherwise put first.
  const dropOwn = skip.includes(agent) || (row !== undefined && out(row));
  const own = dropOwn ? Object.fromEntries(Object.entries(grades).filter(([a]) => a !== agent)) : grades;
  const c = pickReviewer({ ...r, candidates: left }, agent, own, read, process.env, routes);
  if (c === undefined && (dropOwn || left.length < r.candidates.length)) throw new Refused(`reviewer ${r.candidates.map(described).join(' or ')}: no candidate left past --skip ${skip.join(', ')}: no review ran`);
  if (c === null) throw new Refused(`reviewer ${r.candidates.map(described).join(' or ')} ${SANDBOXED_REVIEW}: no review ran`);
  if (c?.run && c.agent !== agent) return { name: described(c), command: c.run[0] as string, args: c.run.slice(1), stdin: true, agent: c.agent };
  return c ? described(c) : `review agent ${defaultModel(agent)}`;
}

// When a reset time names: an ISO time, or that it names none.
const resets = (at: number | null) => (at === null ? 'no reset time named' : `resets ${new Date(at).toISOString()}`);

// Runs one reviewer in folder; a program that is missing or does not start ends with its error instead of an exit code.
function start(run: Run, folder: string): Promise<Ran> {
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  const done = (code: number | string): Ran => ({ name: run.name, code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
  const file = program(run.command);
  if (!file) return Promise.resolve(done(`not started: ${run.command} not found on PATH`));
  const input = run.stdin ? openSync(join(folder, 'review.txt'), 'r') : 'ignore';
  return new Promise((resolve) => {
    const child = spawn(file, run.args, { cwd: folder, env: gitEnv(), stdio: [input, 'pipe', 'pipe'], windowsHide: true });
    if (typeof input === 'number') closeSync(input);
    child.stdout?.on('data', (b: Buffer) => out.push(b));
    child.stderr?.on('data', (b: Buffer) => err.push(b));
    child.on('error', (e) => resolve(done(`not started: ${e.message}`)));
    child.on('close', (code, signal) => resolve(done(code ?? `signal ${signal}`)));
  });
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { agent: { type: 'string', default: 'claude' }, risk: { type: 'string' }, round: { type: 'string', default: '0' }, 'blocking-fixed': { type: 'boolean', default: false }, skip: { type: 'string', multiple: true, default: [] }, reviewer: { type: 'string' }, findings: { type: 'string' }, void: { type: 'boolean', default: false } } });
  const [command, base = '', brief = ''] = positionals;
  if (command === 'findings') {
    if (positionals.length !== 3 || !base || base.startsWith('-') || !RISKS.includes(values.risk as Risk) || !/^\d{1,2}$/.test(values.round)) throw new Refused(USAGE);
    return findings(base, brief, values.risk as Risk, Number(values.round));
  }
  if (command === 'before') {
    if (positionals.length !== 3 || !base || base.startsWith('-') || !RISKS.includes(values.risk as Risk) || !/^\d{1,2}$/.test(values.round)) throw new Refused(USAGE);
    before(base, brief, values.risk as Risk, Number(values.round), values['blocking-fixed']);
    return 0;
  }
  if (command === 'verdict') {
    const counts = /^(\d{1,4}),(\d{1,4}),(\d{1,4})$/.exec(values.findings ?? '');
    const reviewer = values.reviewer ?? '';
    if (positionals.length !== 2 || !base || base.startsWith('-') || !RISKS.includes(values.risk as Risk) || !/^\d{1,2}$/.test(values.round) || !REVIEWER.test(reviewer) || (values.void ? values.findings !== undefined : !counts)) throw new Refused(USAGE);
    verdict(base, values.risk as Risk, reviewer, Number(values.round), counts ? { blocking: Number(counts[1]), important: Number(counts[2]), minor: Number(counts[3]) } : null);
    return 0;
  }
  const agent = values.agent as Agent;
  const risk = values.risk as Risk;
  // A base that starts with - would be read as an option of git diff.
  if (command !== 'run' || positionals.length !== 3 || !base || base.startsWith('-') || !AGENTS.includes(agent) || !RISKS.includes(risk) || !/^\d{1,2}$/.test(values.round)) throw new Refused(USAGE);
  const config = resolveConfig({ project: '.', listAgents: true });
  const refused = refusal(risk, config.flow.gates[risk], Number(values.round), values['blocking-fixed']);
  if (refused) throw new Refused(refused);
  let text: string;
  try { text = readFileSync(brief, 'utf8'); } catch (e) { throw new Refused(`${brief}: ${(e as Error).message}`); }
  const git = gitProgram();
  if (!git) throw new Refused('git not found on PATH');
  let diff: string;
  try {
    diff = execFileSync(git, ['-c', 'core.fsmonitor=false', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', `${base}...HEAD`, '--'], { env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 << 20, timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true });
  } catch (e) {
    throw new Refused(`git diff ${base}...HEAD failed: ${String((e as { stderr?: unknown }).stderr || (e as Error).message).trim()}`);
  }
  const read: Pick[3] = (list) => readAccounts(list, accountsMap(config.accounts));
  // OpenCode grade routes, found once for both --skip validation and pickReviewer.
  let found: Record<string, string | null> | undefined;
  const routed: NonNullable<Pick[5]> = () => (found ??= openRoutes([...new Set(GRADES.flatMap((g) => (config.grades.opencode?.[g] ?? []).map((row) => row.model)))]));
  const reviewers = config.models.levels?.review?.[risk] ?? config.models.review;
  const named = reviewers.flatMap((r) => {
    if (!('candidates' in r)) return [];
    const row = gradeRow(r, agent, config.grades, routed);
    return [...r.candidates, ...(row ? [row] : [])].map(described);
  });
  const unknown = values.skip.find((s) => !(AGENTS as readonly string[]).includes(s) && !named.includes(s));
  if (unknown !== undefined) throw new Refused(`--skip ${unknown}: names no agent and no candidate of the ${risk} reviewers\n${USAGE}`);
  // Every reviewer is planned before anything runs, so a refused one stops the call first.
  const first = reviewers.map((r) => plan(r, agent, config.grades, values.skip, read, routed));
  // A new, empty folder below the temp folder, where the watcher counts a worker's reviewer sessions; it stays for them.
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-review-'));
  writeFileSync(join(folder, 'review.txt'), `${text.trimEnd()}\n\n${diff}`, { flag: 'wx' });
  console.log(`review.txt: ${join(folder, 'review.txt')}`);
  const subagent = (name: string) => console.log(`== ${name}: review agent, run it as a subagent`);
  for (const p of first) if (typeof p === 'string') subagent(p);
  const skipped: string[] = [];
  // Each reviewer prints as it ends, so a call stopped later keeps the reviews already done. One whose candidate ends at its usage
  // limit goes on with its next candidate, which may be a review agent; with none left it blocks nothing.
  const ran = await Promise.all(reviewers.map(async (r, i) => {
    const skip = [...values.skip];
    for (let p = first[i] as Run | string; ;) {
      if (typeof p === 'string') { if (p !== first[i]) subagent(p); return 0; }
      const run = await start(p, folder);
      const provider = p.agent && providerOf(p.agent);
      const limit = provider ? provider.limitOf(run.stdout, Date.now()) : null;
      if (limit) {
        console.log(`== ${run.name}: skipped at its usage limit, ${resets(limit.resetsAt)}`);
        skipped.push(`${run.name} (${resets(limit.resetsAt)})`);
        skip.push(p.agent as Agent);
        try { p = plan(r, agent, config.grades, skip, read, routed); } catch (e) {
          if (!(e instanceof Refused)) throw e;
          console.log(`== ${run.name}: no candidate left past the usage limits: this reviewer runs no review`);
          return 0;
        }
        continue;
      }
      // An agent candidate that ends well with no review in its output, as agy when it denied a tool, reviewed nothing: it fails the call,
      // its output printed. A command's output is its review, which a check that finds nothing may leave empty.
      const review = run.code === 0 ? provider?.reviewAnswer?.(run.stdout) : undefined;
      if (review !== undefined && !review?.trim()) {
        console.log(`== ${run.name}: exit 0 without a review\n${run.stdout.trimEnd()}`);
        if (run.stderr) console.log(`-- stderr\n${run.stderr.trimEnd()}`);
        return 1;
      }
      const answer = review ?? run.stdout;
      console.log(`== ${run.name}: exit ${run.code}`);
      if (answer) console.log(answer.trimEnd());
      if (run.stderr) console.log(`-- stderr\n${run.stderr.trimEnd()}`);
      return run.code;
    }
  }));
  if (skipped.length) console.log(`skipped at the usage limit: ${skipped.join('; ')}`);
  return ran.every((code) => code === 0) ? 0 : 1;
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  main().then((code) => { process.exitCode = code; }, (error: unknown) => {
    const code = (error as { code?: unknown }).code;
    if (!(error instanceof Refused) && code !== 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && code !== 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw error;
    console.error((error as Error).message);
    process.exitCode = 2;
  });
}
