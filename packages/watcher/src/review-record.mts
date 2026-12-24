// The findings of a review follow-up (docs/watcher/follow-ups.md#follow-ups): its worker hands them over in its result file, the watcher
// keeps them in full in its state folder, one file per repository, pull request and head, and posts them, without the details of the
// security ones where the repository's reviewFindings leaves them out.
import { mkdirSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, sep } from 'node:path';
import { plainFile } from '@cedarloom/config/config';
import { workerTools } from '@cedarloom/providers/session/registry';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { COMMIT, DIR } from './common.mts';
import { FINDINGS } from './merge/comments.mts';
import { type Text } from './records/pull-request.mts';

const SEVERITIES = ['Blocking', 'Important', 'Minor'];
export type Finding = { id: string; severity: string; file: string; line: number | null; security: boolean; text: string };
// The one line in place of a finding's details.
export const KEPT = 'Its details are in the local review record.';
// The most characters of all findings together, below GitHub's 65,536 of a comment.
const MAX_TEXT = 60_000;

// The findings in the result file of the worker in worktree, none without the file or its findings key. A malformed one throws, so its
// text is never posted. A finding counts as a security one unless its worker says it is not.
export function handedOver(worktree: string): Finding[] {
  const raw = (JSON.parse(plainFile(join(worktree, workerTools.result)) ?? '{}') as { findings?: unknown } | null)?.findings ?? [];
  if (!Array.isArray(raw)) throw new Error('findings is no list');
  const found = raw.map((f: Partial<Record<keyof Finding, unknown>> | null, i): Finding => {
    const wrong = (key: string) => new Error(`findings[${i}].${key} is missing or malformed`);
    const { id, severity, file, line = null, security, text } = f ?? {};
    if (typeof id !== 'string' || !/^[\w.-]{1,40}$/.test(id)) throw wrong('id');
    if (typeof severity !== 'string' || !SEVERITIES.includes(severity)) throw wrong('severity');
    if (typeof file !== 'string' || !/^[^\p{Cc}\p{Cf}`]{1,300}$/u.test(file) || isAbsolute(file) || file.split('/').includes('..')) throw wrong('file');
    if (line !== null && !Number.isSafeInteger(line)) throw wrong('line');
    if (typeof text !== 'string' || !text.trim()) throw wrong('text');
    return { id, severity, file: posix.normalize(file), line: line as number | null, security: security !== false, text: text.trim() };
  });
  if (found.reduce((sum, f) => sum + f.text.length + f.file.length + 100, 0) > MAX_TEXT) throw new Error(`findings hold more than ${MAX_TEXT} characters`);
  return found;
}

const folderOf = (repo: string) => join(DIR, 'reviews', encodeURIComponent(repo.toLowerCase()));
function fileOf(repo: string, pr: number, head: string): string {
  if (!COMMIT.test(head)) throw new Error('a review record needs a commit id');
  return join(folderOf(repo), `${pr}-${head}.md`);
}
// A record: the job that handed it over in its first line, marked as pending until its comment is posted, then the findings in full.
const JOB = (job: string, pending = false) => `<!-- job ${job}${pending ? ' pending' : ''} -->\n`;
// Whether the findings of job were recorded and posted.
export const recorded = (d: { job: string; repo: string; pr: number; head: string }) => plainFile(fileOf(d.repo, d.pr, d.head))?.startsWith(JOB(d.job)) === true;

export const entry = (f: Finding, kept: boolean, named = true) => `**${f.id}** ${f.severity}, ${named ? `\`${f.file}${kept || f.line === null ? '' : `:${f.line}`}\`` : 'its file is named there'}\n\n${kept ? KEPT : f.text}`;

// The file of worktree that a finding's path opens, its links and, on a disk that ignores case, its case resolved; null where it opens
// none, as a folder, a link out of the worktree or no path at all.
function opened(worktree: string, file: string): string | null {
  try {
    const path = realpathSync.native(join(worktree, file));
    const inside = relative(realpathSync.native(worktree), path);
    return !isAbsolute(inside) && inside.split(sep)[0] !== '..' && statSync(path).isFile() ? inside : null;
  } catch { return null; }
}

// Which of findings, on files of worktree, are posted without their details where sensitive names the sensitive ones of a list of paths (null:
// none): those of a security kind, those on a sensitive file, by its path or the one it opens, and those whose path opens no file of the
// worktree, which nothing can judge. there: whether the path opens one.
export function keeping(worktree: string, findings: Finding[], sensitive: ((files: string[]) => string[]) | null): { kept: (f: Finding) => boolean; there: (f: Finding) => boolean } {
  const files = new Map(findings.map((f) => [f.file, opened(worktree, f.file)]));
  const held = sensitive ? new Set(sensitive([...new Set([...files].flat().filter((f) => f !== null))])) : null;
  const there = (f: Finding) => files.get(f.file) != null;
  return { there, kept: (f) => held !== null && (f.security || !there(f) || held.has(f.file) || held.has(files.get(f.file)!)) };
}

// Records the findings the review job d took at its head and posts them (post). summary: those keeping names are posted without their
// details, and a path that opens no file of the worktree stays in the record. The record comes first, so a comment never names a missing one.
// It counts as posted only after the post: a failed or cut-off one runs again on the next poll, at worst as a second equal comment.
export function publish(d: { job: string; repo: string; pr: number; head: string; worktree: string }, findings: Finding[], summary: boolean, sensitive: (files: string[]) => string[], post: (body: string) => void): void {
  const { kept, there } = keeping(d.worktree, findings, summary ? sensitive : null);
  const body = (entries: string[]) => [`${FINDINGS} ${d.head}:`, ...entries].join('\n\n');
  const file = fileOf(d.repo, d.pr, d.head);
  mkdirSync(folderOf(d.repo), { recursive: true, mode: 0o700 });
  const full = `${body(findings.map((f) => entry(f, false)))}\n`;
  writeFileAtomic(file, `${JOB(d.job, true)}${full}`);
  post(body([
    ...findings.map((f) => entry(f, kept(f), !kept(f) || there(f))),
    ...(findings.some(kept) ? [`The details of security findings are not posted here. They are kept on the machine that runs the watcher, where the owner reads them in \`${relative(dirname(DIR), file)}\` of the CedarLoom state folder (\`$CEDARLOOM_STATE_DIR\`, by default \`~/.local/state/cedarloom\`).`] : []),
  ]));
  writeFileAtomic(file, `${JOB(d.job)}${full}`);
}

