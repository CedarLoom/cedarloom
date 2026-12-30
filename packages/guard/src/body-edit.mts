// Reads the edits of a GitHub issue's or pull request's text a command makes: the new text from the call, the old one from GitHub, which keeps
// it. The guard logs what changes; an issue edit whose texts this cannot read stays refused.
import { accessSync, closeSync, constants, existsSync, fstatSync, openSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { removalOkFor } from '@cedarloom/config/hook-settings';
import { ownersRead } from '@cedarloom/config/guard-calls';
import { type BodyEdit, fill, program } from '@cedarloom/config/guard-names';
import { githubHost } from '@cedarloom/contracts/origins';
import { bodyChange } from '@cedarloom/config/removal-log';
import { fromOutside } from '@cedarloom/shared/thread';
import { runGh } from './github.mts';
import { enters, readShell } from './read-shell.mts';
import { ghReadyRefs } from './ready.mts';

// The command an edit stands in: its text, its calls, whether a call only reads, its folder, the old texts read for it so far, and until when to
// look more up: a later item counts as unread.
type Shell = { command: string; calls: string[][]; reads: (words: string[]) => boolean; cwd: string; olds: Map<string, Old>; until: number };
export type Edited = { repo: string; n: string; change: string };
export type Old = { labels: { name: string }[]; body: string };

// The rows of a here-document as the shell gives them: a quoted delimiter's as written, an unquoted one's where it fills in nothing.
const rows = (quoted: boolean, body: string) => (quoted || !/[$`\\]/.test(body) ? body : null);
// "$(cat <<'EOF' ...)" as a call's word.
const WORD_DOC = /^\$\(\s*cat\s*<<(['"]?)([\w.-]+)\1[ \t]*\n([\s\S]*?)\n\2\s*\)$/;
// Whether a call beside an edit from a file writes no file: a gh call that downloads and checks out nothing, a cedarloom call on an issue, or a curl call that saves nothing.
const CURL_SAVES = /^(?:-[A-Za-z0-9#]*[oOJDcKw]|--(?:output|write-out|remote|dump|cookie-jar|trace|config|stderr|libcurl|etag-save|hsts|alt-svc))/;
const GH_KEEPS = new Set(['issue', 'pr', 'label', 'search', 'api', 'run']);
const savesNone = ([first = '', sub = '', verb = '', ...rest]: string[]) => (program(first) === 'gh' && GH_KEEPS.has(sub) && ![verb, ...rest].some((w) => ['checkout', 'develop', 'download'].includes(w)))
  || (program(first) === 'cedarloom' && ['issue', 'ready'].includes(sub)) || (program(first) === 'curl' && ![sub, verb, ...rest].some((w) => CURL_SAVES.test(w)));

// The text a call's word gives, or null where the shell fills it in in a form this does not read.
function worded(word: string, shell: Shell): string | null {
  if (!fill(word) || (shell.command.includes(`'${word}'`) && shell.command.split(word).length === shell.command.split(`'${word}'`).length)) return word;
  const [, quote = '', delimiter = '', body] = WORD_DOC.exec(word) ?? [];
  // A substitution drops the newlines at its end.
  const cut = (text: string | null) => text?.replace(/\n+$/, '') ?? null;
  if (body !== undefined) return body.split('\n').includes(delimiter) ? null : cut(rows(quote !== '', body));
  const file = /^\$\(\s*cat\s+(["']?)([^\s"'$`<>|;&()]+)\1\s*\)$/.exec(word)?.[2];
  return file === undefined ? null : cut(filed(file, shell));
}

// The programs that may stand beside an edit from a file, each run as its first word says.
const DIRECT = new Set(['gh', 'cedarloom', 'curl', 'cat', 'echo', 'printf', 'cd', 'pushd', 'popd', 'true', 'false', 'test', '[', '[[', 'ls', 'head', 'tail', 'wc', 'grep', 'rg', 'jq', 'diff', 'git', 'sleep', 'export', 'set']);
const LOOP = new Set(['for', 'do', 'done', 'if', 'then', 'else', 'fi']);
// A path that leaves a folder it entered: through a link, it leads elsewhere than its text says.
const LEAVES = /(?:^|\/)(?!\.\.?\/)[^/]+\/+(?:\.\/+)*\.\.(?:\/|$)/;
// The same file has the same place: its real folder and its name, or the file itself where a link leads to it.
function places(path: string): string[] {
  const found = [resolve(path)];
  try { found.push(join(realpathSync(dirname(path)), basename(path)).toLowerCase()); } catch { /* no such folder yet */ }
  try { const { dev, ino } = statSync(path); found.push(`${dev}:${ino}`); } catch { /* no such file yet */ }
  return found;
}

// What a regular file holds; a pipe or a device gives null and is not waited for.
function contents(file: string): string | null {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try { return fstatSync(fd).isFile() ? readFileSync(fd, 'utf8') : null; } finally { closeSync(fd); }
}

