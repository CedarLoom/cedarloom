// The command text a shell call runs (sh -c), found as bash, dash, ksh and zsh find it: a c among the letters of an option, before or after
// others, says that there is one, and the first word behind all options is it.
import { shown, SPLIT } from '@cedarloom/config/guard-names';
import { filled } from './unwrap.mts';

// bash's long options, which it also takes with one dash before the first option of letters; those of VALUED take the next word.
const LONG = /^--?(?:debug|debugger|dump-po-strings|dump-strings|help|init-file|login|noediting|noprofile|norc|posix|pretty-print|protected|rcfile|restricted|verbose|version|wordexp)$/;
const VALUED = /^--?(?:init-file|rcfile)$/;
type Shell = 'bash' | 'dash' | 'ksh' | 'zsh';
// How many of the words after an option of letters are values of its own. bash and dash take one for each o (bash for each O too), wherever
// it stands; ksh and zsh read an option's name behind the o, else in the next word, and ksh a number for T.
function values(letters: string, next: string, shell: Shell): number {
  if (shell === 'bash' || shell === 'dash') return letters.replace(shell === 'bash' ? /[^oO]/g : /[^o]/g, '').length;
  const named = letters.endsWith('o') && letters.indexOf('o') === letters.length - 1 && !(shell === 'ksh' && /^[-+]/.test(next));
  return named || (shell === 'ksh' && letters.endsWith('T')) ? 1 : 0;
}
// A word that may be an option, a script or the text: the shell fills it in from its start or behind a - or +, and it may be several words, a
// substitution or, beside plain variables, holds nothing an option cannot.
function open(word: string): boolean {
  const rest = shown(word).replace(/\$(?:\w+|\{\w+\}|[@*#?!$-])/g, '');
  return filled(word) && /^[-+$`]/.test(shown(word)) && (word.includes(SPLIT) || /[$`]/.test(rest) || /^[-+\w]*$/.test(rest));
}
// Where one shell finds the text in a call's words, 0 where it runs none; file: the place of a script, which ksh runs as a text where no such
// file is there; open: the place of the first word that leaves it open.
function find(words: string[], shell: Shell): { text: number; file: number; open: number } {
  let [k, command, letters] = [1, false, false];
  for (; k < words.length; k++) {
    const word = words[k]!;
    if (open(word)) return { text: command ? k : 0, file: 0, open: k };
    if (!/^[-+]/.test(word)) break;
    if (word === '-' || word === '--' || (word === '+' && (shell === 'ksh' || shell === 'zsh'))) { k++; break; }
    let taken = 0;
    if (word.startsWith('--') || (shell === 'bash' && !letters && LONG.test(word))) taken = (shell === 'bash' && VALUED.test(word)) || (shell === 'zsh' && word === '--emulate') ? 1 : 0;
    else {
      letters = true;
      // What stands behind zsh's and ksh's o is a name.
      const own = shell === 'ksh' || shell === 'zsh' ? word.replace(/o.*$/s, 'o') : word;
      command ||= own.includes('c');
      taken = values(own === word ? word.slice(1) : '', words[k + 1] ?? '', shell);
      if (shell === 'zsh' && own.includes('b')) { k += taken + 1; break; }
    }
    // An unquoted value may be no word or several.
    const value = words.slice(k + 1, k + 1 + taken).findIndex((w) => w.includes(SPLIT));
    if (value >= 0) return { text: command ? k : 0, file: 0, open: k + 1 + value };
    k += taken;
  }
  const place = k < words.length ? k : 0;
  return { text: command ? place : 0, file: command ? 0 : place, open: 0 };
}

/** The texts a shell call (its words with the SPLIT marks) may run as commands, by any shell's reading, as a program's name does not tell which shell it is; null where the guard cannot tell which word is the text. script: whether the call may run a script or its input instead. */
export function shellTexts(words: string[]): { texts: string[]; script: boolean } | null {
  // An option of letters with a c, which names a text for a script too. Letters, then includes: one regex with c between two letter runs
  // backtracks quadratically on a long word.
  const named = words.findIndex((w, k) => k > 0 && /^-[A-Za-z]*$/.test(w) && w.includes('c'));
  const found = (['bash', 'dash', 'ksh', 'zsh'] as const).map((shell) => find(words, shell));
  const first = Math.min(...found.filter((f) => f.open).map((f) => f.open));
  if (found.some((f) => f.open && (f.text || named > f.open))) return null;
  const places = new Set(found.map((f) => f.text).filter(Boolean));
  const script = named < 0 || !places.size;
  for (const { file } of found) if (file && !filled(words[file]!)) places.add(file);
  if (named > 0) places.add(words[named + 1] === '--' ? named + 2 : named + 1);
  // Behind a word that may be the option itself, each word may be the text.
  return { texts: words.filter((w, k) => places.has(k) || (k > first && !filled(w))), script };
}
