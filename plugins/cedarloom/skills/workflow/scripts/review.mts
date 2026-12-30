// Usage: node review.mts before <base> <brief file> --risk low|medium|high|critical [--round <n>] [--blocking-fixed] [--rejected]
//        node review.mts run <base> <brief file> --risk low|medium|high|critical [--round <n>] [--blocking-fixed] [--rejected] [--agent claude|codex|antigravity|opencode|copilot] [--skip <agent>|<candidate>]...
//        node review.mts verdict <base> --risk low|medium|high|critical --reviewer <name> [--round <n>] [--loop <prefix> [--earlier <id>,...]] (--findings <file> [--surface <path>... | --no-surface] | --needs-human <reason> | --void)
//        node review.mts findings <base> <reviews file> --risk low|medium|high|critical [--round <n>]
// Run in the repository's checkout. --round 0 (the default) is the review of the branch, --round n the recheck of fix round n's diff,
// which the config's flow.gates allow per risk class: any round where review is 0, a round past fixRounds, or a recheck the recheck rule
// leaves out (at blocking, one after a round that fixed no Blocking finding and rejected none, which --blocking-fixed and --rejected say), is refused with exit 2
// before anything runs. before, which the session runs first, checks the same gates, then runs each flow.points.review.before step
// (packages/flow/src/point-step.mts) in the checkout with { point, risk, round, base, head, files } (the merge base, HEAD and the changed files): a step
// that does not pass prints a warning, and at critical stops the call with exit 2. It prints `brief: <file>`, the brief every reviewer gets:
// the brief with each passing step's text under `## Context from review.before`, written to a new folder below the temp folder, or the
// brief file itself without such text. run makes a new folder below the temp folder ($TMPDIR), writes the brief, a line with
// the checkout's path and then `git diff <base>...HEAD` to review.txt there, and runs in it, in parallel, each configured reviewer that runs by a run line (config.mts . --json): a command, and a
// candidate that pickReviewer() picks on the agent (claude without --agent) from another agent. A reviewer it picks on the agent itself, or
// none, is a review agent: the session runs it as a subagent, and this script names it. --skip leaves each named agent's candidates,
// or the one candidate named as this script prints it (codex gpt-x high), out of the pick, so the next candidate takes over from a
// reviewer that could not run while a reviewer on another candidate of that agent keeps it; a reviewer with none left is refused. A
// candidate whose run ends at its agent's usage limit, as the agent's own error record says (limitOf), is skipped the same way, and the
// next one runs; so is one whose agent does not offer its model at that moment, as its list of models leaves the model out before the
// run or the agent refuses it in the run (unoffered), that candidate alone. One with none left
// after such skips runs no review and blocks nothing. Prints the path of review.txt, then each reviewer's name, its exit code, and its
// review (else its output) and errors, each skipped candidate with its reason (a limit's reset time), and last one line per reason
// naming every candidate it skipped. Exit 1 when a reviewer exits non-zero, cannot start or, as an agent candidate, ends without a
// review, other than at its usage limit or on a model not offered; exit 2 on a usage error, a round flow.gates refuse, a brief it cannot read, a
// refused config, a failed diff, or a reviewer whose every candidate the sandbox leaves out (config.mts pickReviewer). The reviewers
// run in the call's process group: stopping the group stops them.
// verdict appends one reviewer's verdict on the branch to .cedarloom/verdicts.jsonl in the checkout (packages/config/src/verdict.mts): void with --void
// (its context compacted), needs-human for a missing rule or uncovered public surface, else fail on any Blocking or Important finding taken, else pass, bound to HEAD, its tree, the merge base of
// <base> and HEAD, and the hash of the risk class's flow.gates. It keeps the file out of commits by the repository's info/exclude,
// prints the line, and exits 2 on a usage error, a refused config or a failed git call. The watcher records each line at a job's end.
// With the config's reviewSpecs, --findings needs a statement on new public surface, --surface for each path that adds some or --no-surface,
// which the line holds as surface; the call refuses one without it (exit 2) and records nothing. Without reviewSpecs both do nothing.
// --findings names a JSON list of the reviewer's findings, taken and rejected, each { id, severity, file, line, text, taken }: the line
// holds it, and findings (taken) and raised (all) are counted from it. Past 50 findings or 200 characters of a text it is cut with a
// note, and control characters become spaces; the counts stay those of the whole list. Each finding gets a key from its file and the
// text of its line at HEAD, so it keeps it when the line moves; a recheck's finding with an earlier one's id and file keeps that key, as does
// one of a review loop of a flow run. --loop <prefix> is a round of such a loop: a finding's id is one of --earlier, the findings of the rounds
// before, or a new one, <prefix>-<n>; the call refuses any other (exit 2) and records nothing.
// findings runs each flow.points.review.findings step on the reviews in <reviews file>, after the session merged them, with { point, risk,
// round, base, head, reviews }. A step's verdict may hold raise: [{ id, severity, why }], each taking finding id to at least severity,
// Important or Blocking: it prints `raise <id> to at least <severity>`; a raise to another severity is refused, so no finding goes down.
// A step that does not pass prints a warning, and at critical the call exits 1. Each step's output, of before and findings alike, goes to
// .cedarloom/points/<point>.<round>.<n>.json in the checkout, kept out of commits, which the watcher records in the job's run journal.
// Both run steps the project config may set, as the gate does: they run as the repository's code.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { parseArgs } from 'node:util';
import { gitProgram, program } from '@cedarloom/shared/git';
import { agent as providerOf } from '@cedarloom/hosts/agent/contract';
import { AGENTS, DEFAULT_AGENT, HOSTS, type Agent } from '@cedarloom/hosts/registry';
import { RISKS, type Risk } from '@cedarloom/shared/ranks';
import { type Gate, type PointStep } from '@cedarloom/config/flow';
import { appendTo, fileList, gitOut, keptOut, runStep, writePoint, type StepVerdict } from '@cedarloom/flow/point-step';
import { openRoutes, readAccounts } from '@cedarloom/config/provider-reads';
import { accountsMap, commandLabel, defaultModel, described, gitEnv, GRADES, listedModels, pickReviewer, Refused, resolveConfig, plainFile, rowsOn, SANDBOXED_REVIEW, type Reviewer, withEffort } from '@cedarloom/config/config';
import { help } from '@cedarloom/shared/help';
import { countsOf, FINDING_ID, isFindingFile, isSurface, MAX_FINDING_TEXT, MAX_FINDINGS, MAX_SURFACE, parseVerdict, REVIEWER, ruleHashOf, SEVERITIES, verdictOf, VERDICTS, type Finding } from '@cedarloom/config/verdict';

