// --help for a script: a script's usage is its opening comment.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// With --help as the first argument, prints the opening comment of the script at url, then more, and returns true: the caller runs
// nothing. Only the first argument counts, so --help as an option's value or a command's argument after `--` runs as before.
export function help(url: string, args: readonly string[], more = ''): boolean {
  if (args[0] !== '--help') return false;
  const lines = readFileSync(fileURLToPath(url), 'utf8').split(/\r?\n/);
  const head = lines.slice(lines[0]?.startsWith('#!') ? 1 : 0);
  const end = head.findIndex((line) => !line.startsWith('//'));
  const comment = head.slice(0, end < 0 ? head.length : end).map((line) => line.replace(/^\/\/ ?/, ''));
  process.stdout.write(`${[...comment, more].filter(Boolean).join('\n')}\n`);
  return true;
}
