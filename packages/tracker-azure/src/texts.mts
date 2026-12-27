// The texts of Azure Boards as Markdown and back. Azure DevOps Services stores a work item's description and a comment as Markdown or as HTML,
// each with its format (https://devblogs.microsoft.com/devops/markdown-support-arrives-for-work-items/); a Server collection takes HTML.
import { azureConfig } from '@cedarloom/contracts/origins';

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decoded = (text: string): string => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (whole, dec?: string, hex?: string, name?: string) => {
  if (name) return NAMED[name.toLowerCase()]!;
  const code = dec ? Number(dec) : parseInt(hex!, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});

// Markdown for a description field, which loses text at a bare < or >: with both as entities, as Microsoft's own client sends them
// (https://github.com/microsoft/azure-devops-mcp/blob/main/src/utils.ts). An entity the text itself holds is kept apart from those.
const markdownField = (text: string): string => text.replace(/&(?=#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fieldMarkdown = decoded;

// Markdown as HTML that shows its characters, with its line breaks and spaces kept.
const markdownToHtml = (text: string): string =>
  text.replace(/\r\n?/g, '\n').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\t/g, '&#9;').replace(/^ | (?= |$)/gm, '&nbsp;').replace(/\n/g, '<br>');

type Element = { tag: string; attributes: string; kids: (Element | string)[] };
type Block = { text: string; line: boolean };

const TAGS = 'a|b|blockquote|br|code|del|div|em|font|h[1-6]|hr|i|img|input|li|ol|p|pre|s|span|strike|strong|table|tbody|td|th|thead|tr|u|ul';
const KNOWN_TAG = new RegExp(`</?(?:${TAGS})(?:[\\s/][^<>]*)?>`, 'i');
const TOKEN = /(<!--(?:(?!-->|<!--)[^])*-->)|<(\/?)([a-z][a-z\d]*)((?:"[^"]*"|'[^']*'|[^<>"'])*)>|[^<]+|</gi;
const VOID = /^(?:br|hr|img|input)$/;
const BLOCK = /^(?:blockquote|div|h[1-6]|hr|li|ol|p|pre|table|tbody|td|th|thead|tr|ul)$/;
const MARKS: Record<string, string> = { b: '**', strong: '**', i: '*', em: '*', s: '~~', strike: '~~', del: '~~' };
// Elements nested deeper count as their text alone, so no text exhausts the stack.
const MAX_DEPTH = 100;

function parsed(html: string): Element {
  const root: Element = { tag: '', attributes: '', kids: [] };
  const open = [root];
  for (const [token, comment, close, name, attributes = ''] of html.matchAll(TOKEN)) {
    const tag = name?.toLowerCase();
    if (comment || !tag) open.at(-1)!.kids.push(comment ? { tag: '!', attributes: comment, kids: [] } : token);
    else if (close) {
      const at = open.findLastIndex((e) => e.tag === tag);
      if (at > 0) open.length = at;
    } else {
      const element = { tag, attributes, kids: [] };
      if (VOID.test(tag)) open.at(-1)!.kids.push(element);
      else if (open.length < MAX_DEPTH) { open.at(-1)!.kids.push(element); open.push(element); }
    }
  }
  return root;
}

const attribute = (e: Element, name: 'alt' | 'href' | 'src'): string => {
  const [, double, single] = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(e.attributes) ?? [];
  return decoded(double ?? single ?? '').trim();
};
const isBlock = (kid: Element | string): boolean => typeof kid !== 'string' && (kid.tag === '!' || BLOCK.test(kid.tag) || kid.kids.some(isBlock));
const verbatim = (e: Element): string => e.kids.map((k) => (typeof k === 'string' ? decoded(k) : k.tag === 'br' ? '\n' : verbatim(k))).join('');

function inline(kid: Element | string): string {
  if (typeof kid === 'string') return decoded(kid.replace(/[ \t\r\n]+/g, ' '));
  if (kid.tag === 'br') return '\n';
  if (kid.tag === 'input') return /type\s*=\s*["']?checkbox/i.test(kid.attributes) ? (/\schecked\b/i.test(kid.attributes) ? '[x] ' : '[ ] ') : '';
  if (kid.tag === 'img') return `![${attribute(kid, 'alt')}](${attribute(kid, 'src')})`;
  if (kid.tag === 'code') { const code = verbatim(kid); return code.trim() ? `\`${code}\`` : code; }
  const text = kid.kids.map(inline).join('');
  const bare = text.trim();
  if (!bare) return text;
  const href = attribute(kid, 'href');
  // A mention of a person or a work item links by an attribute of its own: its text is what Markdown writes.
  const linked = kid.tag === 'a' && href && href !== bare && !/\sdata-vss-mention\b/i.test(kid.attributes);
  const mark = MARKS[kid.tag] ?? '';
  return text.replace(bare, () => (linked ? `[${bare}](${href})` : `${mark}${bare}${mark}`));
}

// The spaces HTML does not show are gone; a no-break space, which it does, becomes a plain one.
const line = (text: string): string => text.replace(/ {2,}/g, ' ').replace(/ ?\n ?/g, '\n').replace(/^[ \n]+|(?<![ \n])[ \n]+$/g, '').replaceAll('\u00a0', ' ');
const joined = (blocks: Block[]): string => blocks.map((b, i) => `${i === 0 ? '' : b.line && blocks[i - 1]!.line ? '\n' : '\n\n'}${b.text}`).join('');
const listed = (marker: string, text: string): string => marker + text.replace(/\n(?=[^\n])/g, `\n${' '.repeat(marker.length)}`);
const rows = (e: Element): Element[] => e.kids.flatMap((k) => (typeof k === 'string' ? [] : k.tag === 'tr' ? [k] : rows(k)));
const elements = (e: Element): Element[] => e.kids.filter((k): k is Element => typeof k !== 'string');

function block(e: Element): Block[] {
  const { tag } = e;
  if (tag === '!') return [{ text: e.attributes, line: true }];
  if (tag === 'hr') return [{ text: '---', line: false }];
  if (tag === 'pre') {
    const code = verbatim(e).replaceAll('\u00a0', ' ').replace(/^\n|\n$/g, '');
    let fence = '```';
    for (const [ticks] of code.matchAll(/`+/g)) if (ticks.length >= fence.length) fence = `${ticks}\``;
    return [{ text: `${fence}\n${code}\n${fence}`, line: false }];
  }
  if (tag === 'ul' || tag === 'ol') {
    let n = 0;
    // A list that stands in a list, not in an item of it, belongs to the item before it.
    return [{ text: elements(e).map((k) => (k.tag === 'li' ? listed(tag === 'ol' ? `${++n}. ` : '- ', items(k)) : listed('  ', items({ tag: '', attributes: '', kids: [k] })))).join('\n'), line: false }];
  }
  if (tag === 'table') {
    const cells = rows(e).map((row) => `| ${elements(row).map((c) => joined(blocks(c.kids)).split('\n').map((l) => l.trim()).filter(Boolean).join(' ').replaceAll('|', String.raw`\|`)).join(' | ')} |`);
    const width = elements(rows(e)[0] ?? e).length;
    return cells.length ? [{ text: [cells[0], `|${' --- |'.repeat(width)}`, ...cells.slice(1)].join('\n'), line: false }] : [];
  }
  const inner = blocks(e.kids);
  if (/^h\d$/.test(tag)) return inner.length ? [{ text: `${'#'.repeat(Number(tag[1]))} ${joined(inner).replace(/\n+/g, ' ')}`, line: false }] : [];
  if (tag === 'blockquote') return [{ text: joined(inner).replace(/^/gm, '> '), line: false }];
  return tag !== 'p' ? inner : inner.some((b) => b.text) ? [{ text: joined(inner), line: false }] : [];
}
const items = (e: Element): string => blocks(e.kids).map((b) => b.text).filter(Boolean).join('\n');

function blocks(kids: (Element | string)[]): Block[] {
  const out: Block[] = [];
  let run = '';
  const flush = () => {
    // An empty line of the site's editor is a <div><br></div>.
    if (/[^ ]/.test(run)) out.push({ text: line(run).trimEnd(), line: true });
    run = '';
  };
  for (const kid of kids) {
    if (typeof kid === 'string' || !isBlock(kid)) run += inline(kid);
    else { flush(); for (const b of block(kid)) out.push(b); }
  }
  flush();
  return out;
}

// HTML as Markdown. A text without a tag of the site's editor keeps its line breaks: it was sent as plain text. Characters that mean
// something in Markdown stay as they were typed.
const htmlToMarkdown = (html: string): string => (KNOWN_TAG.test(html) ? joined(blocks(parsed(html).kids)).replace(/^\n+|(?<!\n)\n+$/g, '') : decoded(html).replaceAll('\u00a0', ' '));

const onServer = () => azureConfig().kind === 'server';
// The REST versions of work items, one and in a batch, that document Markdown fields; a Server collection of 7.1 has none.
export const itemVersion = () => (onServer() ? '7.1' : '7.2-preview.3');
export const batchVersion = () => (onServer() ? '7.1' : '7.2-preview.1');

const isMarkdown = (format?: string) => format?.toLowerCase() === 'markdown';
// A stored description, and a stored comment, as Markdown.
export const fieldText = (stored: string, format?: string): string => (isMarkdown(format) ? fieldMarkdown : htmlToMarkdown)(stored);
export const commentText = ({ text, format }: { text: string; format?: string }): string => (isMarkdown(format) ? text : htmlToMarkdown(text));
// The operations that set a work item's description to the Markdown body, and a comment of it as it is sent.
export const describe = (body: string): Record<string, unknown>[] => (onServer()
  ? [{ op: 'add', path: '/fields/System.Description', value: markdownToHtml(body) }]
  : [{ op: 'add', path: '/fields/System.Description', value: markdownField(body) }, { op: 'add', path: '/multilineFieldsFormat/System.Description', value: 'markdown' }]);
export const commentToSend = (body: string) => (onServer() ? { format: 'html', text: markdownToHtml(body) } : { format: 'markdown', text: body });
