// What a flow run's branch changes against its base, checked before a push, and how its reviews stand on it.
import { createHash } from 'node:crypto';
import { GATE_FIELDS, looser } from '@cedarloom/config/flow';
import { freshness, ruleHashOf, standing, type Standing, type Verdict } from '@cedarloom/config/verdict';
import type { RunState } from '@cedarloom/flow/journal';
import { escaped } from '@cedarloom/shared/child';
import { hookFreeGit, hookFreeGitBatch } from '@cedarloom/shared/git';
import { rankOf, RISKS } from '@cedarloom/shared/ranks';
import { message, repositoryOf } from '../common.mts';
import { sensitiveFiles } from '../merge/hold.mts';
import { flowOf, unbound } from '../run-journal.mts';
import { read, runStart, treeOf, Unread } from './facts.mts';
import type { Place } from './places.mts';
import { runPlan } from './plan.mts';

// The strings that keep a commit from starting CI: the skip instructions of GitHub Actions, GitLab CI, Gitea and Forgejo Actions and Azure
// Pipelines, and a skip-checks trailer.
export const SKIPS_CI = /\[(?:skip ci|ci skip|no ci|skip actions|actions skip|skip azp|azp skip|skip azurepipelines|azurepipelines skip|skip azpipelines|azpipelines skip)\]|\*\*\*NO_CI\*\*\*|^skip-checks:\s*true\s*$/im;

// Checks that the worktree's objects give each commit of base..head, each tree of head that base lacks with each blob in it, and base's
// blob at each path head changes, as their IDs name them: git reads an object unchecked, and an ID the provider holds already, as one a
// worker pushed or base's own, would take its content there instead. batch: git with stdin, its output as bytes (cat-file --batch). base's
// trees are checked by the run's record of its tree (treeOf). A commit that keeps CI from running fails too, as a checks gate could then
// pass on checks that ran without it, unless it is one of the base branch's own, reachable from merged, its tip as the watcher fetched
// it, whose commits since base are checked as their IDs name them too. trees: more trees to check as head's are, such as those a review's
// verdicts name. Text git cannot give as it is stored (a name or message that is not UTF-8) fails the check.
// shortcut: two git calls per commit and new tree, each listing the config first; batch them through one cat-file --batch read as bytes,
// as the blobs are, once a run's heads carry hundreds of commits or new folders.
export function verifyHead(git: (...args: string[]) => string, batch: (args: string[], input: string) => Buffer, base: string, head: string, { trees = [], merged }: { trees?: string[]; merged?: string } = {}) {
  const hashOf = (type: string, body: Buffer) => createHash(head.length === 64 ? 'sha256' : 'sha1').update(`${type} ${body.length}\0`).update(body).digest('hex');
  const forged = (id: string) => new Error(`the worktree's object ${id} reads otherwise than its ID`);
  const commits = (range: string) => git('rev-list', range).split('\n').filter(Boolean).map((id) => {
    const commit = git('cat-file', 'commit', id);
    if (hashOf('commit', Buffer.from(commit)) !== id) throw forged(id);
    return [id, commit] as const;
  });
  const own = new Set(merged === undefined ? [] : commits(`${base}..${merged}`).map(([id]) => id));
  for (const [id, commit] of commits(`${base}..${head}`)) if (!own.has(id) && SKIPS_CI.test(commit.slice(commit.indexOf('\n\n')))) throw new Error(`commit ${id} keeps CI from running`);
  const known = new Set([git('rev-parse', `${base}^{tree}`).trim(), ...git('ls-tree', '-r', '-t', '-z', '--full-tree', base).split('\0').flatMap((e) => /^\d+ tree ([0-9a-f]+)\t/.exec(e)?.[1] ?? [])]);
  // Each blob to check, by a path it was found at.
  const blobs = new Map<string, string>();
  const walk = (id: string, at: string) => {
    if (known.has(id)) return;
    known.add(id);
    const entries = git('ls-tree', '-z', id).split('\0').filter(Boolean).map((e) => /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]*)$/.exec(e) ?? []);
    const body = Buffer.concat(entries.flatMap(([, mode = '', , oid = '', name = '']) => [Buffer.from(`${mode.replace(/^0/, '')} ${name}\0`), Buffer.from(oid, 'hex')]));
    if (hashOf('tree', body) !== id) throw forged(id);
    for (const [, , type, oid = '', name = ''] of entries) {
      if (type === 'tree') walk(oid, `${at}${name}/`);
      else if (type === 'blob' && !blobs.has(oid)) blobs.set(oid, `${at}${name}`);
    }
  };
  for (const id of [/^tree ([0-9a-f]+)$/m.exec(git('cat-file', 'commit', head))?.[1] ?? '', ...trees]) walk(id, '');
  // Base's side of each path head changes, which a diff shows beside head's: an added path has none, a gitlink no blob.
  const raw = git('diff', '--raw', '-z', '--no-renames', '--no-abbrev', base, head).split('\0');
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [, mode, oid = ''] = /^:(\d{6}) \d{6} ([0-9a-f]+) /.exec(raw[i] ?? '') ?? [];
    if (mode !== undefined && mode !== '000000' && mode !== '160000' && !blobs.has(oid)) blobs.set(oid, raw[i + 1] ?? '');
  }
  checkBlobs(batch, blobs, (body) => hashOf('blob', body));
}