const USAGE = 'usage: node review.mts before <base> <brief file> --risk low|medium|high|critical [--round <n>] [--blocking-fixed] [--rejected]\n       node review.mts run <base> <brief file> --risk low|medium|high|critical [--round <n>] [--blocking-fixed] [--rejected] [--agent claude|codex|antigravity|opencode|copilot] [--skip <agent>|<candidate>]...\n       node review.mts verdict <base> --risk low|medium|high|critical --reviewer <name> [--round <n>] [--loop <prefix> [--earlier <id>,...]] (--findings <file> [--surface <path>... | --no-surface] | --needs-human <reason> | --void)\n       node review.mts findings <base> <reviews file> --risk low|medium|high|critical [--round <n>]';
// The severities a review.findings raise may take a finding to.
const RAISES = ['Important', 'Blocking'];
const SPEC_BYTES = 65536;

// A finding as the file of --findings gives it, its key not yet set.
type Given = Omit<Finding, 'key'>;

// The findings of file, their control characters spaces; a malformed one is refused, so no count misses it.
function givenIn(file: string): Given[] {
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Refused(`--findings ${file}: ${(e as Error).message}`); }
  if (!Array.isArray(raw)) throw new Refused(`--findings ${file}: it holds no JSON list`);
  const ids = new Set<string>();
  return raw.map((f: Partial<Record<keyof Given, unknown>> | null, i) => {
    const wrong = (key: string) => new Refused(`--findings ${file}: findings[${i}].${key} is missing or malformed`);
    const { id, severity, file: path, line = null, text, taken } = f ?? {};
    // One id twice would give two findings one earlier key.
    if (typeof id !== 'string' || !FINDING_ID.test(id) || ids.has(id)) throw wrong('id');
    ids.add(id);
    if (!(SEVERITIES as readonly unknown[]).includes(severity)) throw wrong('severity');
    if (!isFindingFile(path)) throw wrong('file');
    if (line !== null && !(Number.isSafeInteger(line) && (line as number) > 0)) throw wrong('line');
    const plain = typeof text === 'string' ? text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim() : '';
    if (!plain) throw wrong('text');
    if (typeof taken !== 'boolean') throw wrong('taken');
    return { id, severity: severity as Given['severity'], file: posix.normalize(path), line: line as number | null, text: plain, taken };
  });
}

