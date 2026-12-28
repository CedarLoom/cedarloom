// The files a session worker reads and writes in its worktree: the brief and its prompt, the result the provider's status reads, the
// pull request fields of a flow run, and the paths a job keeps out of git.
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseQuestion, type Question } from '@cedarloom/shared/question';
import { originMatch } from '../registry.mts';
import { REVIEW_ANSWER, VERDICTS } from '@cedarloom/config/verdict';
import { checkFiled, GATE_LOG, GATE_RUN, POINT_FILES } from '@cedarloom/shared/run-files';
import { sameRepo } from '@cedarloom/shared/repository';

// rerun: why a red fix's build worker found no cause in the code, asking the watcher to rerun the failed runs; drafts: the issue
// drafts of a builtin/analyze run's step (packages/watcher/src/analyze.mts checks each) or the plan items of another flow run's step
// (schedules.mts fileRunPlan), only where the file holds them.
export type Result = { pr: string | null; summary: string | null; followUps: string[]; question: Question | null; default: string | null; done: string | null; reason: string | null; rerun: string | null; drafts?: unknown[]; selectedIndex?: number; filed?: number[] };

export const RESULT = '.cedarloom/result.json';
// The title and fields of a flow run's pull request, which its build or fix step's worker writes (packages/watcher/src/flow-runner.mts).
export const PR_FIELDS = '.cedarloom/pull-request.json';
// The folder of the pictures those fields name, which the watcher uploads with the pull request.
export const SCREENSHOTS = '.cedarloom/screenshots/';
// The worker's use against its caps (meterLine), which the watcher writes on a poll and the worker's session shows once and removes (worker.mts METER_HOOK).
export const METER = '.cedarloom/meter';
// The meter while the watcher writes it or a hook reads it, under names of their own.
const METER_PARTS = `${METER}.*`;
// The shared draft a flow run passes between agent steps (packages/watcher/src/flow-runner.mts).
export const FLOW_DRAFT = '.cedarloom/draft.json';
// The URL of a pull request of the repository origin names, from its number or its URL; a URL of another repository or path is refused.
// shortcut: origin is read at status time and a worker can rewrite it, so this holds for an honest worker only; record the
// repository at start once result.pr drives an action.
function prOf(pr: unknown, origin: () => string): string {
  let matched: ReturnType<typeof originMatch>;
  try {
    matched = originMatch(origin().trim());
  } catch (e) {
    throw new Error(`${RESULT}: pr not checked: ${(e as Error).message}`);
  }
  if (matched === undefined) throw new Error(`${RESULT}: pr not checked: origin's URL names no repository on a configured host`);
  const { repo, links } = matched;
  const link = typeof pr === 'string' ? links.parseWebUrl(pr) : undefined;
  const n = Number.isSafeInteger(pr) && (pr as number) > 0 ? pr as number : link?.kind === 'pullRequest' && sameRepo(link.repo, repo) ? link.number : undefined;
  if (n === undefined) throw new Error(`${RESULT}: pr is no pull request URL or number of ${repo}`);
  return links.webUrl(repo, { kind: 'pullRequest', number: n });
}

