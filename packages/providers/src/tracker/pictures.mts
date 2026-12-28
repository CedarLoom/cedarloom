// The pictures of a ticket's text as files for its worker, which often cannot open their links: uploads on the tracker's own host alone
// (IssueProvider picture), each checked by its content. What cannot be loaded is named with the reason.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IssueProvider } from '@cedarloom/contracts/tracker';
import { escaped } from '@cedarloom/shared/child';
import { fileAt, firstErrorLine } from './http.mts';

const MAX_PICTURES = 10;
const MAX_BYTES = 5 << 20;
// The time all pictures of a text take together, as the watcher waits for them.
const TIME_MS = 60_000;
// The longest link a brief names in full: a picture may stand in the text itself, as a data link.
const MAX_SHOWN = 300;
// The link of a picture in Markdown: in angle brackets, or bare with one level of parentheses. In these patterns no two repeats match the
// same text, as others write it.
const LINK = String.raw`(?:<([^<>\n\x60]+)>|((?:[^\s<>()\x60]|\([^\s<>()\x60]*\))+))`;
// A picture in Markdown, whose alternative text may hold one level of brackets, with its link or by the label of a definition, and an img tag.
const PICTURE = new RegExp(String.raw`!\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\](?:\([ \t]*${LINK}|\[([^[\]\n]*)\])?|<img\b[^<>]*?\ssrc[ \t]*=[ \t]*["']([^"'<>\s\x60]+)`, 'gi');
const DEFINITION = new RegExp(String.raw`^[ \t>]*\[([^[\]\n]+)\]:[ \t]*(?:\n[ \t]*)?${LINK}`, 'gm');
const labelled = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();
// How each type a model reads starts, in Latin-1.
const TYPES: Record<string, (head: string) => boolean> = {
  png: (head) => head.startsWith('\x89PNG\r\n\x1a\n'),
  jpg: (head) => head.startsWith('\xff\xd8\xff'),
  gif: (head) => /^GIF8[79]a/.test(head),
  webp: (head) => head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP',
};

export type Picture = { link: string } & ({ file: string } | { why: string });

// Loads the pictures text names, the text of issues of repo by trusted authors, into folder, which no worker writes; null: the worker can
// read no folder, so each is only named.
export function loadPictures(tracker: Pick<IssueProvider, 'picture'>, repo: string, text: string, folder: string | null): Picture[] {
  // The first definition of a label counts, so it is set last.
  const defined = new Map([...text.matchAll(DEFINITION)].toReversed().map(([, label = '', angled, bare]) => [labelled(label), angled ?? bare]));
  const links = new Set([...text.matchAll(PICTURE)].flatMap(([, alt = '', angled, bare, label, src]) =>
    (angled ?? bare ?? src ?? defined.get(labelled(label || alt)))?.replaceAll('&amp;', '&') ?? []));
  const until = Date.now() + TIME_MS;
  // The uploads asked for, those that failed too, as each costs a call.
  let asked = 0;
  const load = (link: string): { file: string } | { why: string } => {
    if (folder === null) return { why: 'the session provider gives its workers no folder to read' };
    if (asked >= MAX_PICTURES) return { why: `a worker gets ${MAX_PICTURES} pictures at most` };
    const left = until - Date.now();
    if (left <= 0) return { why: 'no time was left for it' };
    try {
      asked++;
      const source = tracker.picture(repo, link, left);
      if (source === null) { asked--; return { why: "it is no upload on the tracker's own host" }; }
      const bytes = fileAt(source, MAX_BYTES, until), head = bytes.subarray(0, 12).toString('latin1');
      const type = Object.keys(TYPES).find((t) => TYPES[t]!(head));
      if (type === undefined) return { why: 'its content is no PNG, JPEG, GIF or WebP image' };
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const file = join(folder, `picture-${asked}.${type}`);
      writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' });
      return { file };
    } catch (e) { return { why: escaped(firstErrorLine(e)) }; }
  };
  return [...links].map((link) => ({ link: escaped(link.length > MAX_SHOWN ? `${link.slice(0, MAX_SHOWN)}...` : link), ...load(link) }));
}
