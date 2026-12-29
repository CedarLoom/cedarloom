// A review's verdict as the workflow's review.mts writes it, one JSON line each, to .cedarloom/verdicts.jsonl in the checkout, and the
// watcher reads it at a job's end into the job's run journal (packages/watcher/src/run-journal.mts). The file is the worker's: the watcher parses
// each line here and checks its rule and commits before it records one. Those checks catch a stale or mistaken line, not a worker that
// writes a line itself: a recorded verdict is the worker's report, never proof that a review ran.
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { devNull } from 'node:os';
import { GATE_FIELDS, type Gate } from './flow.mts';
import { type Risk } from '@cedarloom/shared/ranks';

// Its path in the checkout, with / as git's exclude files and the session providers name it.
export const VERDICTS = '.cedarloom/verdicts.jsonl';
// The answer of the agent's own review command, which a review step's worker saves beside it (packages/watcher/src/runs/step-ends.mts).
export const REVIEW_ANSWER = '.cedarloom/review-command.md';
export const VERDICT_VALUES = ['pass', 'fail', 'needs-human', 'void'] as const;
export type Findings = { blocking: number; important: number; minor: number };
export const SEVERITIES = ['Blocking', 'Important', 'Minor'] as const;
// One finding of a review. key: its identity over rounds (review.mts verdict). Its text stays in the run journal of this machine: task
// records, reports and exports keep only counts.
export type Finding = { key: string; id: string; severity: (typeof SEVERITIES)[number]; file: string; line: number | null; text: string; taken: boolean };
// The most findings a verdict holds, and the most characters of each one's text.
export const MAX_FINDINGS = 50;
export const MAX_FINDING_TEXT = 200;
// The most paths a verdict declares as new public surface.
export const MAX_SURFACE = 100;
export type Verdict = {
  at: string;
  reviewer: string;
  round: number;
  reason?: string;
  verdict: (typeof VERDICT_VALUES)[number];
  headSha: string;
  treeSha: string;
  baseSha: string;
  ruleHash: string;
  findings?: Findings;
  // What the reviewers raised, of which findings holds what the session took.
  raised?: Findings;
  // The findings findings and raised count, and how many of them were left out past MAX_FINDINGS.
  items?: Finding[];
  cut?: number;
  // The paths the reviewer declared as new public surface, [] for none; only a repository with reviewSpecs has it.
  surface?: string[];
};

// A time as review.mts writes it (Date.toISOString).
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const HASH = /^[0-9a-f]{64}$/;
// A reviewer's name: one line without control or format characters, which a terminal would run.
export const REVIEWER = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;
const KEYS = new Set(['at', 'reviewer', 'round', 'verdict', 'reason', 'headSha', 'treeSha', 'baseSha', 'ruleHash', 'findings', 'raised', 'items', 'cut', 'surface']);
const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isFindings = (f: unknown): f is Findings => typeof f === 'object' && f !== null && !Array.isArray(f) && Object.keys(f).length === 3 && ['blocking', 'important', 'minor'].every((k) => count((f as Record<string, unknown>)[k]));
const FINDING_KEYS = 'file,id,key,line,severity,taken,text';
export const FINDING_ID = /^[\w.-]{1,40}$/;
// A file of the repository: relative, without control characters and without a step up.
export const isFindingFile = (v: unknown): v is string => typeof v === 'string' && /^(?!\/)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,300}$/u.test(v) && !v.split('/').includes('..');
export const isSurface = (v: unknown): v is string[] => Array.isArray(v) && v.length <= MAX_SURFACE && v.every(isFindingFile);
const isFinding = (v: unknown): v is Finding => {
  if (typeof v !== 'object' || v === null || Object.keys(v).sort().join() !== FINDING_KEYS) return false;
  const f = v as Record<string, unknown>;
  return typeof f['key'] === 'string' && /^[0-9a-f]{16}$/.test(f['key']) && typeof f['id'] === 'string' && FINDING_ID.test(f['id'])
    && (SEVERITIES as readonly unknown[]).includes(f['severity']) && isFindingFile(f['file']) && (f['line'] === null || (count(f['line']) && f['line'] > 0))
    && typeof f['text'] === 'string' && Array.from(f['text']).length <= MAX_FINDING_TEXT && /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u.test(f['text']) && typeof f['taken'] === 'boolean';
};
export const isFindingList = (v: unknown): v is Finding[] => Array.isArray(v) && v.length <= MAX_FINDINGS && v.every(isFinding);
export const total = (f: Findings): number => f.blocking + f.important + f.minor;
export const countsOf = (list: Pick<Finding, 'severity'>[]): Findings => {
  const of = (severity: Finding['severity']) => list.filter((f) => f.severity === severity).length;
  return { blocking: of('Blocking'), important: of('Important'), minor: of('Minor') };
};
const exceeds = (a: Findings, b: Findings) => a.blocking > b.blocking || a.important > b.important || a.minor > b.minor;
// Whether the counts of a line are those of its findings: raised all of them, findings the taken ones, which a cut keeps first.
function miscounted(findings: Findings, raised: Findings, items: Finding[], cut: number): boolean {
  const taken = items.filter((f) => f.taken);
  return total(raised) !== items.length + cut || (cut > 0 && items.length !== MAX_FINDINGS) || taken.length !== Math.min(total(findings), MAX_FINDINGS)
    || exceeds(countsOf(items), raised) || exceeds(countsOf(taken), findings) || exceeds(findings, raised);
}