// The most bytes of blobs one cat-file --batch call reads, under sh's 128 MiB of output, each with up to BLOB_HEADER bytes of its header
// and line break besides.
const BLOB_BATCH = 120 << 20, BLOB_HEADER = 128;
// Checks that the worktree's objects give each blob of blobs (ID to a path it was found at) as its ID names it, by hash, read through
// cat-file --batch in calls of up to BLOB_BATCH bytes. A blob over BLOB_BATCH, past what GitHub takes in a file, fails as unchecked.
function checkBlobs(batch: (args: string[], input: string) => Buffer, blobs: Map<string, string>, hash: (body: Buffer) => string) {
  const ids = [...blobs.keys()];
  if (!ids.length) return;
  const named = (id: string) => `${id} of ${escaped(blobs.get(id) ?? '')}`;
  const listed = batch(['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], `${ids.join('\n')}\n`).toString('utf8').split('\n').filter(Boolean);
  let chunk: string[] = [], total = 0;
  const read = () => {
    if (!chunk.length) return;
    const out = batch(['cat-file', '--batch'], `${chunk.join('\n')}\n`);
    let at = 0;
    for (const id of chunk) {
      const end = out.indexOf(0x0a, at);
      const size = Number(/^[0-9a-f]+ blob (\d+)$/.exec(out.subarray(at, end).toString('utf8'))?.[1] ?? NaN);
      if (!Number.isSafeInteger(size)) throw new Error(`the worktree's blob ${named(id)} was not read`);
      if (hash(out.subarray(end + 1, end + 1 + size)) !== id) throw new Error(`the worktree's blob ${named(id)} reads otherwise than its ID`);
      at = end + 1 + size + 1;
    }
    chunk = [];
    total = 0;
  };
  ids.forEach((id, i) => {
    const [, type, size] = /^[0-9a-f]+ (\w+) (\d+)$/.exec(listed[i] ?? '') ?? [];
    if (type !== 'blob') throw new Error(`the worktree's object ${named(id)} is missing or no blob`);
    const n = Number(size);
    if (n > BLOB_BATCH) throw new Error(`the worktree's blob ${named(id)} is over the ${BLOB_BATCH >> 20} MiB the watcher reads to check it`);
    if (total + n + BLOB_HEADER > BLOB_BATCH) read();
    chunk.push(id);
    total += n + BLOB_HEADER;
  });
  read();
}

// The files head changes from commit from, the run's base where not given, in the worktree, a rename as both paths, and from's links as
// ownerOnly takes them, each target checked against its object ID. The worktree's objects must give from the tree the clone gave (treeOf),
// and head's commits, new trees and new blobs, and trees, as their IDs name them (verifyHead).
export function changesOf(tree: string, state: RunState, head: string, trees: string[] = [], from = runStart(state).base): { files: string[]; links: [string, () => string][] } {
  const { base, baseTree, clone } = runStart(state);
  if (from === null || baseTree === null || treeOf(tree, from) !== (from === base ? baseTree : treeOf(clone!, from))) throw new Error("the worktree's objects give the base commit another tree than the watcher's clone");
  const git = hookFreeGit(tree);
  verifyHead(git, hookFreeGitBatch(tree), from, head, { trees });
  const files = git('diff', '--name-only', '-z', '--no-renames', from, head).split('\0').filter(Boolean);
  return { files, links: linksOf(git, from) };
}

// changesOf from the commit of the run's base branch that head holds (heldBase), so what a merge of that branch brought in is no change of
// the run's; from: that commit.
export function ownChanges(tree: string, state: RunState, head: string): ReturnType<typeof changesOf> & { from: string | null } {
  const from = heldBase(tree, state, head);
  return { ...changesOf(tree, state, head, [], from), from };
}
// The newest commit of the run's base branch that head holds, as after its worker merged that branch, else the run's base. The branch's tip
// is the repository provider's and its commits are the clone's, as a worker writes the worktree's refs: the worktree's own ref only saves
// that read where head holds nothing newer, and one that hides a merge leaves what it brought in the run's. A failed read throws Unread.
// shortcut: a stacked run counts from the branch of the part below it alone, so what a merge of the default branch brings in is the
// run's; count from both once such runs are refused.
function heldBase(tree: string, state: RunState, head: string): string | null {
  const { base, baseBranch, clone } = runStart(state), repo = state.repo ?? '', git = hookFreeGit(tree);
  if (base === null || baseBranch === null || clone === null) return base;
  try { if (git('merge-base', `refs/remotes/origin/${baseBranch}`, head).trim() === base) return base; } catch { return base; }
  const tip = read(`branch ${baseBranch}`, () => repositoryOf(repo).branchHead(repo, baseBranch));
  if (tip === null) return base;
  const own = hookFreeGit(clone);
  try { own('fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', tip); } catch (e) { throw new Unread(`${baseBranch} at ${tip} not fetched: ${message(e)}`); }
  const theirs = new Set(own('rev-list', `${base}..${tip}`).split('\n').filter(Boolean));
  // Children come first, so no other commit of the base branch in head descends from the first one.
  return git('rev-list', '--topo-order', `${base}..${head}`).split('\n').find((id) => theirs.has(id)) ?? base;
}

// The links of commit base in the worktree as [path, read] pairs, read checking each target against its object ID.
function linksOf(git: (...args: string[]) => string, base: string): [string, () => string][] {
  return git('ls-tree', '-r', '-z', '--full-tree', base).split('\0').flatMap((entry): [string, () => string][] => {
    const [, mode, sha = '', path = ''] = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]*)$/.exec(entry) ?? [];
    return mode === '120000' ? [[path, () => {
      const target = git('cat-file', 'blob', sha);
      if (createHash(sha.length === 64 ? 'sha256' : 'sha1').update(`blob ${Buffer.byteLength(target)}\0${target}`).digest('hex') !== sha) throw new Error(`the base's link ${path} reads otherwise than its object ${sha}`);
      return target;
    }]] : [];
  });
}

