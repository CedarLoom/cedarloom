// Usage: node behavior-free.mts [--changed <base>]
// Run in the task branch's checkout. Exit 0 when the branch's change is behavior-free: every file it changes, committed, staged,
// unstaged or untracked, is a plain prose file (.md, .markdown, .rst, .adoc, mode 100644, not binary) that nothing follows, runs or
// reads. Not so: text agents or tools follow (a path the merge gate keeps for the owner, a skills, agents, commands, references,
// instructions, rules, prompts, templates, hooks, scorers or agent tool folder, an AGENTS, CLAUDE, GEMINI or SKILL file in any variant,
// a changelog or release notes), a path under the config's sensitivePaths, each also through the checkout's links, and a file another
// file names unless that one is plain prose too. Exit 1 with the first such file otherwise, or when nothing changed. Compares with
// --changed <base>, an ancestor of HEAD, else the one merge base with origin's default branch, fetched. Exit 2 on a usage error, a
// base that is no ancestor or several merge bases, or a failed git call. A flow step maps exit 0 to approved, 1 to ok and 2 to fail.
// The verdict holds as far as the checkout and the base passed do: the watcher's flow runs pass the commit the run's worktree started
// at, fetched from the watcher's own clone, after checking the checkout's objects give it the clone's tree. Without --changed, a branch behind origin's default branch, and any checkout with unmerged files, exit 1.
// A low or medium change it passes skips the review (skills/workflow/SKILL.md, builtin/implement-review).
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { extname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveConfig } from '@cedarloom/config/config';
import { branchDiffs, hookFreeGit } from '@cedarloom/shared/git';
import { help } from '@cedarloom/shared/help';
import { ownerOnly, unsafe } from '@cedarloom/watcher/merge-checks';
import { blockedPaths } from '@cedarloom/contracts/owner-paths';
import { escaped } from '@cedarloom/shared/child';
import { OWNER_ONLY, OWNER_ONLY_NAMES } from '@cedarloom/config/policy';

const PROSE = new Set(['.md', '.markdown', '.rst', '.adoc']);
// Path segments whose text agents or tools follow, beside the merge gate's own: compared folded, as the merge gate compares them.
const STEERING_NAMES = [...OWNER_ONLY_NAMES, 'skills', 'agents', 'commands', 'references', 'instructions', 'rules', 'prompts', 'templates', 'hooks', 'scorers', '.github', '.gitlab', '.gitea', '.forgejo', '.windsurf', '.cline', '.clinerules', '.roo', '.copilot', '.aider', '.continue', '.kiro', '.junie', 'agents.md', 'agents.override.md', 'claude.md', 'claude.local.md', 'gemini.md', 'skill.md', 'copilot-instructions.md'];
// Instruction and release text by file name, in any variant: AGENTS.override.md, CLAUDE.local.md, CHANGELOG-2026.md, release-notes-1.0.md.
const STEERING_FILE = /^(?:agents|claude|gemini|skill|copilot-instructions)(?:[.-][^/]*)?\.[a-z]+$|^(?:changelog|changes|history|news|release[-_ ]?notes|releases?)(?:[-_. ][^/]*)?$/i;

const isProse = (path: string) => PROSE.has(extname(path).toLowerCase());
// One fold for the path tests, as the merge gate folds: a checkout on macOS or Windows opens .Claude and a long s as .claude and s.
const fold = (path: string) => path.normalize('NFKC').toUpperCase().toLowerCase();
const fileName = (path: string) => path.split('/').at(-1) ?? '';
// Text with a NUL or a byte sequence that is no UTF-8 (read as U+FFFD) is no plain prose.
const plainText = (text: string) => !text.includes('\0') && !text.includes('\uFFFD');
type Tree = [string, () => string][];

// Whether path is text agents or tools follow, or under sensitivePaths, also through the links of tree ([path, read] pairs).
function follows(path: string, sensitivePaths: readonly string[], tree: Tree): boolean {
  return STEERING_FILE.test(fileName(path).normalize('NFKC')) || ownerOnly({ merge: { ownerOnlyPaths: [...OWNER_ONLY, ...sensitivePaths], ownerOnlyNames: STEERING_NAMES } }, [path], tree).length > 0;
}

// Whether a link of the checkout at link with target leads to path or a folder above it. One leaving the checkout, or with a .. after a
// name, which the file system resolves through that name's own link, may lead anywhere.
function reaches(link: string, target: string, path: string): boolean {
  const parts = target.split('/');
  if (target.startsWith('/') || parts.slice(parts.findIndex((p) => p !== '..')).includes('..')) return true;
  const at = posix.normalize(posix.join(posix.dirname(link), target)).replace(/\/$/, '');
  return at === '.' || at === '..' || at.startsWith('../') || fold(path) === fold(at) || fold(path).startsWith(`${fold(at)}/`);
}

// Why path, a file the change touches, is not behavior-free, or null. named: whether a file other than plain prose names it. tree: the
// checkout's links, as [path, read target] pairs.
export function steers(path: string, sensitivePaths: readonly string[], named: (name: string) => boolean, tree: Tree = []): string | null {
  if (unsafe([path]).length || /[\p{Cf}\\]/u.test(path) || path.split('/').some((s) => s === '' || s === '.' || s === '..')) return 'a path no command could quote';
  if (!isProse(path)) return 'not a prose file';
  if (follows(path, sensitivePaths, tree)) return 'text agents or tools follow, or under sensitivePaths';
  const link = tree.find(([at, read]) => reaches(at, read(), path));
  if (link) return `reached through the link ${escaped(link[0])}`;
  const name = fileName(path);
  if ([...new Set([name, name.normalize('NFKC')])].some(named)) return 'named by another file of the repository, which may read it';
  return null;
}

