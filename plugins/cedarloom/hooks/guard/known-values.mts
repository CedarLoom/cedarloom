// The values a tool command itself gives its variables, so the guard judges the words the shell will run (guard-core.mts).
import { NAMED, type Piece, readShell, type Ref } from './read-shell.mts';

// A value that no shell splits, expands or reads as syntax once it stands in the command, but at its blanks.
const PLAIN = /^[\w@%+=:,./ -]*$/;
// The most texts one command is read as, and the most characters they may hold together.
const MOST = 48;
const MOST_CHARACTERS = 100_000;
// The most words it works out for one command: values that name each other grow without end.
const MOST_WORDS = 10_000;

// The texts of command with the variables it sets written out, one per combination of their values; the command alone where it knows none.
export function known(command: string, env: NodeJS.ProcessEnv): string[] {
  const read = command.includes('$') ? readShell(command) : null;
  if (!read) return [command];
  const { sets, uses, programs } = read;
  let words = 0;
  // The values the pieces of a word may give, or null where one is unread.
  const given = (pieces: Piece[], seen: string[]): string[] | null => {
    if (++words > MOST_WORDS) return null;
    let out = [''];
    for (const piece of pieces) {
      const values = piece === null ? null : typeof piece === 'string' ? [piece] : piece.fallback === undefined ? valuesOf(piece, seen)
        : sets.has(piece.name) ? null : [piece.fallback, ...(env[piece.name] ? [env[piece.name]!] : [])];
      if (!values) return null;
      out = out.flatMap((text) => values.map((value) => text + value));
      if (out.length > MOST || out.some((text) => text.length > MOST_CHARACTERS)) return null;
    }
    return out.every((text) => PLAIN.test(text)) ? out : null;
  };
  // The values a variable may hold where it is used: every one the command gives it, once one of them surely stands. HOME is the session's.
  function valuesOf({ name, sure }: Ref, seen: string[] = []): string[] | null {
    const held = sets.get(name);
    if (held === undefined) return name === 'HOME' && env['HOME'] && PLAIN.test(env['HOME']) ? [env['HOME']] : null;
    if (!held || !sure || seen.includes(name)) return null;
    const out: string[] = [];
    for (const w of held) {
      const values = given(w.pieces, [...seen, name]);
      if (!values) return null;
      out.push(...values, ...(w.splits ? values.flatMap((v) => v.split(' ')) : []));
    }
    return [...new Set(out)];
  }
  // A program a variable names may be a builtin that sets others; one with a / in its name is a file.
  if (!programs.every((w) => given(w.pieces, [])?.every((v) => !NAMED.has(v.trim().split(' ')[0]!)) ?? w.pieces.some((p) => typeof p === 'string' && p.includes('/')))) return [command];
  const places = uses.map((use) => ({ ...use, values: valuesOf(use) })).filter((use) => use.values !== null);
  const longest = places.reduce((sum, { values }) => sum + Math.max(...values!.map((v) => v.length)), command.length);
  let texts = [new Map<string, string>()];
  for (const name of new Set(places.map((p) => p.name))) {
    const values = places.find((p) => p.name === name)!.values!;
    texts = texts.flatMap((t) => values.map((v) => new Map([...t, [name, v]])));
    if (texts.length > MOST || texts.length * longest > MOST_CHARACTERS) return [command];
  }
  places.sort((a, b) => a.from - b.from);
  return [...new Set(texts.map((t) => {
    let at = 0;
    return places.map(({ from, to, name }) => { const part = command.slice(at, from) + t.get(name)!; at = to; return part; }).join('') + command.slice(at);
  }))];
}