// Each reviewer's last verdict the run recorded, as a line of the verdicts file, for a fix or recheck at place: those of its own branch and of
// the steps before it, none of a branch beside it. A line of a worker's file that the run did not take is none.
export function acceptedVerdicts(state: RunState, place: Place): Verdict[] {
  // Beside: the two paths part at two branches of one parallel step ("<parallel step>:<branch>"), not at two parallel steps, one after the other.
  const beside = (path: string[] = []) => {
    const i = path.findIndex((b, at) => b !== place.branchPath[at]);
    return i >= 0 && path[i]!.split(':')[0] === place.branchPath[i]?.split(':')[0];
  };
  return [...new Map(state.verdicts.flatMap((v) => (v.verdict === 'void' || v.headSha === undefined || beside(v.branchPath) ? [] : [[v.reviewer, { ...v, headSha: v.headSha }] as const]))).values()]
    .map((v) => ({ at: v.recordedAt, reviewer: v.reviewer, round: 0, verdict: v.verdict, ...(v.reason ? { reason: v.reason } : {}), headSha: v.headSha, treeSha: v.treeSha, baseSha: v.baseSha, ruleHash: v.ruleHash, ...(v.findings ? { findings: v.findings } : {}), ...(v.raised ? { raised: v.raised } : {}), ...(v.items ? { items: v.items } : {}), ...(v.cut ? { cut: v.cut } : {}), ...(v.surface ? { surface: v.surface } : {}) }));
}