function main(args: string[]): number {
  const usage = () => { console.error('usage: node behavior-free.mts [--changed <base>]'); return 2; };
  let parsed;
  try { parsed = parseArgs({ args, options: { changed: { type: 'string' } } }); } catch { return usage(); }
  const given = parsed.values.changed;
  if (given !== undefined && (!given || given.startsWith('-'))) return usage();
  // Literal pathspecs: a changed file named like pathspec magic means itself.
  const top = hookFreeGit(process.cwd(), undefined, 120_000)('rev-parse', '--show-toplevel').replace(/\n$/, '');
  const git = hookFreeGit(top, undefined, 120_000, { GIT_LITERAL_PATHSPECS: '1' });
  let base: string;
  if (given) {
    base = git('rev-parse', '--verify', '--quiet', `${given}^{commit}`).trim();
    try { git('merge-base', '--is-ancestor', base, 'HEAD'); } catch { throw new Error(`${given} is not an ancestor of HEAD`); }
  } else {
    git('fetch', '--quiet', 'origin', 'HEAD');
    const bases = git('merge-base', '--all', 'HEAD', 'FETCH_HEAD').trim().split('\n').filter(Boolean);
    if (bases.length !== 1) throw new Error(`HEAD and origin's default branch have ${bases.length} merge bases; pass --changed <base>`);
    base = bases[0] as string;
    // A branch behind the default branch is judged on a checkout that lacks its newer config, code and links.
    try { git('merge-base', '--is-ancestor', 'FETCH_HEAD', 'HEAD'); } catch { console.log("behind origin's default branch: merge it in"); return 1; }
  }
  if (git('ls-files', '-u', '-z')) { console.log('unmerged files in the index'); return 1; }

  // Each file the branch changes against base, committed, staged or in the working tree, with the first reason its kind gives.
  const why = new Map<string, string | null>();
  const note = (path: string, reason: string | null) => { if (!why.get(path)) why.set(path, reason); };
  for (const range of branchDiffs(base)) {
    // Every submodule and every file as stored: no ignore setting or diff driver of the checkout hides one.
    const raw = git('diff', '--raw', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', ...range).split('\0');
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const [oldMode = '', newMode = ''] = (raw[i] ?? '').slice(1).split(' ');
      note(raw[i + 1] ?? '', [oldMode, newMode].every((m) => m === '000000' || m === '100644') ? null : `not a plain file (mode ${oldMode} to ${newMode})`);
    }
    for (const line of git('diff', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', ...range).split('\0')) {
      const [added, , path] = line.split('\t');
      if (path) note(path, added === '-' && isProse(path) ? 'a binary file' : null);
    }
  }
  for (const path of git('ls-files', '-z', '--others', '--exclude-standard').split('\0').filter(Boolean)) {
    const stat = path.endsWith('/') ? undefined : lstatSync(join(top, path));
    note(path, !stat?.isFile() ? 'not a plain file' : stat.mode & 0o111 ? 'an executable file' : null);
  }
  why.delete('');
  // Each version a changed file has, committed, staged and in the working tree, must be plain text.
  for (const [path, kind] of why) {
    if (kind || !isProse(path)) continue;
    // A version that is not there is skipped; a read that fails otherwise (a blob past the output buffer) fails the script.
    const stored = [`HEAD:${path}`, `:0:${path}`].filter((spec) => { try { git('cat-file', '-e', spec); return true; } catch { return false; } });
    const versions = [...stored.map((spec) => git('cat-file', 'blob', spec)), ...(existsSync(join(top, path)) ? [readFileSync(join(top, path), 'utf8')] : [])];
    if (!versions.every(plainText)) why.set(path, 'a binary file');
  }
  if (!why.size) { console.log('no change'); return 1; }

  const resolved = resolveConfig({ project: top });
  const sensitivePaths = [...resolved.sensitivePaths, ...blockedPaths(resolved.ownerPaths)];
  // The checkout's links, read only when a lookup passes one.
  const tree: Tree = git('ls-files', '-s', '-z').split('\0').filter((e) => e.startsWith('120000 ')).map((e) => {
    const [meta = '', path = ''] = e.split('\t');
    let target: string | undefined;
    return [path, () => (target ??= git('cat-file', 'blob', meta.split(' ')[1] ?? ''))];
  });
  // shortcut: names are followed one file deep, and a name another file builds or globs is missed; a case seen in a repository asks for a
  // manifest of the files code and instructions read.
  const named = (name: string) => {
    let out = '';
    try { out = git('grep', '--untracked', '--text', '-l', '-z', '-i', '-F', '-e', name); } catch (e) { if ((e as { status?: number }).status !== 1) throw e; }
    return out.split('\0').some((f) => f && (!isProse(f) || follows(f, sensitivePaths, tree) || tree.some(([at, read]) => reaches(at, read(), f))));
  };
  for (const [path, kind] of why) {
    const reason = kind ?? steers(path, sensitivePaths, named, tree);
    if (reason) { console.log(`${escaped(path)}: ${reason}`); return 1; }
  }
  console.log(`behavior-free: ${why.size} prose file${why.size === 1 ? '' : 's'}`);
  return 0;
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) {
    for (const line of String((e as { stderr?: unknown }).stderr || (e as Error).message).trim().split('\n')) console.error(escaped(line));
    process.exitCode = 2;
  }
}
