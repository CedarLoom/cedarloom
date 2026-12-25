// Usage: node growth.mts <base> <head before the round>
// Run in the task branch's checkout once a fix round is committed. Compares the change before the round (<base>...<head before the round>)
// with the change now (<base>...HEAD), in added and removed lines, generated files and lockfiles left out and a moved file by the lines the move changed, and prints both. Exit 1 when the
// round made it larger by more than both limits of the config, flow.growth.percent and flow.growth.lines: it then prints the question to
// ask, keep, split or cut, and the files that grew most. Exit 2 on a usage error or a failed git call.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from '@cedarloom/config/config';
import { isLockfile } from '@cedarloom/config/verdict';
import { escaped } from '@cedarloom/shared/child';
import { hookFreeGit } from '@cedarloom/shared/git';
import { help } from '@cedarloom/shared/help';
import { generatedFile } from '@cedarloom/watcher/conflicts';

const SHOWN = 5;

function main(args: string[]): number {
  const [base, before] = args;
  if (!base || !before || args.length > 2 || args.some((a) => a.startsWith('-'))) { console.error('usage: node growth.mts <base> <head before the round>'); return 2; }
  const top = hookFreeGit(process.cwd())('rev-parse', '--show-toplevel').trim(), git = hookFreeGit(top);
  const { flow: { growth }, generated } = resolveConfig({ project: top });
  const left = generatedFile(generated);
  // The changed lines per file from the merge base of base and head to head: a binary file has none, a moved one those the move changed.
  // Each file is "<added>\t<removed>\t<path>\0", a moved one "<added>\t<removed>\t\0<old path>\0<path>\0".
  const lines = (head: string) => {
    const fields = git('diff', '--numstat', '-z', '--find-renames', '--no-ext-diff', '--no-textconv', `${base}...${head}`, '--').split('\0');
    const found = new Map<string, number>();
    for (let i = 0; fields[i]; i++) {
      const [added = '', removed = '', ...path] = fields[i]!.split('\t'), file = path.join('\t') || fields[i += 2]!;
      if (!left(file) && !isLockfile(file)) found.set(file, (Number(added) || 0) + (Number(removed) || 0));
    }
    return found;
  };
  const total = (files: Map<string, number>) => [...files.values()].reduce((sum, n) => sum + n, 0);
  const was = lines(before), now = lines('HEAD'), from = total(was), to = total(now), more = to - from;
  console.log(`the change had ${from} changed lines before the round and has ${to} now (${more < 0 ? '' : '+'}${more})`);
  if (more <= growth.lines || more * 100 <= from * growth.percent) return 0;
  const grown = [...now].map(([file, n]): [string, number] => [file, n - (was.get(file) ?? 0)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, SHOWN);
  console.log(`past the limit of ${growth.percent} percent and ${growth.lines} lines; most in ${grown.map(([file, n]) => `${escaped(file)} (+${n})`).join(', ')}`);
  console.log(`ask: This fix round grew the change from ${from} to ${to} lines. Keep it, split the new part into its own pull request, or cut it back to what the findings need?`);
  return 1;
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) {
    console.error(escaped(String((e as { stderr?: unknown }).stderr || (e as Error).message).trim()));
    process.exitCode = 2;
  }
}
