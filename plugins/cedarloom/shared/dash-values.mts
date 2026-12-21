import type { ParseArgsOptionsConfig } from 'node:util';

// The arguments as parseArgs reads them where a value may start with one -: a string option takes the next word as its value
// (--input -5, as --input=-5), unless it starts with --. A word that starts with one - is a positional (-draft.md), as every flag
// of these scripts is long, and so are the words after it.
export function dashValues(args: string[], options: ParseArgsOptionsConfig): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const next = args[i + 1];
    if (arg === '--') return [...out, ...args.slice(i)];
    if (/^-[^-]/.test(arg)) return [...out, '--', ...args.slice(i)];
    if (arg.startsWith('--') && !arg.includes('=') && options[arg.slice(2)]?.type === 'string' && next !== undefined && next.startsWith('-') && !next.startsWith('--')) {
      out.push(`${arg}=${next}`);
      i++;
    } else out.push(arg);
  }
  return out;
}