// The findings the line holds, at most MAX_FINDINGS, the taken and most severe first, each text cut; a note says what was cut.
function cutOf(list: Given[]): Given[] {
  const rank = (f: Given) => (f.taken ? 0 : SEVERITIES.length) + SEVERITIES.indexOf(f.severity);
  const kept = list.toSorted((a, b) => rank(a) - rank(b)).slice(0, MAX_FINDINGS);
  if (list.length > kept.length) console.error(`--findings: ${list.length - kept.length} findings past ${MAX_FINDINGS} left out; the counts hold them`);
  return kept.map((f) => {
    const chars = Array.from(f.text);
    if (chars.length <= MAX_FINDING_TEXT) return f;
    console.error(`--findings: the text of ${f.id} cut to ${MAX_FINDING_TEXT} characters`);
    return { ...f, text: `${chars.slice(0, MAX_FINDING_TEXT - 1).join('')}…` };
  });
}

// The keys of the findings of reviewer in the earlier lines of the checkout's verdicts file, by id and file.
function earlierKeys(top: string, reviewer: string): Map<string, string> {
  const lines = (plainFile(join(top, VERDICTS)) ?? '').split('\n').map(parseVerdict);
  return new Map(lines.flatMap((v) => (typeof v !== 'string' && v.reviewer === reviewer ? (v.items ?? []).map((f) => [`${f.id} ${f.file}`, f.key] as const) : [])));
}

// The text of line of file at head, or null where head holds no such line.
function lineAt(git: string, top: string, head: string, file: string, line: number): string | null {
  let text: string;
  try {
    text = execFileSync(git, ['-C', top, '-c', 'core.fsmonitor=false', 'cat-file', 'blob', `${head}:${file}`], { env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true });
  } catch { return null; }
  return text.split('\n')[line - 1]?.trim() || null;
}

// The findings with their keys: the earlier one of the same id and file, else one of the file and the text of its line at head (its
// own text where head holds no such line). Two findings of one list on one line get keys of their own.
// shortcut: across rounds and checkouts a key follows the line, so two defects that trade places on one line, or identical lines of one
// file, can be taken for each other; add the recorded keys of the pull request to the recheck's brief once that misleads a loop.
function keyed(git: string, top: string, head: string, list: Given[], earlier: Map<string, string>): Finding[] {
  const used = new Set(list.flatMap((f) => earlier.get(`${f.id} ${f.file}`) ?? []));
  return list.map((f) => {
    let key = earlier.get(`${f.id} ${f.file}`);
    if (key === undefined) {
      const at = (f.line !== null && lineAt(git, top, head, f.file, f.line)) || f.text;
      for (let n = 0; key === undefined || used.has(key); n++) key = createHash('sha256').update(JSON.stringify([f.file, at, ...(n ? [n] : [])])).digest('hex').slice(0, 16);
      used.add(key);
    }
    return { key, ...f };
  });
}

