// --help for a script: a script's usage is its opening comment block.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// True when the module at `url` is the script Node was started with.
export function isMain(url: string): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url));
  } catch {
    return false;
  }
}

// With --help as the first argument, prints the opening // comment of the script at `url`, then `more`,
// and returns true so the caller exits without running. Only the first argument counts, so --help passed
// as an option value or after `--` runs normally.
export function help(
  url: string,
  args: readonly string[],
  more = '',
  write: (text: string) => void = (text) => { process.stdout.write(text); },
): boolean {
  if (args[0] !== '--help') return false;
  const lines = readFileSync(fileURLToPath(url), 'utf8').replace(/\r\n/g, '\n').split('\n');
  const head = lines.slice(lines[0]?.startsWith('#!') ? 1 : 0);
  const end = head.findIndex((line) => !line.startsWith('//'));
  const comment = head.slice(0, end < 0 ? head.length : end).map((line) => line.replace(/^\/\/ ?/, ''));
  const text = [...comment, more].filter(Boolean).join('\n');
  // The compiled script prints the command that runs where it sits (under node_modules Node strips no types).
  write(`${url.endsWith('.mjs') ? text.replaceAll('.mts', '.mjs') : text}\n`);
  return true;
}