// The text a file holds when the edit reads it, or null where this cannot tell: the rows the command itself surely put in it before with
// cat > <file> <<'EOF', else what it holds now where nothing in the command may write it.
function filed(path: string, { command, calls, reads, cwd }: Shell): string | null {
  const enter = enters(cwd, undefined);
  const { statements, sets } = readShell(command, enter) ?? {};
  if (!statements || sets?.has('CDPATH') || sets?.has('cdpath') || process.env['CDPATH'] || path === '-' || /[$`~*?]/.test(path) || !calls.every((c) => !c.length || LOOP.has(c[0]!) || reads(c) || savesNone(c))) return null;
  // Behind a shell or a wrapper, an edit may run in another folder or after another write.
  if (statements.some((s) => !DIRECT.has(s.words[0] ?? '') && s.words.length > 0)) return null;
  // A relative path counts from the folder of the one cd the command starts with; after any other it is unread.
  const moves = statements.filter((s) => ['cd', 'pushd', 'popd'].includes(s.words[0] ?? ''));
  const to = moves[0]?.words[1] ?? '';
  const moved = moves.length === 1 && moves[0] === statements[0] && moves[0]!.words.length === 2 && /^[^-$`~*?][^$`~*?]*$/.test(to) && statements.slice(1).every((s) => s.before.has(0)) && enter(to);
  // The folder as the disk has it, so a .. of the path leads where the program's own does; unread where the cd leaves a link.
  const real = realpathSync(resolve(cwd, moved ? to : ''));
  if (moved && (LEAVES.test(to) || real !== realpathSync(resolve(realpathSync(cwd), to)))) return null;
  const at = (p: string | null) => (p !== null && !/[$`~*?]/.test(p) && !LEAVES.test(p) && (isAbsolute(p) || !moves.length || moved) ? resolve(real, p) : null);
  const file = at(path);
  const written = statements.flatMap((s, n) => s.redirects.filter((r) => r.op.includes('>') && r.to !== '/dev/null' && !(r.op === '>&' && /^(?:\d+|-)$/.test(r.to ?? ''))).map((r) => ({ s, n, op: r.op, to: at(r.to) })));
  if (file === null || written.some((w) => w.to === null)) return null;
  const own = places(file);
  const here = written.filter((w) => places(w.to!).some((p) => own.includes(p)));
  if (!here.length) return contents(file);
  // A cat that cannot write the file leaves what it holds.
  accessSync(existsSync(file) ? file : dirname(file), constants.W_OK);
  const [{ s, n, op }] = here as [(typeof here)[0]];
  const doc = s.redirects.every((r) => r.fd === '') ? s.redirects.find((r) => r.doc)?.doc : undefined;
  const after = statements.every((o) => o === s || o.before.has(n) || !o.words.some((w) => w === null || w.includes(basename(file))));
  return here.length === 1 && op === '>' && doc && !doc.strip && s.words.length === 1 && s.words[0] === 'cat' && s.redirects.length === 2 && after ? rows(doc.quoted, doc.body) : null;
}

// The text an edit sends, or null where the guard cannot read it or it has several.
function sentText({ texts = [], files = [], exact = [] }: Pick<BodyEdit, 'texts' | 'files' | 'exact'>, shell: Shell): string | null {
  try {
    const given = new Set([...exact, ...texts.map((t) => worded(t, shell)), ...files.map((f) => filed(f, shell))]);
    return given.size === 1 ? [...given][0]! : null;
  } catch {
    // A file that is not there or cannot be written.
    return null;
  }
}

// The issues and pull requests a call's edits change, with how its text changes. unread: whether one of an issue stays refused; a pull request's text is the
// session's own, so an edit of it always passes. releases: whether the outside line of an issue goes, or may, as its new text is not read. Every shell reading
// gives an edit again: an item is read once.
export function readEdits(edits: BodyEdit[], shell: Shell): { edited: Edited[]; unread: boolean; releases: boolean } {
  const { olds } = shell;
  const edited: Edited[] = [];
  let unread = false, releases = false;
  for (const { pull = false, refs, ...edit } of edits) {
    const text = sentText(edit, shell);
    const items = refs.every((r) => typeof r === 'string') ? ghReadyRefs(['issue', ...refs]) : refs;
    for (const { repo, n } of items) {
      let change: string | null = null;
      try {
        // Another host than the lookup's own would show another item.
        if (repo !== null && n !== null && Date.now() < shell.until && !/\bGH_(?:HOST|REPO)\b|--hostname/.test(shell.command) && !(githubHost() !== 'github.com' && shell.calls.some((c) => c.some((w) => /^(?:https?:\/\/)?(?:api|uploads)\.github\.com(?:[:/]|$)/i.test(w))))) {
          const key = `${repo}#${n}`;
          const was = olds.get(key) ?? (JSON.parse(runGh([pull ? 'pr' : 'issue', 'view', n, '-R', repo, '--json', 'labels,body'])) as Old);
          olds.set(key, was);
          if (!pull && fromOutside(was.body) && !fromOutside(text)) releases = true;
          // The owner's consent label on the issue passes any edit of its text.
          const consent = ownersRead() ? removalOkFor(repo) : null;
          if (text !== null) change = bodyChange(was.body, text);
          else if (consent !== null && was.labels.some((l) => l.name.toLowerCase() === consent)) change = UNREAD_TEXT;
        }
      } catch {
        // An item no lookup shows.
      }
      if (change === null && !pull) unread = true;
      else edited.push({ repo: repo ?? '?', n: n ?? '?', change: change ?? UNREAD_TEXT });
    }
  }
  return { edited, unread, releases };
}
const UNREAD_TEXT = 'the guard could not read both texts';