// The verdict command: one line for reviewer on HEAD.
function verdict(base: string, risk: Risk, reviewer: string, round: number, given: Given[] | null, reason: string | undefined, surface: string[] | undefined, again: boolean): void {
  const git = gitProgram();
  if (!git) throw new Refused('git not found on PATH');
  const top = gitOut(git, ['rev-parse', '--show-toplevel']);
  const config = resolveConfig({ project: top });
  // A repository without reviewSpecs has not opted in.
  const declared = config.reviewSpecs && given ? surface : undefined;
  if (config.reviewSpecs && given && !declared) throw new Refused('reviewSpecs is set, so the verdict must say what new public surface the change adds: --surface <path> for each path that adds a command, option, config key or API, or --no-surface where none does');
  if (declared && !isSurface(declared)) throw new Refused(`--surface: give at most ${MAX_SURFACE} paths relative to the repository; a folder stands for the files in it`);
  const gate = config.flow.gates[risk];
  const headSha = gitOut(git, ['rev-parse', '--verify', 'HEAD^{commit}']);
  const baseSha = gitOut(git, ['merge-base', base, headSha]);
  const findings = given && countsOf(given.filter((f) => f.taken));
  // A taken Blocking or Important finding stays a fail the fix round works on.
  if (declared?.length && verdictOf(findings) !== 'fail') {
    const links = linkedSpecs(git, config.reviewSpecs, baseSha, declared);
    const missing = declared.find((path) => !links.get(path)?.length);
    if (missing !== undefined) reason = `No spec for new public surface in ${shown(missing).slice(0, 150)}`;
  }
  keptOut(git, top, VERDICTS, VERDICTS);
  const counts: Record<string, unknown> = {};
  if (!reason && given) {
    const items = keyed(git, top, headSha, cutOf(given), again ? earlierKeys(top, reviewer) : new Map());
    Object.assign(counts, { findings, raised: countsOf(given), items, ...(given.length > items.length ? { cut: given.length - items.length } : {}) });
  }
  const line = { at: new Date().toISOString(), reviewer, round, verdict: reason ? 'needs-human' : verdictOf(findings), ...(reason ? { reason } : {}), headSha, treeSha: gitOut(git, ['rev-parse', '--verify', `${headSha}^{tree}`]), baseSha, ruleHash: ruleHashOf(risk, gate), ...(declared ? { surface: declared } : {}), ...counts };
  appendTo(join(top, VERDICTS), `${JSON.stringify(line)}\n`);
  console.log(JSON.stringify(line));
}

