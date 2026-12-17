// Usage: node behavior-free.mts [--changed <base>]
// Run in the task branch's checkout. Exit 0 when the branch's change is behavior-free: every file it changes, committed, uncommitted
// or untracked, is prose (.md, .mdx, .markdown, .txt, .rst, .adoc) that nothing runs or reads. Prose that steers agents or tools
// is not: a file under a skills, agents, commands, references, instructions, rules, prompts, templates, .claude, .github or other
// agent folder, an AGENTS.md, CLAUDE.md, GEMINI.md or SKILL.md, a changelog or release notes, a path under the config's sensitivePaths,
// and a file whose name the repository's other files name, as code or a template reading it would. Exit 1 with the first such file
// otherwise, or when nothing changed. Compares with --changed <base>, else the merge base with origin's default branch, fetched.
// Exit 2 on a usage error or a failed git call. A routine change it passes skips the review (skills/workflow/SKILL.md, builtin/default).
import { realpathSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from '../../../core/config.mts';
import { hookFreeGit } from '../../../core/git.mts';
import { help } from '../../../core/help.mts';

const PROSE = new Set(['.md', '.mdx', '.markdown', '.txt', '.rst', '.adoc']);
// Folders whose text agents or tools follow, matched as any segment of the path, case ignored.
const STEERING_FOLDERS = new Set(['skills', 'agents', 'commands', 'references', 'instructions', 'rules', 'prompts', 'templates', 'hooks', '.claude', '.github', '.gitlab', '.gemini', '.codex', '.cursor', '.opencode', '.agents', '.cedarloom']);
const STEERING_NAMES = /^(?:agents|claude|gemini|skill|copilot-instructions)\.md$|^(?:changelog|changes|history|release[-_ ]?notes|releases?)(?:\.[a-z]+)?$/i;

const isProse = (path: string) => PROSE.has(extname(path).toLowerCase());

// Why path, a prose file the change touches, is not behavior-free, or null. named: whether another file of the repository names it.
export function steers(path: string, sensitivePaths: readonly string[], named: (name: string) => boolean): string | null {
  if (!isProse(path)) return 'not a prose file';
  const segments = path.split('/');
  if (segments.slice(0, -1).some((s) => STEERING_FOLDERS.has(s.toLowerCase()))) return 'in a folder agents or tools follow';
  const name = segments.at(-1) ?? '';
  if (STEERING_NAMES.test(name)) return 'instructions, a changelog or release notes';
  if (sensitivePaths.some((p) => { const at = p.replace(/\/$/, ''); return path === at || path.startsWith(`${at}/`); })) return 'under sensitivePaths';
  if (named(name)) return 'named by another file of the repository, which may read it';
  return null;
}

function main(args: string[]): number {
  const given = args[0] === '--changed' && args.length === 2 && args[1] && !args[1].startsWith('-') ? args[1] : undefined;
  if (args.length && !given) { console.error('usage: node behavior-free.mts [--changed <base>]'); return 2; }
  // Literal pathspecs: a changed file named like pathspec magic means itself.
  const git = hookFreeGit(process.cwd(), undefined, 120_000, { GIT_LITERAL_PATHSPECS: '1' });
  const top = git('rev-parse', '--show-toplevel').trim();
  const at = hookFreeGit(top, undefined, 120_000, { GIT_LITERAL_PATHSPECS: '1' });
  if (!given) at('fetch', '--quiet', 'origin', 'HEAD');
  const base = at('merge-base', 'HEAD', given ?? 'FETCH_HEAD').trim();
  // Both sides of a rename or copy count: --no-renames lists them as a deletion and an addition.
  const files = [...new Set([...at('diff', '--name-only', '-z', '--no-renames', base).split('\0'), ...at('ls-files', '-z', '--others', '--exclude-standard').split('\0')].filter(Boolean))];
  if (!files.length) { console.log('no change'); return 1; }
  const { sensitivePaths } = resolveConfig({ project: top });
  const named = (name: string) => {
    let out = '';
    try { out = at('grep', '--untracked', '-I', '-l', '-z', '-i', '-F', '-e', name); } catch (e) { if ((e as { status?: number }).status !== 1) throw e; }
    return out.split('\0').some((f) => f && !isProse(f));
  };
  for (const file of files) {
    const why = steers(file, sensitivePaths, named);
    if (why) { console.log(`${file}: ${why}`); return 1; }
  }
  console.log(`behavior-free: ${files.length} prose file${files.length === 1 ? '' : 's'}`);
  return 0;
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) {
    console.error(String((e as { stderr?: unknown }).stderr || (e as Error).message).trim());
    process.exitCode = 2;
  }
}