// The watcher's own findings comments on pull request pr of repo, one that leaves details out with the full text of its record, or as
// posted where there is no record.
export const inFull = (repo: string, pr: number, comments: Text[]): Text[] => comments.map((t) => {
  const head = t.body.slice(FINDINGS.length + 1).split(':')[0]!;
  const record = t.body.includes(KEPT) && COMMIT.test(head) ? plainFile(fileOf(repo, pr, head)) : null;
  return record === null ? t : { ...t, body: record.slice(record.indexOf('\n') + 1).trim() };
});

// Removes the records of repo older than days whose pull request closed (closed, asked once for each). One it cannot tell stays, and the
// first such error is thrown after the others.
export function pruneRecords(repo: string, days: number, closed: (pr: number) => boolean, now = Date.now()): void {
  let names: string[];
  try { names = readdirSync(folderOf(repo)); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
  // A write cut off leaves its temporary file, whose name goes on after the record's.
  const old = names.filter((name) => /^\d+-[0-9a-f]+\.md/.test(name) && now - statSync(join(folderOf(repo), name)).mtimeMs >= days * 86_400_000);
  const errors: unknown[] = [];
  for (const [pr, files] of Map.groupBy(old, (name) => Number.parseInt(name, 10))) {
    try { if (closed(pr)) for (const name of files) rmSync(join(folderOf(repo), name), { force: true }); } catch (e) { errors.push(e); }
  }
  if (errors.length) throw errors[0];
}
