// The files of a raw git diff as Gitea and Forgejo serve it, or null for any text that is not a whole one: a comparison cut short
// must not read as fewer or smaller changes.
import type { ComparedFile } from '@cedarloom/contracts/tracker';

const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
// git quotes a path that holds a quote, a backslash or a control character, its bytes escaped as in C.
const unquoted = (path: string): string => {
  if (!path.startsWith('"')) return path;
  const bytes: number[] = [];
  for (const [part] of path.slice(1, -1).matchAll(/\\[0-7]{3}|\\.|[^\\]+/gu)) {
    if (part[0] !== '\\') bytes.push(...Buffer.from(part));
    else bytes.push(part.length === 4 ? Number.parseInt(part.slice(1), 8) : ESCAPES[part[1]!] ?? part.charCodeAt(1));
  }
  return Buffer.from(bytes).toString('utf8');
};
const side = (path: string): string => unquoted(path).slice(2);

// The path of a section that names it in its first line alone (binary, mode or empty file): both sides are the same there.
const samePath = (line: string): string | null => {
  const sides = line.slice('diff --git '.length);
  const half = (sides.length - 1) / 2;
  if (!Number.isInteger(half) || sides[half] !== ' ') return null;
  const [a, b] = [side(sides.slice(0, half)), side(sides.slice(half + 1))];
  return a && a === b ? a : null;
};

const EMPTY_BLOB = /^(?:e69de29|473a0f4)/;
const HEADER = /^(old mode|new mode|deleted file mode|new file mode|similarity index|rename from|rename to|copy from|copy to|index|---|\+\+\+) (.*)$/;

// One file's section, lines[0] its `diff --git` line.
function fileOf(lines: string[]): ComparedFile | null {
  const header = new Map<string, string>();
  let i = 1, binary = false;
  for (; i < lines.length && !lines[i]!.startsWith('@@ '); i++) {
    const found = HEADER.exec(lines[i]!);
    if (found) header.set(found[1]!, found[2]!);
    else if (/^Binary files .* differ$/.test(lines[i]!)) binary = true;
    else return null;
  }
  const hunks = lines.slice(i);
  let additions = 0, old = 0, added = 0;
  for (const line of hunks) {
    const hunk = old === 0 && added === 0 ? /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line) : null;
    if (hunk) { old = Number(hunk[1] ?? 1); added = Number(hunk[2] ?? 1); continue; }
    if (line.startsWith('\\')) continue;
    if (line[0] === '+') { added--; additions++; } else if (line[0] === '-') old--; else if (line[0] === ' ') { old--; added--; } else return null;
    if (old < 0 || added < 0) return null;
  }
  if (old !== 0 || added !== 0) return null;

  const [from, to] = header.has('rename from') ? [header.get('rename from'), header.get('rename to')] : [header.get('copy from'), header.get('copy to')];
  const created = header.has('new file mode'), deleted = header.has('deleted file mode');
  const blobs = /^([0-9a-f]+)\.\.([0-9a-f]+)/.exec(header.get('index') ?? '');
  // Without hunks a section is whole only where no content changed, or an empty file came or went.
  if (!hunks.length && !binary) {
    if (blobs ? !((created && EMPTY_BLOB.test(blobs[2]!)) || (deleted && EMPTY_BLOB.test(blobs[1]!))) : created || deleted || !(header.has('new mode') || header.get('similarity index') === '100%')) return null;
  }
  if ((created || deleted) && !blobs) return null;
  // git ends a path with a space in it with a tab.
  const marked = header.get(deleted ? '---' : '+++')?.replace(/\t$/, '');
  const path = to !== undefined ? unquoted(to) : marked !== undefined ? side(marked) : samePath(lines[0]!);
  if (!path || (from === undefined) !== (to === undefined)) return null;
  const status = created ? 'added' : deleted ? 'removed' : header.has('rename from') ? 'renamed' : header.has('copy from') ? 'copied' : 'modified';
  return { path, previousPath: from === undefined ? null : unquoted(from), status, additions, patch: hunks.length ? hunks.join('\n') : null };
}

// Both hosts answer 200 before git ends and, where it fails, write their error right behind what it gave, even in the middle of a line.
// Its url is always the host's own API page, which tells it from a changed line of such JSON.
const failed = (text: string): boolean => /^\{"message":.*,"url":"[^"]*\/api\/swagger"\}\n$/.test(text.slice(text.lastIndexOf('{"message":')));

export function diffFiles(text: string): ComparedFile[] | null {
  if (text === '') return [];
  if (!text.startsWith('diff --git ') || !text.endsWith('\n') || failed(text)) return null;
  const files = text.slice(0, -1).split(/\n(?=diff --git )/).map((section) => fileOf(section.split('\n')));
  return files.every((f) => f !== null) ? files : null;
}
