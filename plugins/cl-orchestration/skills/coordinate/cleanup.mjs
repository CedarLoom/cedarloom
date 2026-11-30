// Usage: node cleanup.mjs --items <file> --days-kept <n> [--now <ISO time>]: sorts the cleanup bot's items (bot-cleanup.md) into four groups and prints { gone, clean, local, open } as JSON; exit 0, or 2 for a bad argument or items file.
// The items file is a JSON array of { id, kind, path?, prs, running? }: path the absolute folder of an item on disk, prs its pull requests as gh prints them ({ number, state, closedAt?, headRefOid? }), running true while an agent works in it, required for the kinds in RUNS and absent for the others.
// gone: the path is not on disk. open: an agent runs, it has no pull request or one is open. local: done, with work only this machine holds. clean: done with nothing local, due once its last pull request closed daysKept days before now.
// A read that fails counts as local work, so an item that cannot be read is never clean.
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { hookFreeGit } from './delete-branch.mjs';
import { escaped, isMain, json } from './policy.mjs';

const KINDS = ['workspace', 'worktree', 'job', 'clone', 'worker', 'chat', 'branch', 'container'];
// The kinds an agent can work in: their items must say whether one runs.
const RUNS = ['workspace', 'worktree', 'job', 'clone', 'worker'];
const STATES = ['OPEN', 'MERGED', 'CLOSED'];
const COMMIT = /^[0-9a-f]{40}$/;
const DAY = 86_400_000;

// The errors of a parsed items file, one line each.
export function itemErrors(items) {
  if (!Array.isArray(items)) return ['the items file holds no JSON array'];
  const ids = new Set();
  return items.flatMap((item, i) => {
    const at = `item ${i}`;
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return [`${at} is no object`];
    const errors = [];
    if (typeof item.id !== 'string' || !item.id) errors.push(`${at}: id is no text`);
    else if (ids.has(item.id)) errors.push(`${at}: id ${item.id} is taken`);
    else ids.add(item.id);
    if (!KINDS.includes(item.kind)) errors.push(`${at}: kind is none of ${KINDS.join(', ')}`);
    if (item.path !== undefined && (typeof item.path !== 'string' || !isAbsolute(item.path))) errors.push(`${at}: path is no absolute path`);
    if (RUNS.includes(item.kind)) {
      if (typeof item.running !== 'boolean') errors.push(`${at}: running is no boolean`);
    } else if (item.running !== undefined) errors.push(`${at}: running is only for kinds ${RUNS.join(', ')}`);
    if (!Array.isArray(item.prs)) errors.push(`${at}: prs is no array`);
    else item.prs.forEach((pr, k) => {
      if (!Number.isInteger(pr?.number) || !STATES.includes(pr?.state)) errors.push(`${at}: prs[${k}] needs a number and a state of ${STATES.join(', ')}`);
      else if (pr.closedAt != null && Number.isNaN(Date.parse(pr.closedAt))) errors.push(`${at}: prs[${k}].closedAt is no time`);
      else if (pr.headRefOid != null && !COMMIT.test(pr.headRefOid)) errors.push(`${at}: prs[${k}].headRefOid is no commit`);
    });
    return errors;
  });
}

// The work in one checkout that no remote holds: changed or untracked files, a stash, and commits on no remote and in no pull request head.
// A worktree shares its stash and branches with its repository, so only its HEAD counts there.
function checkoutWork(dir, heads, gitIn) {
  const git = gitIn(dir);
  const work = [];
  const changed = git('status', '--porcelain=v1', '-z', '--untracked-files=all').split('\0').filter(Boolean).length;
  if (changed) work.push(`changed or untracked files: ${changed}`);
  const worktree = realpathSync(git('rev-parse', '--path-format=absolute', '--git-dir').trim()) !== realpathSync(git('rev-parse', '--path-format=absolute', '--git-common-dir').trim());
  if (!worktree && git('stash', 'list').trim()) work.push('a stash');
  const known = heads.filter((oid) => {
    try { git('cat-file', '-e', `${oid}^{commit}`); return true; } catch { return false; }
  });
  const born = (() => { try { git('rev-parse', '--verify', '-q', 'HEAD'); return true; } catch { return false; } })();
  const refs = [...(born ? ['HEAD'] : []), ...(worktree ? [] : ['--branches'])];
  const commits = refs.length ? Number(git('rev-list', '--count', ...refs, '--not', '--remotes', ...known).trim()) : 0;
  if (commits) work.push(`commits on no remote: ${commits}`);
  // A linked worktree keeps its HEAD, index and objects in this checkout's .git, so deleting this checkout loses its work.
  if (!worktree) {
    const linked = git('worktree', 'list', '--porcelain', '-z').split('\0').filter((line) => line.startsWith('worktree ')).slice(1);
    for (const line of linked) {
      const path = line.slice('worktree '.length);
      work.push(...checkoutWork(path, heads, gitIn).map((found) => `worktree ${escaped(path)}: ${found}`));
    }
  }
  return work;
}

