// How an issue's text is read (docs/decisions/0007-specs-checked-once-when-written.md): its goal, size, done items and start
// conditions, and the ready check, without I/O. The workflow's text.mts, the watcher, the bench and the trackers read an issue here.
import { RISKS, type Risk, SIZES } from './ranks.mts';
import { brief, prose, shown, uncommented, words } from './prose.mts';

// The most words of a ready spec.
export const MAX_WORDS = 200;
// The most Done when items of a ready spec: S and M, and L.
export const MAX_DONE = 6;
export const MAX_DONE_L = 8;

// A done item's check: Check: and the command in a code span, the command its first group; it never runs into a further code span.
export const CHECK = /\bCheck: `([^`\n]*[^`\s][^`\n]*)`/;

// The body without fenced code and HTML comments, such as the agent marker of a filed issue: neither is read as spec text.
const outsideCode = (body: string) => uncommentedOutsideSpans(body.replace(/\r\n?/g, '\n').replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' '));
// A code span holds no comment: `<!--` in one opens nothing.
const uncommentedOutsideSpans = (text: string) => {
  const spans: string[] = [];
  const masked = text.replace(/`[^`\n]*`/g, (span) => `\u0000${spans.push(span) - 1}\u0000`);
  return uncommented(masked).replace(/\u0000(\d+)\u0000/g, (_, i: string) => spans[Number(i)] ?? '');
};

// The items of a text's Done when part (a label or a heading), outside code and HTML comments: an issue's done items or a pull request's done rows.
export const doneItems = (body: string): string[] => {
  // The Done when part runs to the first line at the margin that is neither blank nor a list item: a heading or the next label.
  const part = /^[#*_ \t]*Done when\b[^\n]*\n([\s\S]*?)(?=^(?![ \t]|[-*+][ \t]|\d+[.)][ \t]|$)|(?![\s\S]))/im.exec(outsideCode(body))?.[1] ?? '';
  const bullet = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]/;
  const top = Math.min(...part.split('\n').map((line) => bullet.exec(line)?.[1]?.length ?? Infinity));
  // An item holds its wrapped lines and sub-items.
  return part.split('\n').reduce<string[]>((items, line) => {
    if (bullet.exec(line)?.[1]?.length === top) items.push(line);
    else if (items.length) items[items.length - 1] += `\n${line}`;
    return items;
  }, []);
};

// The lines of a body GitHub shows as text: none of a fenced block or an HTML comment, read line by line as CommonMark reads them. A block
// ends with the list item it stands in, so at a line indented less than that item's text; a comment that opens within a line and does not
// close there is text. In doubt a line shows: one hidden too much is a held row nobody sees.
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const MARKER = / {0,3}(?:[-*+]|\d{1,9}[.)])(?: +|$)/y;
function shownLines(body: string): string[] {
  const out: string[] = [];
  // items: the column the text of each open list item starts at, the innermost last.
  const items: number[] = [];
  let fence: string | null = null, comment = false;
  for (const line of body.replace(/\r\n?/g, '\n').replaceAll('\t', '    ').split('\n')) {
    const at = line.search(/\S/);
    if (at >= 0 && at < (items.at(-1) ?? 0)) { fence = null; comment = false; }
    while (at >= 0 && at < (items.at(-1) ?? 0)) items.pop();
    let start = items.at(-1) ?? 0, from = 0;
    if (comment) {
      const end = line.indexOf('-->');
      if (end < 0) continue;
      comment = false;
      from = end + 3;
    } else if (fence === null) {
      for (MARKER.lastIndex = start; MARKER.test(line); MARKER.lastIndex = start) items.push(start = MARKER.lastIndex);
    }
    const [, mark, rest = ''] = FENCE.exec(line.slice(start)) ?? [];
    if (fence !== null) {
      if (mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length && !rest.trim()) fence = null;
      continue;
    }
    if (from === 0 && mark !== undefined && !(mark[0] === '`' && rest.includes('`'))) { fence = mark; continue; }
    // Comments are looked for outside code spans, whose ends are backtick runs of one length.
    const plain = line.replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g, (span) => ' '.repeat(span.length));
    let text = '';
    for (;;) {
      const open = plain.indexOf('<!--', from), close = open < 0 ? -1 : plain.indexOf('-->', open + 2);
      if (close < 0) {
        comment = open >= 0 && !line.slice(start, open).trim();
        if (!comment) text += line.slice(from);
        break;
      }
      text += line.slice(from, open);
      from = close + 3;
    }
    out.push(text);
  }
  return out;
}

