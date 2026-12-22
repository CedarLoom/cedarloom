// The values a tool command itself gives its variables, so the guard judges the words the shell will run (guard-core.mts).
import { enters, NAMED, type Piece, readShell, type Ref, type Word } from './read-shell.mts';

// A value that no shell splits, expands or reads as syntax once it stands in the command, but at its blanks.
const PLAIN = /^[\w@%+=:,./ -]*$/;
// One that stays one word without quotes; zsh reads a = at a word's start.
const ONE_WORD = /^[\w@%+:,./-][\w@%+=:,./-]*$/;
const runs = (value: string) => value.trim() !== '' && value.trim().split(/ +/).every((word) => ONE_WORD.test(word));
// The most texts one command is read as, and the most characters they may hold together.
const MOST = 48;
const MOST_CHARACTERS = 100_000;
// The most words it works out for one command: values that name each other grow without end.
const MOST_WORDS = 10_000;

// The texts of command with the variables it sets written out, one per combination of their values; the command alone where it knows none.
export function known(command: string, env: NodeJS.ProcessEnv, cwd: string): string[] {
  const read = command.includes('$') ? readShell(command, enters(cwd, env['HOME'])) : null;
  if (!read) return [command];
  const { sets, uses, programs, assigned, loops } = read;
  let words = 0;
  // Whether a loop alone gives a variable its value where it is used: no place but loops sets it.
  const inLoop = ({ name, loop }: { name: string; loop?: number | undefined }) => loop !== undefined && !assigned.has(name);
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
  function valuesOf({ name, sure, loop }: Ref, seen: string[] = []): string[] | null {
    const held = sets.get(name) && inLoop({ name, loop }) ? loops[loop!]!.words : sets.get(name);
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
  // A program a variable names may be a builtin that sets others, and an empty one leaves its place to the next word; one with a / in its
  // name is a file, unless its value holds more words.
  const harmless = (w: Word) => given(w.pieces, [])?.every((v) => runs(v) && !NAMED.has(v.trim().split(' ')[0]!))
    ?? (w.pieces.some((p) => typeof p === 'string' && p.includes('/')) && w.pieces.every((p) => p === null || typeof p === 'string' || sets.get(p.name) === undefined || sets.get(p.name)?.every((s) => s.pieces.every((q) => typeof q !== 'string' || !/\s/.test(q)))));
  if (!programs.every(harmless)) return [command];
  // A program with its first words in one variable: a shell that does not split them finds no such program.
  const alone = new Set(programs.filter((w) => w.pieces.length === 1).map((w) => w.from));
  const places = uses.map((use) => ({ ...use, values: valuesOf(use) })).filter((use) => use.values?.every((v) => use.quoted || ONE_WORD.test(v) || (alone.has(use.from) && runs(v))));
  const longest = places.reduce((sum, { values }) => sum + Math.max(...values!.map((v) => v.length)), command.length);
  let texts = [new Map<string, string>()];
  // A variable set at one place, or by the loop around it, holds one value wherever a text uses it; set at more, each use may have its own.
  const setAt = (name: string) => (assigned.get(name) ?? 0) + loops.filter((l) => l.name === name).length;
  const key = (use: Ref & { from: number }) => (setAt(use.name) < 2 ? use.name : `${use.name} ${inLoop(use) ? `loop ${use.loop}` : use.from}`);
  for (const [name, values] of new Map(places.map((p) => [key(p), p.values!]))) {
    texts = texts.flatMap((t) => values.map((v) => new Map([...t, [name, v]])));
    if (texts.length > MOST || texts.length * longest > MOST_CHARACTERS) return [command];
  }
  places.sort((a, b) => a.from - b.from);
  return [...new Set(texts.map((t) => {
    let at = 0;
    return places.map((use) => { const { from, to } = use; const part = command.slice(at, from) + t.get(key(use))!; at = to; return part; }).join('') + command.slice(at);
  }))];
}
