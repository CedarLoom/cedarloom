// Reads the edits of a GitHub issue's or pull request's text a command makes: the new text from the call, the old one from GitHub, which keeps
// it. The guard logs what changes; an issue edit whose texts this cannot read, and one that names a lower risk class, stays refused.
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { removalOkFor } from '../../core/config.mts';
import { ownersRead } from '../../core/guard-calls.mts';
import { type BodyEdit, fill, program } from '../../core/guard-names.mts';
import { bodyChange } from '../../core/removal-log.mts';
import { runGh } from './github.mts';
import { ghReadyRefs } from './ready.mts';

// The command an edit stands in: its text, its calls, the targets its redirects write, whether a call only reads, its folder, and until when to look
// old texts up: a later item counts as unread.
export type Shell = { command: string; calls: string[][]; written: string[]; reads: (words: string[]) => boolean; cwd: string; until: number };
export type Edited = { repo: string; n: string; change: string };
type Old = { labels: { name: string }[]; body: string };

// The rows of a here-document as the shell gives them: a quoted delimiter's as written, an unquoted one's where it fills in nothing.
const rows = (quote: string, body: string) => (quote || !/[$`\\]/.test(body) ? body : null);
// "$(cat <<'EOF' ...)" as a call's word, and cat > <file> <<'EOF' ... as a call.
const WORD_DOC = /^\$\(\s*cat\s*<<(['"]?)([\w.-]+)\1[ \t]*\n([\s\S]*?)\n\2\s*\)$/;
const FILE_DOC = /(?:^|[\n;&|])[ \t]*cat[ \t]*>[ \t]*(["']?)([^\s"'<>]+)\1[ \t]*<<(["']?)([\w.-]+)\3[^\n]*\n([\s\S]*?)\n\4[ \t]*(?=\n|$)/g;
// The programs besides the readers that may stand beside an edit from a file: they write no file its text comes from.
const BESIDE = new Set(['gh', 'curl', 'cd']);

// The text a call's word gives, or null where the shell fills it in in a form this does not read.
function worded(word: string, shell: Shell): string | null {
  if (!fill(word) || (shell.command.includes(`'${word}'`) && shell.command.split(word).length === shell.command.split(`'${word}'`).length)) return word;
  const [, quote = '', , body] = WORD_DOC.exec(word) ?? [];
  if (body !== undefined) return rows(quote, body);
  const file = /^\$\(\s*cat\s+(["']?)([^\s"'$`<>|;&()]+)\1\s*\)$/.exec(word)?.[2];
  return file === undefined ? null : filed(file, shell);
}

// The text a file holds when the edit reads it, or null where this cannot tell: the rows the command itself puts in it, else what it
// holds now where nothing else in the command may write it.
function filed(path: string, { command, calls, written, reads, cwd }: Shell): string | null {
  // A relative path counts from the folder of the one cd the command starts with; after any other it is unread.
  const moves = new Set(calls.filter((c) => program(c[0] ?? '') === 'cd').map((c) => c.slice(1).join(' ')));
  const [to = '.'] = moves;
  const known = !moves.size || (moves.size === 1 && program(calls[0]?.[0] ?? '') === 'cd' && /^[^-$`~*?][^$`~*?]*$/.test(to));
  if (path === '-' || /[$`~*?]/.test(path) || (!isAbsolute(path) && !known)) return null;
  const at = known ? resolve(cwd, to) : cwd;
  const same = (other: string) => resolve(at, other) === resolve(at, path);
  if (!calls.every((c) => !c.length || reads(c) || BESIDE.has(program(c[0] ?? '')))) return null;
  const docs = [...command.matchAll(FILE_DOC)].filter((m) => same(m[2]!));
  if (docs.length) return docs.length === 1 && new Set(written.filter(same)).size === 1 ? rows(docs[0]![3]!, docs[0]![5]!) : null;
  return written.some(same) || !statSync(resolve(at, path)).isFile() ? null : readFileSync(resolve(at, path), 'utf8');
}

// The issues and pull requests a call's edits change and how, or null where one of an issue stays refused; a pull request's text is the
// session's own, so an edit of it always passes. Every shell reading gives an edit again: an item is read once.
export async function readEdits(edits: BodyEdit[], shell: Shell): Promise<Edited[] | null> {
  const olds = new Map<string, Old>();
  const out: Edited[] = [];
  for (const { pull = false, refs, texts = [], files = [], exact = [] } of edits) {
    let text: string | null = null;
    try {
      const given = new Set([...exact, ...texts.map((t) => worded(t, shell)), ...files.map((f) => filed(f, shell))]);
      text = given.size === 1 ? [...given][0]! : null;
    } catch {
      // A file that is not there.
    }
    const items = refs.every((r) => typeof r === 'string') ? ghReadyRefs(['issue', ...refs]) : refs;
    for (const { repo, n } of items) {
      let change: string | null = null;
      try {
        // Another host than the lookup's own would show another item.
        if (repo !== null && n !== null && Date.now() < shell.until && !/\bGH_(?:HOST|REPO)\b|--hostname/.test(shell.command)) {
          const key = `${repo}#${n}`;
          const was = olds.get(key) ?? (JSON.parse(runGh([pull ? 'pr' : 'issue', 'view', n, '-R', repo, '--json', 'labels,body'])) as Old);
          olds.set(key, was);
          // The owner's consent label on the issue passes any edit of its text.
          const consent = ownersRead() ? removalOkFor(repo) : null;
          const agreed = pull || (consent !== null && was.labels.some((l) => l.name.toLowerCase() === consent));
          change = text === null ? (agreed ? UNREAD_TEXT : null) : bodyChange(was.body, text, agreed);
        }
      } catch {
        // An item no lookup shows.
      }
      if (change === null && !pull) return null;
      out.push({ repo: repo ?? '?', n: n ?? '?', change: change ?? UNREAD_TEXT });
    }
  }
  return out;
}
const UNREAD_TEXT = 'the guard could not read both texts';