// The standing of head by the run's verdicts, as the poll's review gate judges a pull request's (packages/config/src/verdict.mts standing): those the
// run recorded and the lines of its step's worker that hold for head (run-journal.mts unbound), each under the gates of the run's risk
// class or a higher one, by the review config the run recorded at its start (ReviewConfig), or by the worktree's where none of their
// fields is looser (flowOf, as a job's verdicts are read), so a change that tightens its own gates passes its review. Each counts on the run's base commit alone,
// whose tree the run recorded (changesOf), never on a base branch ref of the worktree, which its workers write: a head that merged a
// newer base takes a new review. The trees and new blobs of head and of each verdict that counts must read as their IDs name them (verifyHead).
// Gives the standing, the worker's new verdicts, why each new line does not count, and whether a reviewer's latest verdict fails.
export function reviewStanding(state: RunState, tree: string, head: string, lines: (Verdict | string)[]): { found: Standing; fresh: Verdict[]; unheld: Map<Verdict, string>; failing: boolean } {
  const plan = runPlan(state), { base, review } = runStart(state);
  if (base === null || review === null) throw new Error('the run recorded no base commit or review config');
  const own = flowOf(state.repo ?? '', tree).gates;
  const rules = new Set(RISKS.slice(rankOf(plan.risk, RISKS)).flatMap((r) => [ruleHashOf(r, review.gates[r]), ...(GATE_FIELDS.every((f) => looser(r, f, own[r][f], review.gates[r][f]) === null) ? [ruleHashOf(r, own[r])] : [])]));
  const git = hookFreeGit(tree), asked = new Map<string, string>(), unheld = new Map<Verdict, string>();
  const onBase = (v: Verdict) => (v.baseSha === base ? null : `base ${v.baseSha} is not the run's base ${base}`);
  for (const v of lines) if (typeof v !== 'string') { const why = unbound(git, head, rules, v, asked) ?? onBase(v); if (why !== null) unheld.set(v, why); }
  const fresh = lines.filter((v): v is Verdict => typeof v !== 'string' && !unheld.has(v));
  const now = new Date().toISOString();
  const verdicts = [...state.verdicts.filter((v) => rules.has(v.ruleHash) && v.baseSha === base), ...fresh.map((v) => ({ ...v, recordedAt: now }))];
  const { links } = changesOf(tree, state, head, verdicts.map((v) => v.treeSha));
  const at = { headSha: head, baseSha: base };
  const sensitive = (files: string[]) => sensitiveFiles(files, review.sensitivePaths, links);
  const found = standing(verdicts, { treeSha: git('rev-parse', `${head}^{tree}`).trim(), baseSha: base }, Math.max(review.gates[plan.risk].review, plan.gate.review), (v) => freshness(git, v, at, { recheckShare: review.recheckShare, sensitive }));
  const latest = new Map(verdicts.filter((v) => v.verdict !== 'void').sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt)).map((v) => [v.reviewer, v]));
  return { found, fresh, unheld, failing: [...latest.values()].some((v) => v.verdict === 'fail') };
}
