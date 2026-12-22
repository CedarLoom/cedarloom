// The Atlassian Document Format of Jira Cloud (https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/) as Markdown and back.
type AdfMark = { type: string; attrs?: Record<string, unknown> };
export type AdfNode = { type: string; version?: number; text?: string; attrs?: Record<string, unknown>; marks?: AdfMark[]; content?: AdfNode[] };

// Converts an Atlassian Document Format tree (Cloud v3) or plain string (Data Center v2) into Markdown.
export function adfToMarkdown(doc: unknown): string {
  if (typeof doc === 'string') return doc;
  if (!doc || typeof doc !== 'object') return '';
  const inline = (nodes: AdfNode[] | undefined): string =>
    (nodes ?? []).map((n) => {
      if (n.type === 'hardBreak') return '\n';
      if (n.type === 'mention') return String(n.attrs?.['text'] ?? '');
      if (n.type === 'inlineCard') return String(n.attrs?.['url'] ?? '');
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
      case 'paragraph': return inline(node.content);
      case 'heading': return `${'#'.repeat(Math.min(6, Math.max(1, Number(node.attrs?.['level'] ?? 1))))} ${inline(node.content)}`;
      case 'codeBlock': {
        const lang = typeof node.attrs?.['language'] === 'string' ? node.attrs['language'] : '';
        return `\`\`\`${lang}\n${(node.content ?? []).map((c) => c.text ?? '').join('')}\n\`\`\``;
      }
      case 'blockquote': return (node.content ?? []).map(block).join('\n').split('\n').map((l) => `> ${l}`).join('\n');
      case 'bulletList': return (node.content ?? []).map((li) => `- ${(li.content ?? []).map(block).join('\n  ')}`).join('\n');
      case 'orderedList': return (node.content ?? []).map((li, i) => `${i + 1}. ${(li.content ?? []).map(block).join('\n   ')}`).join('\n');
      case 'rule': return '---';
      default: return (node.content ?? []).map(block).filter(Boolean).join('\n');
    }
  };
  return block(doc as AdfNode);
}

// Parses inline Markdown formatting (code, bold, italic, links) into ADF text nodes.
function inlineToAdf(text: string): AdfNode[] {
  const nodes: AdfNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[([^\]]+)\]\(([^)]+)\))/g;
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

// Converts Markdown into an Atlassian Document Format v1 document for Jira Cloud (/rest/api/3).
export function markdownToAdf(markdown: string): AdfNode {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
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
    if (/^[-*]\s+/.test(line)) {
      const items: AdfNode[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i] ?? '')) {
        items.push({ type: 'listItem', content: [{ type: 'paragraph', content: inlineToAdf((lines[i++] ?? '').replace(/^[-*]\s+/, '')) }] });
      }
      content.push({ type: 'bulletList', content: items });
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items: AdfNode[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i] ?? '')) {
        items.push({ type: 'listItem', content: [{ type: 'paragraph', content: inlineToAdf((lines[i++] ?? '').replace(/^\d+\.\s+/, '')) }] });
      }
      content.push({ type: 'orderedList', content: items });
      continue;
    }
    const para: string[] = [];
    do {
      para.push(lines[i++] ?? '');
    } while (i < lines.length && (lines[i] ?? '').trim() && !/^(```|#{1,6}\s|>\s|[-*]\s|\d+\.\s|---+\s*$|\*\*\*+\s*$)/.test(lines[i] ?? ''));
    content.push({ type: 'paragraph', content: inlineToAdf(para.join('\n')) });
  }
  return { type: 'doc', version: 1, content };
}