// The status a row of a pull request's Done when part states, the first one: at its start, in a table cell, or after the item and a colon
// or dash. Not met and not checked, groups 1 and 2, also count after a bracket or the end of a sentence, where a met may be the item's own text.
const ROW_STATUS = /(?:^(?:(?:[-*+\u2013\u2014]|\d+[.)]) )?(?:\[[ xX]?\] )?|[|:]| [-\u2013\u2014])[^\p{L}\p{N}|:.!?;(\-\u2013\u2014]*(?:(not (?:met|checked))(?!\p{L})|met(?= ?(?:[^\p{L}\p{N} ]|$)))|[.!?;(][^\p{L}\p{N}|:.!?;(\-\u2013\u2014]*(not (?:met|checked))(?!\p{L})/iu;
// The lines of a text, each without its indentation, a status that wraps between its two words on one line.
const rowLines = (text: string) => text.replace(/\b(not[*_`]*)[ \t]*\n[ \t>]*(?=[*_`]*(?:met|checked)\b)/gi, '$1 ').split('\n').map((line) => line.replace(/\s+/g, ' ').replace(/^[ >]+/, ''));
// Whether a done row, its wrapped lines and sub-items included, states a status.
export const statesStatus = (row: string): boolean => rowLines(row).some((line) => ROW_STATUS.test(line));
// The rows of a pull request's Done when parts that say not met or not checked, each as one line without its markup, whoever wrote the
// text. A part under a heading runs to the next heading of its level or above, one under a label to the next heading or bold label.
export function heldRows(body: string): string[] {
  const rows: string[] = [];
  let level = 0;
  for (const line of rowLines(shownLines(body).join('\n'))) {
    const heading = /^#{1,6}(?= )/.exec(line)?.[0].length, status = ROW_STATUS.exec(line);
    if (/^[#*_ ]*Done when\b/i.test(line)) level = Math.min(level || 7, heading ?? 7);
    else if (heading !== undefined ? heading <= level : level === 7 && !status && /^(?:\*\*|__)[^*_]+(?::(?:\*\*|__)|(?:\*\*|__):)/.test(line)) level = 0;
    if (level && (status?.[1] ?? status?.[2]) !== undefined) rows.push(line.replace(/^(?:(?:[-*+]|\d+[.)]) )?(?:\[[ xX]?\] )?/, '').replace(/\*\*|__/g, '').trim());
  }
  return rows;
}

// A GitHub issue form renders each field as a heading with its value on the lines below it (GitHub Docs, "Syntax for issue forms"),
// and an optional field left empty as this text: no value.
const NO_RESPONSE = '_No response_';
// The value lines of each `### <name>` field outside code, up to the next heading, without list markers or blank lines; a field that
// holds only NO_RESPONSE is left out, and one whose value code blanked (a field with `render:`) has no line.
const formFields = (code: string, name: string) => [...code.matchAll(new RegExp(String.raw`^#{1,6}[ \t]+${name}[ \t]*\n([\s\S]*?)(?=^#{1,6}[ \t]|(?![\s\S]))`, 'gim'))]
  .map((m) => (m[1] ?? '').split('\n').map((line) => line.trim().replace(/^(?:[-*+>]|\d+[.)])[ \t]*/, '')).filter(Boolean))
  .filter((lines) => !(lines.length === 1 && lines[0] === NO_RESPONSE));

// The value of an issue body's Size line (`**Size:** M`) outside code, else the first line of its Size form field, null without one.
export const size = (body: string) => {
  const code = outsideCode(body);
  return /^[*_ \t]*Size[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, 'Size').find((lines) => lines.length)?.[0] ?? null;
};

// The value of an issue body's Goal line (`**Goal:** text`) outside code, else the first line of its Goal heading or form field, null
// without one.
export const goal = (body: string) => {
  const code = outsideCode(body);
  return /^[*_ \t]*Goal[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, 'Goal').find((lines) => lines.length)?.[0] ?? null;
};

// The value of an issue body's Risk line (`**Risk:** high (shared module)`) outside code, else the first line of its Risk form field, with
// the level it starts with, null for none; null without one.
export const risk = (body: string): { level: Risk | null; raw: string } | null => {
  const code = outsideCode(body);
  const raw = /^[*_ \t]*Risk[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, 'Risk').find((lines) => lines.length)?.[0];
  if (raw === undefined) return null;
  const word = /^[*_`]*([a-z]+)(?=$|[\s(:,*_`-])/i.exec(raw)?.[1]?.toLowerCase();
  return { level: RISKS.find((level) => level === word) ?? null, raw };
};

// The first line of each Done when item, without its list marker, checkbox and Check: command.
export const doneLines = (body: string) => doneItems(body).map((item) => (item.split('\n')[0] ?? '').replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, '').replace(/[ \t]*Check:.*$/, '').trim());

// The items of an issue body's Starts after lines (`**Starts after:** 2026-12-13T18:16Z, owner/repo#12`, also in a list or a quote)
// and Starts after form fields (one item or more per line) outside code, split at commas, each without its backticks: a UTC time
// (minutes, seconds optional) as its time in milliseconds, a pull request as owner/repo#number, any other item as bad; empty: the lines
// and fields with no item, whose items the ready check wants written out. All empty and 0 without either.
export const startsAfter = (body: string) => {
  const code = outsideCode(body);
  const labels = [...code.matchAll(/^(?:[-*_> \t]|\d+[.)])*Starts after[*_]*:[*_ \t]*(.*?)[*_ \t]*$/gim)].map((m) => m[1] ?? '');
  // A field that holds a Starts after line is read through that line.
  const fields = formFields(code, 'Starts after').filter((lines) => !lines.some((line) => /Starts after[*_]*:/i.test(line))).map((lines) => lines.join(','));
  const lines = [...labels, ...fields].map((value) => value.split(',').map((s) => s.trim().replace(/^`(.*)`$/, '$1').trim()).filter(Boolean));
  const items = lines.flat(), empty = lines.filter((l) => !l.length).length;
  const times: { item: string; at: number }[] = [], pulls: string[] = [], bad: string[] = [];
  for (const item of items) {
    const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?Z$/.test(item) ? Date.parse(item) : NaN;
    // A day the month lacks, as 2026-02-30, parses to another day.
    if (!Number.isNaN(at) && new Date(at).toISOString().startsWith(item.slice(0, -1))) times.push({ item, at });
    else if (/^(?!.*\.[Gg][Ii][Tt]#)[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}#[1-9]\d{0,9}$/.test(item)) pulls.push(item);
    else bad.push(item);
  }
  return { times, pulls, bad, empty };
};

// The ways an issue body breaks the goal rules of a ready spec (docs/decisions/0007-specs-checked-once-when-written.md): a Size of S, M or L,
// at most the goal kind's words, 1 to 6 done items (1 to 8 for size L) each with its check, no line left as an open question, and each Starts after line with items on it, each a UTC time or a pull request.
export const ready = (body: string): string[] => {
  const problems: string[] = [];
  const text = body.replace(/\r\n?/g, '\n');
  const code = outsideCode(text);
  const given = size(text);
  if (!(SIZES as readonly (string | null)[]).includes(given)) problems.push(`size: ${given === null ? 'no Size line' : shown(given)}, not ${SIZES.slice(0, -1).join(', ')} or ${SIZES.at(-1)}`);
  const after = startsAfter(text);
  for (const item of after.bad) problems.push(`starts after: ${shown(item)}, not a UTC time as 2026-12-13T18:16Z or a pull request as owner/repo#12`);
  if (after.empty) problems.push('starts after: a line with no item (write its items on the line itself, separated by commas)');
  const count = words(text).length;
  if (count > MAX_WORDS) problems.push(`body: ${count} words, over ${MAX_WORDS}`);
  const done = doneItems(text);
  const mostDone = given === 'L' ? MAX_DONE_L : MAX_DONE;
  if (done.length < 1 || done.length > mostDone) problems.push(`done: ${done.length} items, not 1 to ${mostDone}${done.length <= mostDone ? '' : given === 'L' ? ' (cut along independent deliverables or risk classes)' : ` (size L takes up to ${MAX_DONE_L})`}`);
  done.forEach((item, i) => { if (!CHECK.test(item)) problems.push(`done[${i}]: no Check: with the command in a code span`); });
  // An unclosed comment hides the text after it on GitHub, where the worker still reads it.
  if (code.replace(/`[^`\n]*`/g, ' ').includes('<!--')) problems.push('an unclosed HTML comment (<!--) hides the text after it: close it or delete it');
  for (const line of code.split('\n')) {
    if (/^\s*(\||#{1,6}(\s|$))/.test(line)) continue;
    if (/\?[\s*_]*$/.test(prose(line))) problems.push(`open question (decide it before ready): ${shown(brief(line.trim()))}`);
  }
  return problems;
};