// The hash of the rule a review ran under: its risk class and that class's gates (flow.gates), in a fixed key order.
export const ruleHashOf = (risk: Risk, gate: Gate) => createHash('sha256').update(JSON.stringify([risk, ...GATE_FIELDS.map((f) => gate[f])])).digest('hex');

// A review's verdict from its findings: void when its context compacted, else fail on any Blocking or Important finding.
export const verdictOf = (findings: Findings | null): Verdict['verdict'] => (findings === null ? 'void' : findings.blocking + findings.important > 0 ? 'fail' : 'pass');

// One line of the file as a verdict, or why it is none.
export function parseVerdict(line: string): Verdict | string {
  let raw: unknown;
  try { raw = JSON.parse(line); } catch { return 'no JSON'; }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'no JSON object';
  const v = raw as Record<string, unknown>;
  const unknown = Object.keys(v).find((k) => !KEYS.has(k));
  if (unknown !== undefined) return `unknown key ${unknown.slice(0, 40)}`;
  if (typeof v['at'] !== 'string' || !AT.test(v['at']) || Number.isNaN(Date.parse(v['at']))) return 'at is no ISO time';
  if (typeof v['reviewer'] !== 'string' || !REVIEWER.test(v['reviewer'])) return 'reviewer is not 1 to 200 characters, not all blank, without control characters';
  if (!count(v['round']) || v['round'] > 99) return 'round is no whole number from 0 to 99';
  if (!(VERDICT_VALUES as readonly unknown[]).includes(v['verdict'])) return 'verdict is none of pass, fail, needs-human, void';
  for (const k of ['headSha', 'treeSha', 'baseSha'] as const) if (typeof v[k] !== 'string' || !SHA.test(v[k])) return `${k} is no object id`;
  if (typeof v['ruleHash'] !== 'string' || !HASH.test(v['ruleHash'])) return 'ruleHash is no sha256';
  const f = v['findings'];
  if (f !== undefined && !isFindings(f)) return 'findings is no count of blocking, important and minor';
  const r = v['raised'];
  if (r !== undefined && !isFindings(r)) return 'raised is no count of blocking, important and minor';
  const { items, cut = 0 } = v;
  if ((f === undefined) !== (r === undefined) || (f === undefined) !== (items === undefined)) return 'findings, raised and items come together';
  if (items !== undefined && !isFindingList(items)) return `items is no list of at most ${MAX_FINDINGS} findings`;
  if (!count(cut) || (items === undefined && v['cut'] !== undefined)) return 'cut is no count of findings left out of items';
  if (items !== undefined && miscounted(f as Findings, r as Findings, items, cut)) return 'findings and raised are not the counts of items';
  if (v['surface'] !== undefined && (!isSurface(v['surface']) || v['verdict'] === 'void')) return `surface is no list of at most ${MAX_SURFACE} files, or on a void verdict`;
  if (v['verdict'] === 'needs-human') {
    if (typeof v['reason'] !== 'string' || !REVIEWER.test(v['reason']) || f !== undefined) return 'needs-human requires a one-line reason and no counts';
  } else if (v['reason'] !== undefined || v['verdict'] !== verdictOf(f ?? null)) return `verdict ${String(v['verdict'])} does not match its findings`;
  return v as Verdict;
}

