// The Atlassian Document Format of Jira Cloud (https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/) as Markdown and back.
import { randomUUID } from 'node:crypto';

type AdfMark = { type: string; attrs?: Record<string, unknown> };
export type AdfNode = { type: string; version?: number; text?: string; attrs?: Record<string, unknown>; marks?: AdfMark[]; content?: AdfNode[] };

const card = (node: AdfNode): string => String(node.attrs?.['url'] ?? (node.attrs?.['data'] as { url?: unknown } | undefined)?.url ?? '');
// A date node's timestamp, milliseconds as a string, as its UTC day.
const day = (timestamp: unknown): string => {
  const date = new Date(Number(timestamp));
  return Number.isNaN(date.getTime()) ? String(timestamp ?? '') : date.toISOString().slice(0, 10);
};
// A list item: every line after the first stands below the item's text, blank ones left empty.
const listed = (marker: string, text: string, width = marker.length): string => marker + text.replace(/\n(?=[^\n])/g, `\n${' '.repeat(width)}`);

// Converts an Atlassian Document Format tree (Cloud v3) or plain string (Data Center v2) into Markdown.
export function adfToMarkdown(doc: unknown): string {
  if (typeof doc === 'string') return doc;
  if (!doc || typeof doc !== 'object') return '';
  const inline = (nodes: AdfNode[] | undefined): string =>
    (nodes ?? []).map((n) => {
      if (n.type === 'hardBreak') return '\n';
      if (n.type === 'mention' || n.type === 'status') return String(n.attrs?.['text'] ?? '');
      if (n.type === 'emoji') return String(n.attrs?.['text'] || n.attrs?.['shortName'] || '');
      if (n.type === 'date') return day(n.attrs?.['timestamp']);
      if (n.type === 'inlineCard') return card(n);
      if (n.type === 'text') {
        let out = n.text ?? '';
        for (const m of n.marks ?? []) {
          if (m.type === 'code') out = `\`${out}\``;
          else if (m.type === 'strong') out = `**${out}**`;
          else if (m.type === 'em') out = `*${out}*`;
          else if (m.type === 'strike') out = `~~${out}~~`;
          else if (m.type === 'link' && typeof m.attrs?.['href'] === 'string') out = `[${out}](${m.attrs['href']})`;
        }
        return out;
      }
      return inline(n.content);
    }).join('');
  const block = (node: AdfNode): string => {
    switch (node.type) {
      case 'doc': return (node.content ?? []).map(block).filter(Boolean).join('\n\n');
      case 'paragraph':
      case 'taskItem':
      case 'decisionItem':
      case 'caption': return inline(node.content);
      case 'heading': return `${'#'.repeat(Math.min(6, Math.max(1, Number(node.attrs?.['level'] ?? 1))))} ${inline(node.content)}`;
      case 'codeBlock': {
        const lang = typeof node.attrs?.['language'] === 'string' ? node.attrs['language'] : '';
        return `\`\`\`${lang}\n${(node.content ?? []).map((c) => c.text ?? '').join('')}\n\`\`\``;
      }
      case 'blockquote': return (node.content ?? []).map(block).join('\n').split('\n').map((l) => `> ${l}`).join('\n');
      case 'bulletList': return (node.content ?? []).map((li) => listed('- ', (li.content ?? []).map(block).join('\n'))).join('\n');
      case 'orderedList': return (node.content ?? []).map((li, i) => listed(`${i + 1}. `, (li.content ?? []).map(block).join('\n'))).join('\n');
      // A nested task list stands beside the item it belongs to, not in it.
      case 'taskList': return (node.content ?? []).map((item) => (item.type === 'taskList' ? listed('  ', block(item)) : listed(`- [${item.attrs?.['state'] === 'DONE' ? 'x' : ' '}] `, block(item), 2))).join('\n');
      case 'expand':
      case 'nestedExpand': {
        const title = String(node.attrs?.['title'] ?? '').trim();
        return [title && `**${title}**`, ...(node.content ?? []).map(block)].filter(Boolean).join('\n\n');
      }
      case 'blockCard':
      case 'embedCard': return card(node);
      case 'rule': return '---';
      default: return (node.content ?? []).map(block).filter(Boolean).join('\n');
    }
  };
  return block(doc as AdfNode);
}

// Parses inline Markdown formatting (code, bold, italic, links) into ADF text nodes.
function inlineToAdf(text: string): AdfNode[] {
  const nodes: AdfNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*(?!\s)[^*]+\*|\[([^\]]+)\]\(([^)]+)\))/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) nodes.push({ type: 'text', text: text.slice(last, idx) });
    const tok = m[0];
    if (tok.startsWith('`')) nodes.push({ type: 'text', text: tok.slice(1, -1), marks: [{ type: 'code' }] });
    else if (tok.startsWith('**')) nodes.push({ type: 'text', text: tok.slice(2, -2), marks: [{ type: 'strong' }] });
    else if (tok.startsWith('*')) nodes.push({ type: 'text', text: tok.slice(1, -1), marks: [{ type: 'em' }] });
    else if (m[2] !== undefined && m[3] !== undefined) nodes.push({ type: 'text', text: m[2], marks: [{ type: 'link', attrs: { href: m[3] } }] });
    last = idx + tok.length;
  }
  if (last < text.length) nodes.push({ type: 'text', text: text.slice(last) });
  return nodes;
}

