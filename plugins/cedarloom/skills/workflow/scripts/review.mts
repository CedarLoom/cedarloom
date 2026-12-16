// Usage: node review.mts run <base> <brief file> --risk routine|elevated|critical [--round <n>] [--blocking-fixed] [--agent claude|codex|antigravity|opencode] [--skip <agent>]...
// Run in the repository's checkout. --round 0 (the default) is the review of the branch, --round n the recheck of fix round n's diff,
// which the config's flow.gates allow per risk class: any round where review is 0, a round past fixRounds, or a recheck the recheck rule
// leaves out (at blocking, one after a round that fixed no Blocking finding, which --blocking-fixed says it did), is refused with exit 2
// before anything runs. Makes a new folder below the temp folder ($TMPDIR), writes the brief and then `git diff <base>...HEAD` to
// review.txt there, and runs in it, in parallel, each configured reviewer that runs by a run line (config.mts . --json): a command, and a
// candidate that pickReviewer() picks on the agent (claude without --agent) from another agent. A reviewer it picks on the agent itself, or
// none, is a review agent: the session runs it as a subagent, and this script names it. --skip leaves each named agent's candidates
// out of the pick, so the next candidate takes over from a reviewer that could not run; a reviewer with none left is refused. Prints the path of review.txt, then each
// reviewer's name, its exit code, and its output and errors. Exit 1 when a reviewer exits non-zero or cannot start; exit 2 on a usage
// error, a round flow.gates refuse, a brief it cannot read, a refused config, a failed diff, or a reviewer whose every candidate the sandbox leaves out (config.mts
// pickReviewer). The reviewers run in the call's process group: stopping the group
// stops them.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gitProgram, program } from '../../../core/git.mts';
import { AGENTS, type Agent } from '../../../providers/agent/contract.mts';
import { RISKS, type Gate, type Risk } from '../../../core/flow.mts';
import { readAccounts } from '../../../providers/accounts/run.mts';
import { accountsMap, commandLabel, defaultModel, described, gitEnv, pickReviewer, Refused, resolveConfig, SANDBOXED_REVIEW, type Reviewer } from '../../../core/config.mts';
import { help } from '../../../core/help.mts';

const USAGE = 'usage: node review.mts run <base> <brief file> --risk routine|elevated|critical [--round <n>] [--blocking-fixed] [--agent claude|codex|antigravity|opencode] [--skip <agent>]...';

// Why gate, the flow.gates of risk, refuses the review run of round (0: the review; n: the recheck of fix round n), or null.
function refusal(risk: Risk, gate: Gate, round: number, blockingFixed: boolean): string | null {
  const key = `flow.gates.${risk}`;
  if (gate.review === 0) return `a ${risk} change gets no review (${key}.review is 0)`;
  if (round > gate.fixRounds) return `fix round ${round} is past the ${gate.fixRounds} a ${risk} change allows (${key}.fixRounds): the findings left go to the owner`;
  if (round > 0 && gate.recheck === 'never') return `a ${risk} change gets no recheck (${key}.recheck is never)`;
  if (round > 0 && gate.recheck === 'blocking' && !blockingFixed) return `a ${risk} change gets a recheck only after a fix round that fixed a Blocking finding (${key}.recheck is blocking); --blocking-fixed says it did`;
  return null;
}

// One reviewer to run: its name, its program's name and arguments, and whether review.txt is its stdin (a candidate) or not (a
// command's run line, which reads the file itself).
type Run = { name: string; command: string; args: string[]; stdin: boolean };
type Ran = { name: string; code: number | string; stdout: string; stderr: string };

// Each reviewer as a run, or as the name of a review agent the session runs as a subagent.
function plan(reviewers: Reviewer[], agent: Agent, grades: Parameters<typeof pickReviewer>[2], skip: string[], accounts?: Parameters<typeof accountsMap>[0]): { runs: Run[]; agents: string[] } {
  const runs: Run[] = [];
  const agents: string[] = [];
  const read = (list: Parameters<typeof readAccounts>[0]) => readAccounts(list, accountsMap(accounts));
  for (const r of reviewers) {
    if (!('candidates' in r)) {
      runs.push({ name: commandLabel(r), command: 'sh', args: ['-c', r.run], stdin: false });
      continue;
    }
    const left = r.candidates.filter((x) => !skip.includes(x.agent));
    // A skipped session agent loses its grade row too, which pickReviewer would otherwise put first.
    const own = skip.includes(agent) ? Object.fromEntries(Object.entries(grades).filter(([a]) => a !== agent)) : grades;
    const c = pickReviewer({ ...r, candidates: left }, agent, own, read);
    if (c === undefined && (skip.includes(agent) || left.length < r.candidates.length)) throw new Refused(`reviewer ${r.candidates.map(described).join(' or ')}: no candidate left past --skip ${skip.join(', ')}: no review ran`);
    if (c === null) throw new Refused(`reviewer ${r.candidates.map(described).join(' or ')} ${SANDBOXED_REVIEW}: no review ran`);
    if (c?.run && c.agent !== agent) runs.push({ name: described(c), command: c.run[0] as string, args: c.run.slice(1), stdin: true });
    else agents.push(c ? described(c) : `review agent ${defaultModel(agent)}`);
  }
  return { runs, agents };
}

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
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { agent: { type: 'string', default: 'claude' }, risk: { type: 'string' }, round: { type: 'string', default: '0' }, 'blocking-fixed': { type: 'boolean', default: false }, skip: { type: 'string', multiple: true, default: [] } } });
  const [command, base = '', brief = ''] = positionals;
  const agent = values.agent as Agent;
  const risk = values.risk as Risk;
  // A base that starts with - would be read as an option of git diff.
  if (command !== 'run' || positionals.length !== 3 || !base || base.startsWith('-') || !AGENTS.includes(agent) || !RISKS.includes(risk) || !/^\d{1,2}$/.test(values.round) || !values.skip.every((a) => (AGENTS as readonly string[]).includes(a))) throw new Refused(USAGE);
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
  const { runs, agents } = plan(config.models.levels?.review?.[risk] ?? config.models.review, agent, config.grades, values.skip, config.accounts);
  // A new, empty folder below the temp folder, where the watcher counts a worker's reviewer sessions; it stays for them.
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-review-'));
  writeFileSync(join(folder, 'review.txt'), `${text.trimEnd()}\n\n${diff}`, { flag: 'wx' });
  console.log(`review.txt: ${join(folder, 'review.txt')}`);
  for (const name of agents) console.log(`== ${name}: review agent, run it as a subagent`);
  // Each reviewer prints as it ends, so a call stopped later keeps the reviews already done.
  const ran = await Promise.all(runs.map((run) => start(run, folder).then((r) => {
    console.log(`== ${r.name}: exit ${r.code}`);
    if (r.stdout) console.log(r.stdout.trimEnd());
    if (r.stderr) console.log(`-- stderr\n${r.stderr.trimEnd()}`);
    return r.code;
  })));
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
