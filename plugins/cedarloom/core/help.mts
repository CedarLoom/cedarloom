// --help for a script: a script's usage is its opening comment.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// With --help before any `--`, prints the opening comment of the script at url, then more, and returns true: the caller runs nothing.
export function help(url: string, args: readonly string[], more = ''): boolean {
  const end = args.indexOf('--');
  if (!(end < 0 ? args : args.slice(0, end)).includes('--help')) return false;
  const lines = readFileSync(fileURLToPath(url), 'utf8').split('\n');
  const head = lines.slice(lines[0]?.startsWith('#!') ? 1 : 0);
  const comment = head.slice(0, head.findIndex((line) => !line.startsWith('//'))).map((line) => line.replace(/^\/\/ ?/, ''));
  process.stdout.write(`${[...comment, more].filter(Boolean).join('\n')}\n`);
  return true;
}