const LIST_ITEM = /^(\s*)([-*]|\d+\.)(\s+)(.*)$/;
const CHECKBOX = /^\[([ xX])\](?:\s+|$)/;
const BLOCK_START = /^(```|#{1,6}\s|>\s|\s*[-*]\s|\s*\d+\.\s|---+\s*$|\*\*\*+\s*$)/;
// The blocks an ADF list item holds below its text; a task item holds inline text alone, with a nested task list beside it.
const LIST_ITEM_BLOCKS = ['paragraph', 'bulletList', 'orderedList', 'taskList', 'codeBlock'];

const columns = (space: string): number => space.replace(/\t/g, '    ').length;

type Item = { type: 'taskList' | 'bulletList' | 'orderedList'; state: 'TODO' | 'DONE'; indent: number; width: number; text: string };
function listItem(line: string | undefined): Item | null {
  const m = LIST_ITEM.exec(line ?? '');
  if (!m) return null;
  const [, space = '', marker = '', gap = '', text = ''] = m;
  const ordered = marker.endsWith('.');
  const box = ordered ? null : CHECKBOX.exec(text);
  const indent = columns(space);
  return {
    type: ordered ? 'orderedList' : box ? 'taskList' : 'bulletList',
    state: box && box[1] !== ' ' ? 'DONE' : 'TODO',
    indent,
    width: indent + marker.length + gap.length,
    text: box ? text.slice(box[0].length) : text,
  };
}

// The ADF nodes of one list item from its lines, their indentation taken off. An item with a block ADF does not take there keeps all of
// it as text.
function itemNodes({ type, state }: Item, lines: string[]): AdfNode[] {
  const task = type === 'taskList';
  let lead = lines[0]?.startsWith('```') ? 0 : 1;
  if (lead) while (lead < lines.length && lines[lead]?.trim() && !BLOCK_START.test(lines[lead] ?? '')) lead++;
  const below = blocks(lines.slice(lead));
  const fits = below.every((b) => (task ? b.type === 'taskList' : LIST_ITEM_BLOCKS.includes(b.type)));
  const text = inlineToAdf((fits ? lines.slice(0, lead) : lines).join('\n'));
  const rest = fits ? below : [];
  if (task) return [{ type: 'taskItem', attrs: { localId: randomUUID(), state }, content: text }, ...rest];
  return [{ type: 'listItem', content: [...(fits && !lead ? [] : [{ type: 'paragraph', content: text }]), ...rest] }];
}

// Converts Markdown into an Atlassian Document Format v1 document for Jira Cloud (/rest/api/3).
export function markdownToAdf(markdown: string): AdfNode {
  return { type: 'doc', version: 1, content: blocks(markdown.replace(/\r\n/g, '\n').split('\n')) };
}

function blocks(lines: string[]): AdfNode[] {
  const content: AdfNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.trim()) { i++; continue; }
    const fence = /^```(\S*)\s*$/.exec(line);
    if (fence) {
      const lang = fence[1] || undefined;
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i] ?? '')) body.push(lines[i++] ?? '');
      if (i < lines.length) i++;
      const text = body.join('\n');
      content.push({ type: 'codeBlock', ...(lang ? { attrs: { language: lang } } : {}), content: text ? [{ type: 'text', text }] : [] });
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading?.[1] && heading[2]) {
      content.push({ type: 'heading', attrs: { level: heading[1].length }, content: inlineToAdf(heading[2]) });
      i++;
      continue;
    }
    if (/^(?:---+|\*\*\*+)\s*$/.test(line)) { content.push({ type: 'rule' }); i++; continue; }
    if (line.startsWith('> ')) {
      const quoted: string[] = [];
      while (i < lines.length && (lines[i] ?? '').startsWith('> ')) quoted.push((lines[i++] ?? '').slice(2));
      content.push({ type: 'blockquote', content: [{ type: 'paragraph', content: inlineToAdf(quoted.join('\n')) }] });
      continue;
    }
    const first = listItem(line);
    if (first) {
      const items: AdfNode[] = [];
      for (let item: Item | null = first; item?.type === first.type; item = listItem(lines[i])) {
        i++;
        const { indent, width } = item;
        const body = [item.text];
        // The item runs on over deeper lines, and over blank ones a deeper line follows.
        for (;;) {
          let next = i;
          while (next < lines.length && !lines[next]?.trim()) next++;
          if (next >= lines.length || columns(/^\s*/.exec(lines[next] ?? '')![0]) < indent + 2) break;
          while (i <= next) body.push((lines[i++] ?? '').replace(/^\t/, '    ').replace(new RegExp(`^ {0,${width}}`), ''));
        }
        items.push(...itemNodes(item, body));
      }
      content.push({ type: first.type, ...(first.type === 'taskList' ? { attrs: { localId: randomUUID() } } : {}), content: items });
      continue;
    }
    const para: string[] = [];
    do {
      para.push(lines[i++] ?? '');
    } while (i < lines.length && (lines[i] ?? '').trim() && !BLOCK_START.test(lines[i] ?? ''));
    content.push({ type: 'paragraph', content: inlineToAdf(para.join('\n')) });
  }
  return content;
}