// What a pull request's new head does with a verdict given on reviewed (its tree and merge base), head's base being the head's own merge
// base. The expected tree is the reviewed tree with the default branch's moves since merged in (git merge-tree, the reviewed base as the
// merge base, with no attributes, so no merge driver keeps one side). carry: the merge had no conflict and the head's tree is that tree,
// so the head only merged the default branch; recheck, of the files where the head differs from it (a new commit, a conflict
// resolution), when those files' changed lines are at most recheckShare of the pull request's changed lines outside lockfiles, each is a regular text file
// with its mode kept, every conflicted file is among them and sensitive names none of them; review, in any other case, also at
// recheckShare 0, with a repository's own attributes file, or where git cannot read a commit or tree. git runs git in a clone that
// holds all four (packages/shared/src/git.mts hookFreeGit) and throws as execFileSync does, with status and stdout on its error.
export type Freshness = { result: 'carry' } | { result: 'recheck'; files: string[] } | { result: 'review'; reason: string };
export function freshness(git: (...args: string[]) => string, reviewed: Pick<Verdict, 'treeSha' | 'baseSha'>, head: Pick<Verdict, 'headSha' | 'baseSha'>, rule: { recheckShare: number; sensitive: (files: string[]) => string[] }): Freshness {
  const ids = [reviewed.treeSha, reviewed.baseSha, head.headSha, head.baseSha];
  if (!ids.every((id) => SHA.test(id))) return { result: 'review', reason: 'an id is no object id' };
  let files: string[], conflicts: string[], raw: string[], own: Map<string, number | null>, before: Map<string, number | null>, delta: Map<string, number | null>;
  try {
    const types = ids.map((id) => git('cat-file', '-t', id).trim()).join(' ');
    if (types !== 'tree commit commit commit') return { result: 'review', reason: `the reviewed tree, its base, the head and its base are ${types}` };
    // Attributes come from the empty tree and no user attributes file; git still reads the repository's own one, and the host's.
    const attributes = git('rev-parse', '--path-format=absolute', '--git-path', 'info/attributes').trim();
    if (existsSync(attributes) && statSync(attributes).size > 0) return { result: 'review', reason: `${attributes} sets attributes, which can shape the merge` };
    const plain = [`--attr-source=${git('hash-object', '-t', 'tree', devNull).trim()}`, '-c', `core.attributesFile=${devNull}`];
    // The merge settings a worker sharing the clone could write in its config, fixed for the merge.
    const merge = ['-c', 'merge.default=text', '-c', 'merge.renormalize=false', '-c', 'merge.renames=true', '-c', 'merge.directoryRenames=conflict'];
    const merged = mergedTree(git, [...plain, ...merge], reviewed.baseSha, reviewed.treeSha, head.baseSha);
    conflicts = merged.conflicts;
    files = git(...plain, ...DIFF, '--name-only', '-z', merged.tree, head.headSha, '--').split('\0').filter(Boolean).sort();
    if (!files.length && !conflicts.length) return { result: 'carry' };
    // A path git prints with bytes no UTF-8 decodes reads as U+FFFD, so two such paths could pass for one.
    if ([...files, ...conflicts].some((f) => f.includes('\uFFFD'))) return { result: 'review', reason: 'a changed path is no UTF-8' };
    raw = git(...plain, ...DIFF, '--raw', '-z', '--no-abbrev', merged.tree, head.headSha, '--').split('\0');
    own = numstat(git, plain, head.baseSha, head.headSha);
    before = numstat(git, plain, reviewed.baseSha, reviewed.treeSha);
    delta = numstat(git, plain, merged.tree, head.headSha);
  } catch (e) {
    return { result: 'review', reason: `git cannot read the reviewed tree or the head: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}` };
  }
  // A conflicted file the head left as the merge wrote it took one side whole, or kept the conflict markers.
  const kept = conflicts.filter((f) => !files.includes(f));
  if (kept.length) return { result: 'review', reason: `the head keeps the merge's own result of the conflicted files ${kept.join(', ')}` };
  if (rule.recheckShare <= 0) return { result: 'review', reason: 'recheckShare is 0' };
  const sensitive = rule.sensitive(files);
  if (sensitive.length) return { result: 'review', reason: `the change moved on sensitive paths ${sensitive.join(', ')}` };
  // --raw -z: ":<old mode> <new mode> <old id> <new id> <status>", then the path. A link or submodule, a mode change and a binary file have no text lines to recheck.
  const special = raw.some((entry, i) => {
    // Odd fields are paths; the output ends with a NUL.
    if (i % 2 || entry === '') return false;
    const [from, to] = entry.slice(1).split(' ');
    return [from, to].some((m) => m === '120000' || m === '160000') || (from !== '000000' && to !== '000000' && from !== to);
  });
  const opaque = files.filter((f) => [own, before, delta].some((m) => m.get(f) === null));
  if (special || opaque.length) return { result: 'review', reason: `the change moved in a link, a submodule, a mode or a binary file${opaque.length ? `: ${opaque.join(', ')}` : ''}` };
  // A moved file counts with all its changed lines: the most of its own change on either side and its move.
  const moved = files.reduce((sum, f) => sum + Math.max(own.get(f) ?? 0, before.get(f) ?? 0, delta.get(f) ?? 0), 0);
  // Lockfile lines stay out of the total, so a large lockfile diff cannot keep a new code change under the share; a moved lockfile still counts as moved.
  const total = [...own].reduce<number>((sum, [f, n]) => sum + (isLockfile(f) ? 0 : (n ?? 0)), 0);
  if (moved > rule.recheckShare * total) return { result: 'review', reason: `the moved files hold ${moved} of the ${total} changed lines, more than ${rule.recheckShare} of them` };
  return { result: 'recheck', files };
}