// The worker writes the result file: a link or a FIFO in its place must not make this read follow it or wait. origin reads the
// URL of the job's origin, only for a pr.
export function readResult(worktree: string, origin: () => string): Result | null {
  let fd: number;
  try {
    fd = openSync(join(worktree, RESULT), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(`${RESULT} unreadable: ${(e as Error).message}`);
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${RESULT} is no regular file`);
    const raw: unknown = JSON.parse(readFileSync(fd, 'utf8'));
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`${RESULT} is no JSON object`);
    const r = raw as Record<string, unknown>;
    const text = (key: string) => {
      const v = r[key] ?? null;
      if (v !== null && typeof v !== 'string') throw new Error(`${RESULT}: ${key} is no string`);
      return v;
    };
    const followUps = r['followUps'] ?? [];
    if (!Array.isArray(followUps) || followUps.some((f) => typeof f !== 'string')) throw new Error(`${RESULT}: followUps is no list of strings`);
    const drafts = r['drafts'];
    if (drafts !== undefined && !Array.isArray(drafts)) throw new Error(`${RESULT}: drafts is no list`);
    const pr = r['pr'] ?? null;
    const selectedIndex = r['selectedIndex'] ?? null;
    if (selectedIndex !== null && !(Number.isSafeInteger(selectedIndex) && (selectedIndex as number) >= 0)) throw new Error(`${RESULT}: selectedIndex is no whole number from 0`);
    // The issues a flow step's worker filed, which a chain's next run starts on once the watcher checked each.
    const filed = r['filed'];
    if (filed !== undefined) try { checkFiled(filed); } catch (e) { throw new Error(`${RESULT}: ${(e as Error).message}`); }
    const rawQuestion = r['question'];
    let question: Question | null = null;
    if (rawQuestion !== undefined && rawQuestion !== null) {
      try { question = parseQuestion(rawQuestion); } catch (e) { throw new Error(`${RESULT}: ${(e as Error).message}`); }
    }
    return { pr: pr === null ? null : prOf(pr, origin), summary: text('summary'), followUps: followUps as string[], question, default: text('default'), done: text('done'), reason: text('reason'), rerun: text('rerun'), ...(drafts === undefined ? {} : { drafts }), ...(selectedIndex === null ? {} : { selectedIndex: selectedIndex as number }), ...(filed === undefined ? {} : { filed: filed as number[] }) };
  } finally {
    closeSync(fd);
  }
}
// The brief every worker reads from its worktree, where each agent reads without asking; its prompt names it.
export const BRIEF = '.cedarloom/brief.md';
export const PROMPT = `Read ${BRIEF} in this folder and do what it says.`;
// The worktree files of a job, which each start puts in the git folder's info/exclude, so commits and cleanup's count leave them out;
// with the local folders the maintain and backlog skills keep, which they then add no line for.
export const EXCLUDED = [RESULT, BRIEF, VERDICTS, REVIEW_ANSWER, POINT_FILES, GATE_LOG, GATE_RUN, PR_FIELDS, SCREENSHOTS, FLOW_DRAFT, METER, METER_PARTS, '.cedarloom/knowledge/', '.cedarloom/backlog/'];
// The text of the brief file at path; a blank one starts no worker, which would idle on it. Every provider reads its brief here.
export function readBrief(path: string) {
  const text = readFileSync(path, 'utf8');
  if (!text.trim()) throw new Error(`brief-empty: the brief file ${path} holds no text`);
  return text;
}

// Writes the brief's text to BRIEF in the worktree. The worktree is the repository's: a tracked link at .cedarloom or at the brief
// must not send this write elsewhere.
export function writeBrief(worktree: string, brief: string) {
  const folder = join(worktree, '.cedarloom');
  mkdirSync(folder, { recursive: true });
  if (!lstatSync(folder).isDirectory()) throw new Error('.cedarloom in the worktree is no folder');
  writeFileSync(join(worktree, BRIEF), brief, { flag: 'wx' });
}
// Writes line to METER in the worktree whole, by a rename, in a real .cedarloom folder alone and through no link, as the worker can write
// both. It works from inside the folder it checked: a link the worker puts in the folder's place meanwhile moves no write elsewhere.
export function writeMeter(worktree: string, line: string) {
  const folder = join(worktree, '.cedarloom'), checked = lstatSync(folder), back = process.cwd();
  if (!checked.isDirectory()) throw new Error('.cedarloom in the worktree is no folder');
  process.chdir(folder);
  try {
    const here = statSync('.');
    if (here.dev !== checked.dev || here.ino !== checked.ino) throw new Error('.cedarloom in the worktree changed');
    const name = basename(METER), part = `${name}.new`;
    rmSync(part, { force: true });
    writeFileSync(part, `${line}\n`, { flag: 'wx' });
    renameSync(part, name);
  } finally { process.chdir(back); }
}
// The brief, result and meter files an earlier job left in worktree, which writeBrief would refuse and status would read as the next job's: they
// go only inside a real .cedarloom folder, so a link there sends no removal elsewhere.
export function clearRun(worktree: string) {
  let folder = false;
  try { folder = lstatSync(join(worktree, '.cedarloom')).isDirectory(); } catch { /* none: writeBrief makes it */ }
  if (folder) for (const file of [BRIEF, RESULT, METER]) rmSync(join(worktree, file), { force: true });
}
// Moves an earlier run's brief, result, review command's answer and meter aside in worktree, for a continued job's launch: restore puts them back
// where it fails, drop removes them once it ran and gives why one stays. Only inside a real .cedarloom folder: a link there must not send
// the move elsewhere (writeBrief refuses any other .cedarloom). A rename moves a link itself, never its target.
export function setAside(worktree: string): { restore: () => void; drop: () => string[] } {
  const moved: string[] = [], aside = (file: string) => join(worktree, `${file}.before-continue`);
  const restore = () => { for (const file of moved) renameSync(aside(file), join(worktree, file)); };
  const drop = () => moved.flatMap((file) => { try { rmSync(aside(file), { force: true }); return []; } catch (e) { return [(e as Error).message]; } });
  let folder = false;
  try { folder = lstatSync(join(worktree, '.cedarloom')).isDirectory(); } catch { /* none: writeBrief makes it */ }
  try {
    for (const file of folder ? [BRIEF, RESULT, REVIEW_ANSWER, METER] : []) {
      try { renameSync(join(worktree, file), aside(file)); moved.push(file); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    }
  } catch (e) { restore(); throw e; }
  return { restore, drop };
}
