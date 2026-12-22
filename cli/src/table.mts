// The text tables the commands print, 80 columns wide.
import { printable } from './values.mts';

// Rows under their header, each column as wide as its widest cell, with control and bidirectional characters escaped. The flex
// column takes what width leaves it, at least 8, and is cut to it; a last column that is not flex (a URL) follows uncut. A row's
// detail follows it on a line of its own, indented and cut to width.
export function table(head: string[], rows: string[][], flex: number, details: string[] = [], width = 80): string {
  const cells = [head, ...rows].map((r) => r.map(printable));
  const widths = head.map((_, i) => Math.max(...cells.map((r) => Array.from(r[i] ?? '').length)));
  const last = head.length - 1;
  const room = width - widths.reduce((sum, w, i) => sum + (i === flex || i === last ? 0 : w + 2), 0) - (flex === last ? 0 : 2);
  widths[flex] = Math.min(widths[flex] ?? 0, Math.max(8, room));
  return cells.map((r, k) => {
    const pad = (c: string, w: number) => `${c}${' '.repeat(Math.max(0, w - Array.from(c).length))}`;
    const line = r.map((c, i) => (i === last && i !== flex ? c : pad(cut(c, widths[i] ?? 0), i === last ? 0 : widths[i] ?? 0))).join('  ').trimEnd();
    const detail = k > 0 && details[k - 1] ? `\n  ${cut(printable(details[k - 1] ?? ''), width - 2)}` : '';
    return line + detail;
  }).join('\n');
}

// By code points, so no emoji is split; a wide character still counts as one column.
const cut = (text: string, width: number) => (Array.from(text).length <= width ? text : `${Array.from(text).slice(0, Math.max(0, width - 3)).join('')}...`);

export const ago = (time: string) => {
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(time)) / 60_000));
  return Number.isNaN(m) ? '?' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
};