// Lockfiles by name, in any folder: their lines do not count in the share of freshness, nor do they make a later change a fix
// (packages/watcher/src/tasks.mts fixesAfter).
const LOCKFILES = new Set(['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lock', 'Cargo.lock', 'poetry.lock', 'uv.lock', 'Gemfile.lock', 'composer.lock', 'go.sum']);
export const isLockfile = (path: string): boolean => LOCKFILES.has(path.slice(path.lastIndexOf('/') + 1));

// Each setting that shapes a diff is fixed here, so neither the repository's git config nor its .gitmodules can hide a change.
const DIFF = ['-c', 'core.quotePath=true', 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-relative', '--no-color', '--ignore-submodules=none', '--submodule=short', `-O${devNull}`];

// The tree of tip merged with onto from base, conflicts written as git writes them, and the conflicted files: merge-tree exits 1 on a
// conflict and prints the tree, then each conflicted file.
function mergedTree(git: (...args: string[]) => string, plain: string[], base: string, tip: string, onto: string): { tree: string; conflicts: string[] } {
  let out: string;
  try { out = git(...plain, 'merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', `--merge-base=${base}`, tip, onto); } catch (e) {
    const { status, stdout } = e as { status?: unknown; stdout?: unknown };
    if (status !== 1) throw e;
    out = String(stdout ?? '');
  }
  const [tree = '', ...conflicts] = out.split('\0').filter(Boolean);
  if (!SHA.test(tree)) throw new Error(`git merge-tree gave no tree: ${out.slice(0, 200)}`);
  return { tree, conflicts };
}

// The added and removed lines of each file from base to tip, null for a binary file.
function numstat(git: (...args: string[]) => string, plain: string[], base: string, tip: string): Map<string, number | null> {
  const fields = git(...plain, ...DIFF, '--numstat', '-z', base, tip, '--').split('\0');
  const found = new Map<string, number | null>();
  for (let i = 0; i < fields.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(fields[i] ?? '');
    // Two names that decode alike keep a binary file's null.
    const name = m?.[3];
    if (m && name !== undefined) found.set(name, found.get(name) === null || m[1] === '-' ? null : Number(m[1]) + Number(m[2]));
  }
  return found;
}

// Each reviewer's latest verdict of those given (oldest first, void ones left out).
function latestOf(verdicts: { reviewer: string; verdict: string }[]): string[] {
  const latest = new Map<string, string>();
  for (const v of verdicts) if (v.verdict !== 'void') latest.set(v.reviewer, v.verdict);
  return [...latest.values()];
}

// Whether a reviewer's latest verdict of those given (oldest first, void ones left out) is needs-human.
export const holdsHuman = (verdicts: { reviewer: string; verdict: string }[]): boolean => latestOf(verdicts).includes('needs-human');

// Whether a reviewer's latest verdict on commit head (oldest first, void ones left out) is a fail, which no other reviewer's pass
// outweighs, whichever of them finished last. Until a verdict stands on head, as after a fix whose review crashed, the latest on any commit count.
export function failsAt(verdicts: { reviewer: string; verdict: string; headSha?: string | undefined }[], head: string | null): boolean {
  const at = latestOf(verdicts.filter((v) => v.headSha === head));
  return (at.length ? at : latestOf(verdicts)).includes('fail');
}

// The owner's answer to a needs-human verdict: the needs-human label added after the verdict (the watcher labels once it recorded it) and removed since
// (labelled and unlabelled, that add and the removal as ISO times or null) takes the verdict as a pass, so the head stands as the owner accepted it. An unreadable time keeps the hold.
export function ownerCleared<T extends { verdict: string; recordedAt: string; reason?: string }>(verdicts: T[], labelled: string | null, unlabelled: string | null): T[] {
  const [added, removed] = [Date.parse(labelled ?? ''), Date.parse(unlabelled ?? '')];
  return verdicts.map((v) => {
    if (v.verdict !== 'needs-human' || !(Date.parse(v.recordedAt) <= added && added < removed)) return v;
    const { reason: _, ...rest } = v;
    return { ...rest, verdict: 'pass' } as T;
  });
}

// What the owner answered on the label name, of its events (each with the actor, `by`, null where the forge names none): the last removal by
// one of owners and not by self, the watcher's own login, whose removals (a cap stop, an owner-reply lift) answer nothing, and the last
// add before it. Nothing without one: a forge that names no actor, an empty self, or a watcher running as an owner cannot tell the two apart.
export function ownerAnswerOf(events: { event: string; label: string; at: string; by: string | null }[], owners: string[], name: string, self: string): { labelled: string | null; unlabelled: string | null } {
  const none = { labelled: null, unlabelled: null };
  const lower = (t: string) => t.toLowerCase();
  const mine = owners.filter((o) => o !== '').map(lower);
  if (self === '' || mine.includes(lower(self))) return none;
  const of = events.filter((e) => lower(e.label) === lower(name));
  const removed = of.filter((e) => e.event === 'unlabeled' && e.by !== null && mine.includes(lower(e.by))).at(-1)?.at;
  if (removed === undefined) return none;
  return { labelled: of.filter((e) => e.event === 'labeled' && Date.parse(e.at) <= Date.parse(removed)).at(-1)?.at ?? null, unlabelled: removed };
}

// A verdict as the run journal holds it (packages/flow/src/journal.mts VerdictState): who gave it, on which tree and base, and when.
// headSha: the commit the review ran on, which events recorded before it was kept lack.
type Recorded = { reason?: string; reviewer: string; verdict: Verdict['verdict']; treeSha: string; baseSha: string; headSha?: string | undefined; recordedAt: string };
// Where a pull request's head stands with its verdicts (standing): valid, else whether a verdict failed on it (failed: the findings
// still hold at the head), and what review it needs: a recheck of files since a reviewed commit, or a full review (null).
export type Standing = { valid: true } | { valid: false; reason?: string; failed: boolean; recheck: { since: string; files: string[] } | null };

// The standing of head (its tree and merge base) by the verdicts recorded for its pull request, need the distinct reviewers its class's gate asks for, and
// fresh the freshness of a verdict's tree for head (freshness). A reviewer's latest verdict counts, a void one left out: a pass is valid
// when given on head's tree, when its tree carries, or when it asks for a recheck and a pass was given on head's tree since. A fail on
// head's tree, or on a tree that carries, keeps its findings; a fail on another tree holds until its reviewer passes, as only its own
// recheck clears its findings. No other reviewer's pass outweighs a fail. A head without valid verdicts
// takes a recheck where a reviewer's latest verdict with its commit asks for one, else a full review.
export function standing(verdicts: Recorded[], head: { treeSha: string; baseSha: string }, need: number, fresh: (v: Recorded) => Freshness): Standing {
  const latest = new Map<string, Recorded>();
  for (const v of [...verdicts].filter((v) => v.verdict !== 'void').sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt))) latest.set(v.reviewer, v);
  const asked = new Map<Recorded, Freshness>();
  const of = (v: Recorded): Freshness => {
    // The same tree on another base would undo the base's moves since.
    if (v.treeSha === head.treeSha && v.baseSha === head.baseSha) return { result: 'carry' };
    if (!asked.has(v)) asked.set(v, fresh(v));
    return asked.get(v) as Freshness;
  };
  const human = [...latest.values()].find((v) => v.verdict === 'needs-human' && of(v).result === 'carry');
  const failed = [...latest.values()].some((v) => v.verdict === 'fail' && of(v).result === 'carry');
  if (human) return { valid: false, failed, reason: human.reason ?? 'Missing review rule or spec', recheck: null };
  if (need <= 0) return { valid: true };
  const passedSince = (v: Recorded) => verdicts.some((p) => p.verdict === 'pass' && p.treeSha === head.treeSha && p.baseSha === head.baseSha && Date.parse(p.recordedAt) >= Date.parse(v.recordedAt));
  const valid = [...latest.values()].filter((v) => {
    if (v.verdict !== 'pass') return false;
    const f = of(v);
    return f.result === 'carry' || (f.result === 'recheck' && passedSince(v));
  });
  if (!failed && valid.length >= need && ![...latest.values()].some((v) => v.verdict === 'fail')) return { valid: true };
  const recheck = [...latest.values()].filter((v) => v.headSha !== undefined).map((v) => ({ v, f: of(v) })).find(({ f }) => f.result === 'recheck');
  return { valid: false, failed, recheck: recheck?.f.result === 'recheck' && recheck.v.headSha ? { since: recheck.v.headSha, files: recheck.f.files } : null };
}