// The local-only work of a folder: of the checkout it is, or, for a folder that holds checkouts (a job folder), of each checkout in it
// and every other entry there, which no remote holds.
export function localWork(path, heads, gitIn = hookFreeGit) {
  try {
    if (!lstatSync(path).isDirectory()) return ['no folder (a file or a link)'];
    const top = (() => { try { return realpathSync(gitIn(path)('rev-parse', '--show-toplevel').trim()); } catch { return null; } })();
    if (top === realpathSync(path)) return checkoutWork(path, heads, gitIn);
    return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
      const inner = join(path, entry.name);
      if (!entry.isDirectory()) return [`${entry.name}: outside a checkout`];
      const innerTop = (() => { try { return realpathSync(gitIn(inner)('rev-parse', '--show-toplevel').trim()); } catch { return null; } })();
      if (innerTop !== realpathSync(inner)) return [`${entry.name}: outside a checkout`];
      return checkoutWork(inner, heads, gitIn).map((line) => `${entry.name}: ${line}`);
    });
  } catch (e) {
    return [`not read: ${escaped((e.stderr?.toString().trim() || e.message).split('\n')[0])}`];
  }
}

const onDisk = (path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

// items: a list itemErrors passes; now: milliseconds since the epoch.
export function sortItems(items, { daysKept, now, exists = onDisk, work = localWork }) {
  const groups = { gone: [], clean: [], local: [], open: [] };
  for (const item of items) {
    const base = { id: item.id, kind: item.kind, ...(item.path === undefined ? {} : { path: item.path }) };
    if (item.path !== undefined && !exists(item.path)) {
      groups.gone.push(base);
      continue;
    }
    const why = [
      ...(item.running ? ['an agent runs'] : []),
      ...(item.prs.length ? [] : ['no pull request']),
      ...item.prs.filter((pr) => pr.state === 'OPEN').map((pr) => `pull request #${pr.number} is open`),
    ];
    if (why.length) {
      groups.open.push({ ...base, why });
      continue;
    }
    const heads = item.prs.map((pr) => pr.headRefOid).filter((oid) => oid != null);
    const local = item.path === undefined ? [] : work(item.path, heads);
    if (local.length) {
      groups.local.push({ ...base, work: local });
      continue;
    }
    const closed = item.prs.map((pr) => (pr.closedAt == null ? NaN : Date.parse(pr.closedAt)));
    // A pull request without a close time keeps the item, as its age is unknown.
    const last = closed.some(Number.isNaN) ? NaN : Math.max(...closed);
    groups.clean.push({ ...base, due: !Number.isNaN(last) && now - last >= daysKept * DAY });
  }
  return groups;
}

if (isMain(import.meta.url)) {
  try {
    const usage = 'usage: node cleanup.mjs --items <file> --days-kept <n> [--now <ISO time>]';
    const { values } = parseArgs({ args: process.argv.slice(2), strict: true, options: { items: { type: 'string' }, 'days-kept': { type: 'string' }, now: { type: 'string' } } });
    if (!values.items || !/^\d+$/.test(values['days-kept'] ?? '')) throw new Error(usage);
    const now = values.now === undefined ? Date.now() : Date.parse(values.now);
    if (Number.isNaN(now)) throw new Error(`${usage}: --now is no time`);
    const items = JSON.parse(readFileSync(values.items, 'utf8'));
    const errors = itemErrors(items);
    if (errors.length) throw new Error(errors.join('; '));
    console.log(json(sortItems(items, { daysKept: Number(values['days-kept']), now })));
  } catch (e) {
    console.error(escaped(e.message, ' '));
    process.exitCode = 2;
  }
}