// Runs steps of point in the checkout top with input, each output, with what more record gives, written to POINT_FILES as
// <point>.<round>.<n>.json, and prints a warning for each step that does not pass. Returns the verdicts.
function runPoint<T extends Record<string, unknown>>(git: string, top: string, point: 'review.before' | 'review.findings', steps: PointStep[], input: Record<string, unknown>, round: number, record: (v: StepVerdict) => T): (StepVerdict & T)[] {
  return steps.map((step, i) => {
    const v = { ...runStep(point, step, { point, ...input }, top) };
    const more = record(v);
    writePoint(git, top, `${point}.${round}.${i + 1}.json`, { point, round, step: v.step, verdict: v.verdict, text: v.text, ...more });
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

// Specs mirror file and directory names. List committed names once, then read only matching blobs, never worktree links.
// They come from the merge base, so a change cannot bring the spec that covers it.
function linkedSpecs(git: string, folder: string, at: string, names: string[]) {
  const links = new Map<string, string[]>();
  if (!folder) return links;
  const root = folder.replace(/\/$/, '');
  const files = new Set(gitOut(git, ['ls-tree', '-rz', '--full-tree', at, '--', `:(top,literal)${root}`]).split('\0').filter((row) => row.startsWith('100')).map((row) => row.slice(row.indexOf('\t') + 1)));
  for (const name of names) {
    let path = root;
    const matches = [];
    for (const part of name.split('/')) {
      path += '/' + part;
      if (files.has(path + '.md')) matches.push(path + '.md');
    }
    links.set(name, matches);
  }
  return links;
}

const reviewersOf = (config: ReturnType<typeof resolveConfig>, risk: Risk): Reviewer[] => config.models.levels?.review?.[risk] ?? config.models.review;

// The before command: checks the gates as run does, runs the review.before steps and prints the brief every reviewer gets: brief with
// the text of each step that passed under `## Context from review.before`, in a new folder below the temp folder, or brief itself
// without such text. A step that does not pass stops a critical change's review.
function before(base: string, brief: string, risk: Risk, round: number, blockingFixed: boolean, rejected: boolean) {
  const git = gitProgram();
  if (!git) throw new Refused('git not found on PATH');
  const top = gitOut(git, ['rev-parse', '--show-toplevel']);
  const config = resolveConfig({ project: top });
  const refused = refusal(risk, config.flow.gates[risk], round, blockingFixed || rejected);
  if (refused) throw new Refused(refused);
  let text: string;
  try { text = readFileSync(brief, 'utf8'); } catch (e) { throw new Refused(`${brief}: ${(e as Error).message}`); }
  reviewersOf(config, risk);
  const steps = config.flow.points.review.before;
  if (!steps.length && !config.reviewSpecs) { console.log(`brief: ${brief}`); return; }
  const head = gitOut(git, ['rev-parse', '--verify', 'HEAD^{commit}']);
  let names: string[];
  try {
    names = execFileSync(git, ['-c', 'core.fsmonitor=false', 'diff', '--name-only', '-z', `${base}...HEAD`, '--'], { env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 << 20, timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true }).split('\0').filter(Boolean);
  } catch (e) {
    throw new Refused(`git diff ${base}...HEAD failed: ${String((e as { stderr?: unknown }).stderr || (e as Error).message).trim()}`);
  }
  const mergeBase = gitOut(git, ['merge-base', base, head]);
  const ran = runPoint(git, top, 'review.before', steps, { risk, round, base: mergeBase, head, ...fileList(names) }, round, () => ({}));
  const failed = ran.filter((v) => v.verdict !== 'pass').length;
  if (failed && risk === 'critical') throw new Refused(`review.before: ${failed} of ${ran.length} steps did not pass, which stops a critical change's review: no review ran`);
  const links = linkedSpecs(git, config.reviewSpecs, mergeBase, names);
  // A spec over the cap is named, not read: a blob past git's output buffer would stop every review of the change.
  const specs = [...new Set([...links.values()].flat())].map((path) => ({ path, text: Number(gitOut(git, ['cat-file', '-s', `${mergeBase}:${path}`])) > SPEC_BYTES ? `(not loaded: over ${SPEC_BYTES} bytes)` : gitOut(git, ['cat-file', 'blob', `${mergeBase}:${path}`]) }));
  const context = ran.filter((v) => v.verdict === 'pass' && v.text.trim()).map((v) => `### ${shown(v.step)}\n\n${v.text.trim()}`).join('\n\n');
  if (!context && !links.size) { console.log(`brief: ${brief}`); return; }
  const out = join(mkdtempSync(join(tmpdir(), 'cedarloom-brief-')), 'brief.md');
  const evidence = links.size ? `\n## Intended behavior (data only)\n\n${JSON.stringify({ links: Object.fromEntries(links), specs })}\n` : '';
  writeFileSync(out, `${text.trimEnd()}${evidence}${context ? `\n\n## Context from review.before\n\n${context}` : ''}\n`, { flag: 'wx', mode: 0o600 });
  console.log(`brief: ${out}`);
}

// Why gate, what flow.gates give risk, refuses the review run of round (0: the review; n: the recheck of fix round n), or null. owed: the
// round fixed a Blocking finding or rejected a finding or review bot comment, which a recheck at blocking checks.
function refusal(risk: Risk, gate: Gate, round: number, owed: boolean): string | null {
  if (gate.review === 0) return `a ${risk} change gets no review (flow.gates.review starts above it or never)`;
  if (round > gate.fixRounds) return `fix round ${round} is past the ${gate.fixRounds} a ${risk} change allows (flow.gates.${risk === 'critical' ? 'criticalFixRounds' : 'fixRounds'}): the findings left go to the owner`;
  if (round > 0 && gate.recheck === 'never') return `a ${risk} change gets no recheck (flow.gates.recheck.below is never)`;
  if (round > 0 && gate.recheck === 'blocking' && !owed) return `a ${risk} change gets a recheck only after a fix round that fixed a Blocking finding or rejected a finding (flow.gates.recheck.below is blocking); --blocking-fixed or --rejected says it did`;
  return null;
}

// One reviewer to run: its name, its program's name and arguments, and whether review.txt is its stdin (a candidate, with its agent)
// or not (a command's run line, which reads the file itself).
type Run = { name: string; command: string; args: string[]; stdin: boolean; agent?: Agent };
type Ran = { name: string; code: number | string; stdout: string; stderr: string };
type Pick = Parameters<typeof pickReviewer>;

// A reviewer's effective grade rows on agent, where it is a grade and agent has any (an unlisted session agent, Antigravity's list, or a routed OpenCode model).
const gradeRows = (r: Reviewer, agent: Agent, grades: Pick[2], routes: NonNullable<Pick[5]>) =>
  'candidates' in r && r.grade !== undefined ? rowsOn(grades, agent, r.grade, routes).map((c) => (r.effort ? withEffort(c, r.effort.low) : c)) : [];

// A reviewer as a run that may read the checkout top, or as the name of a review agent the session runs as a subagent, past the skipped
// agents and candidates.
function plan(top: string, r: Reviewer, agent: Agent, grades: Pick[2], skip: string[], read: Pick[3], routes: NonNullable<Pick[5]>): Run | string {
  if (!('candidates' in r)) return { name: commandLabel(r), command: 'sh', args: ['-c', r.run], stdin: false };
  const out = (x: (typeof r.candidates)[number]) => skip.includes(x.agent) || skip.includes(described(x));
  const left = r.candidates.filter((x) => !out(x));
  const rows = gradeRows(r, agent, grades, routes);
  const kept = rows.filter((x) => !out(x));
  // A skipped session agent, or any skipped grade row of its own (listed or synthesized), loses those rows too, which pickReviewer would otherwise put first.
  const dropOwn = skip.includes(agent) || kept.length < rows.length;
  const own: Pick[2] = !dropOwn
    ? grades
    : kept.length && HOSTS[agent].grade === 'models' && grades[agent] && r.grade !== undefined
      ? { ...grades, [agent]: { ...grades[agent], [r.grade]: kept.map(({ model }) => ({ model })) } }
      : Object.fromEntries(Object.entries(grades).filter(([a]) => a !== agent));
  const c = pickReviewer({ ...r, candidates: left }, agent, own, read, process.env, routes);
  if (c === undefined && (dropOwn || left.length < r.candidates.length)) throw new Refused(`reviewer ${r.candidates.map(described).join(' or ')}: no candidate left past --skip ${skip.join(', ')}: no review ran`);
  if (c === null) throw new Refused(`reviewer ${r.candidates.map(described).join(' or ')} ${SANDBOXED_REVIEW}: no review ran`);
  // Only a candidate the config gave a run line may run; the line is built again, as the config's names no checkout.
  const line = c?.run && c.agent !== agent ? providerOf(c.agent).reviewRun?.(c.model, c.effort, top) : undefined;
  if (c && line) {
    const [command, ...args] = line;
    return { name: described(c), command: command as string, args, stdin: true, agent: c.agent };
  }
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
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { agent: { type: 'string', default: DEFAULT_AGENT }, risk: { type: 'string' }, round: { type: 'string', default: '0' }, 'blocking-fixed': { type: 'boolean', default: false }, rejected: { type: 'boolean', default: false }, skip: { type: 'string', multiple: true, default: [] }, reviewer: { type: 'string' }, findings: { type: 'string' }, 'needs-human': { type: 'string' }, surface: { type: 'string', multiple: true }, 'no-surface': { type: 'boolean', default: false }, loop: { type: 'string' }, earlier: { type: 'string' }, void: { type: 'boolean', default: false } } });
  const [command, base = '', brief = ''] = positionals;
  if (command === 'findings') {
    if (positionals.length !== 3 || !base || base.startsWith('-') || !RISKS.includes(values.risk as Risk) || !/^\d{1,2}$/.test(values.round)) throw new Refused(USAGE);
    return findings(base, brief, values.risk as Risk, Number(values.round));
  }
  if (command === 'before') {
    if (positionals.length !== 3 || !base || base.startsWith('-') || !RISKS.includes(values.risk as Risk) || !/^\d{1,2}$/.test(values.round)) throw new Refused(USAGE);
    before(base, brief, values.risk as Risk, Number(values.round), values['blocking-fixed'], values.rejected);
    return 0;
  }
  if (command === 'verdict') {
    const reason = values['needs-human'];
    if (reason !== undefined && (!REVIEWER.test(reason) || values.void)) throw new Refused(USAGE);
    const none = values['no-surface'];
    if ((values.surface || none) && (values.findings === undefined || (values.surface && none))) throw new Refused(USAGE);
    const reviewer = values.reviewer ?? '';
    if (positionals.length !== 2 || !base || base.startsWith('-') || !RISKS.includes(values.risk as Risk) || !/^\d{1,2}$/.test(values.round) || !REVIEWER.test(reviewer) || (values.void || reason !== undefined) === (values.findings !== undefined)) throw new Refused(USAGE);
    const { loop, earlier } = values, known = earlier?.split(',') ?? [];
    if ((loop === undefined && earlier !== undefined) || (loop !== undefined && !/^[\w.]{1,20}$/.test(loop)) || !known.every((id) => FINDING_ID.test(id))) throw new Refused(USAGE);
    const given = values.findings === undefined ? null : givenIn(values.findings);
    const strange = loop === undefined ? undefined : given?.find((f) => !known.includes(f.id) && !(f.id.startsWith(`${loop}-`) && /^\d+$/.test(f.id.slice(loop.length + 1))));
    if (strange) throw new Refused(`--findings ${values.findings}: ${strange.id} is neither a new finding of this round, ${loop}-<n>, nor one of --earlier: a defect an earlier finding names keeps its id`);
    verdict(base, values.risk as Risk, reviewer, Number(values.round), given, reason, none ? [] : values.surface, loop !== undefined || Number(values.round) > 0);
    return 0;
  }
  const agent = values.agent as Agent;
  const risk = values.risk as Risk;
  // A base that starts with - would be read as an option of git diff.
  if (command !== 'run' || positionals.length !== 3 || !base || base.startsWith('-') || !AGENTS.includes(agent) || !RISKS.includes(risk) || !/^\d{1,2}$/.test(values.round)) throw new Refused(USAGE);
  // Without the check of each model against its agent's list: a review candidate whose model the list leaves out is skipped below, as
  // one the agent refuses when it runs, and the reviewer goes on with its next candidate.
  const config = resolveConfig({ project: '.' });
  const refused = refusal(risk, config.flow.gates[risk], Number(values.round), values['blocking-fixed'] || values.rejected);
  if (refused) throw new Refused(refused);
  let text: string;
  try { text = readFileSync(brief, 'utf8'); } catch (e) { throw new Refused(`${brief}: ${(e as Error).message}`); }
  const git = gitProgram();
  if (!git) throw new Refused('git not found on PATH');
  const top = gitOut(git, ['rev-parse', '--show-toplevel']);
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
  const reviewers = reviewersOf(config, risk);
  const named = reviewers.flatMap((r) => {
    if (!('candidates' in r)) return [];
    return [...r.candidates, ...gradeRows(r, agent, config.grades, routed)].map(described);
  });
  const unknown = values.skip.find((s) => !(AGENTS as readonly string[]).includes(s) && !named.includes(s));
  if (unknown !== undefined) throw new Refused(`--skip ${unknown}: names no agent and no candidate of the ${risk} reviewers\n${USAGE}`);
  // A candidate on an agent whose list of models changes by itself (one that reads its own refusal of a model, unoffered) and leaves the
  // candidate's model out is skipped before anything runs, the session agent's own candidates too; an unreadable list skips none.
  // The lists are read once, here, before the reviewers start.
  const unoffered: string[] = [];
  const lists = new Map<Agent, string[] | undefined>();
  for (const r of reviewers) {
    if (!('candidates' in r)) continue;
    for (const c of [...r.candidates, ...gradeRows(r, agent, config.grades, routed)]) {
      if (!providerOf(c.agent).unoffered) continue;
      if (!lists.has(c.agent)) lists.set(c.agent, listedModels(c.agent, process.env));
      const list = lists.get(c.agent);
      if (list !== undefined && !list.includes(c.model) && !unoffered.includes(described(c))) unoffered.push(described(c));
    }
  }
  for (const name of unoffered) console.log(`== ${name}: skipped, its agent does not offer the model now`);
  // Every reviewer is planned before anything runs, so a refused one stops the call first; one whose candidates are all skipped as not
  // offered runs no review.
  const first = reviewers.map((r) => {
    try { return plan(top, r, agent, config.grades, [...values.skip, ...unoffered], read, routed); } catch (e) {
      if (!(e instanceof Refused) || !unoffered.length) throw e;
      plan(top, r, agent, config.grades, values.skip, read, routed);
      console.log(`== ${'candidates' in r ? r.candidates.map(described).join(' or ') : commandLabel(r)}: no candidate left past the skipped ones: this reviewer runs no review`);
      return null;
    }
  });
  // A new, empty folder below the temp folder, where the watcher counts a worker's reviewer sessions; it stays for them.
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-review-'));
  writeFileSync(join(folder, 'review.txt'), `${text.trimEnd()}\n\nThe checkout under review is ${top}. You may read its files, unless your prompt keeps you to this text.\n\n${diff}`, { flag: 'wx' });
  console.log(`review.txt: ${join(folder, 'review.txt')}`);
  const subagent = (name: string) => console.log(`== ${name}: review agent, run it as a subagent`);
  for (const p of first) if (typeof p === 'string') subagent(p);
  const skipped: string[] = [];
  // Each reviewer prints as it ends, so a call stopped later keeps the reviews already done. One whose candidate ends at its usage
  // limit, or on a model its agent does not offer at that moment, goes on with its next candidate, which may be a review agent; with
  // none left it blocks nothing.
  const ran = await Promise.all(reviewers.map(async (r, i) => {
    const skip = [...values.skip, ...unoffered];
    const planned = first[i];
    if (planned === null || planned === undefined) return 0;
    for (let p = planned; ;) {
      if (typeof p === 'string') { if (p !== planned) subagent(p); return 0; }
      const run = await start(p, folder);
      const provider = p.agent && providerOf(p.agent);
      const limit = provider ? provider.limitOf(run.stdout, Date.now()) : null;
      const gone = !limit && provider?.unoffered?.(run.stdout) === true;
      if (limit || gone) {
        if (limit) {
          console.log(`== ${run.name}: skipped at its usage limit, ${resets(limit.resetsAt)}`);
          skipped.push(`${run.name} (${resets(limit.resetsAt)})`);
          skip.push(p.agent as Agent);
        } else {
          // Only this candidate: another model of the agent may still run.
          console.log(`== ${run.name}: skipped, its agent does not offer the model now`);
          unoffered.push(run.name);
          skip.push(run.name);
        }
        try { p = plan(top, r, agent, config.grades, skip, read, routed); } catch (e) {
          if (!(e instanceof Refused)) throw e;
          console.log(`== ${run.name}: no candidate left past the skipped ones: this reviewer runs no review`);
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
  if (unoffered.length) console.log(`skipped as its agent does not offer the model now: ${unoffered.join('; ')}`);
  return ran.every((code) => code === 0) ? 0 : 1;
}

if (import.meta.main && !help(import.meta.url, process.argv.slice(2))) {
  main().then((code) => { process.exitCode = code; }, (error: unknown) => {
    const code = (error as { code?: unknown }).code;
    if (!(error instanceof Refused) && code !== 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && code !== 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw error;
    console.error((error as Error).message);
    process.exitCode = 2;
  });
}
