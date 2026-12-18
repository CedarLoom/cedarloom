// Agent text (watcher/thread.mjs agentPost, skills/workflow/scripts/text.mts) embeds no image from an outside host: a viewer's browser
// fetches an embedded image whenever the page is viewed, so its URL is an outbound channel. An image stays when its URL is on the forge's
// attachment hosts or relative to the forge.
// shortcut: GitHub's attachment hosts only; an absolute upload URL of another forge becomes a link. Add its host when an agent posts one.
const ATTACHMENT = /^https:\/\/(?:github\.com\/(?:user-attachments\/|[\w.-]+\/[\w.-]+\/assets\/)|(?:private-)?user-images\.githubusercontent\.com\/)/i;
// No scheme, no `//` or `\` (a browser reads `/\` as `//`), no entity or escape that could decode to one.
const RELATIVE = /^(?:\/(?![/\\])|[\w.~-])[^\s:&\\]*$/;
const own = (url: string): boolean => ATTACHMENT.test(url) || RELATIVE.test(url);

// Where the cut between code and the rest is unsure, the text counts as outside code: there an embed is changed too, which can cost a code
// sample a character but never lets an image through. So code is only a closed fence at the margin outside an HTML block and before any
// fence indented 1 to 3 spaces, and a code span within one line of a paragraph that holds no `<` (raw HTML and autolinks win over a code
// span) and no unclosed backtick run (a span may run across lines), on a line with no `|` (a table splits its cells before it reads code
// spans).
type Piece = { code: boolean; text: string };
// HTML blocks that run to the first line holding one of their end strings, blank lines and fences included (CommonMark 4.6, kinds 1 to 5,
// whose end conditions the spec words as these strings: a browser's other comment ends, such as `--!>`, end no block, and ending one
// there would count lines GitHub prints as raw HTML as code); any other line that starts with `<` counts as an HTML block to the next
// blank line.
const HTML_BLOCKS: [RegExp, string[]][] = [
  [/^ {0,3}<(?:script|pre|style|textarea)(?:[\s>]|$)/i, ['</script>', '</pre>', '</style>', '</textarea>']],
  [/^ {0,3}<!--/, ['-->']],
  [/^ {0,3}<\?/, ['?>']],
  [/^ {0,3}<![a-z]/i, ['>']],
  [/^ {0,3}<!\[CDATA\[/, [']]>']],
];
const ends = (line: string, markers: string[]): boolean => markers.some((m) => line.toLowerCase().includes(m));
const FENCE = /^(?:(`{3,})[^`]*|(~{3,}).*)$/;
// A closing fence: a run of one fence character with nothing after it but spaces and tabs.
const CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
// A blank line as CommonMark reads one: JavaScript's trim() also drops form feeds and Unicode spaces.
const BLANK = /^[ \t]*$/;

function blocks(text: string): Piece[] {
  const lines = text.split('\n');
  const indented = lines.findIndex((l) => /^ {1,3}(?:`{3}|~{3})/.test(l));
  let last = indented < 0 ? lines.length : indented;
  const out: Piece[] = [];
  const add = (code: boolean, from: number, to: number) => {
    const part = lines.slice(from, to + 1).join('\n') + (to < lines.length - 1 ? '\n' : '');
    const last = out.at(-1);
    if (last && last.code === code) last.text += part;
    else out.push({ code, text: part });
  };
  for (let i = 0; i < lines.length;) {
    const line = lines[i] ?? '';
    const marked = HTML_BLOCKS.find(([start]) => start.test(line));
    if (marked || /^ {0,3}</.test(line)) {
      let j = i;
      if (marked) while (j < lines.length - 1 && !ends(lines[j] ?? '', marked[1])) j++;
      else {
        while (j < lines.length - 1 && !BLANK.test(lines[j + 1] ?? '')) j++;
        // GitHub may read this line as no HTML block (an open tag cannot interrupt a paragraph) and open a fence below it, or an HTML
        // block that runs past the blank line.
        const fenced = lines.slice(i + 1, j + 1).findIndex((l) => /^ {0,3}(?:`{3}|~{3})/.test(l) || HTML_BLOCKS.some(([start]) => start.test(l)));
        if (fenced >= 0) last = Math.min(last, i + 1 + fenced);
      }
      add(false, i, j);
      i = j + 1;
      continue;
    }
    const fence = FENCE.exec(line);
    const mark = fence ? fence[1] ?? fence[2] ?? '' : '';
    // It closes the fence with a run of the same character at least as long.
    const closes = (l: string) => {
      const run = CLOSE.exec(l)?.[1];
      return run !== undefined && run[0] === mark[0] && run.length >= mark.length;
    };
    const end = fence ? lines.findIndex((l, k) => k > i && closes(l)) : -1;
    // From an indented fence on, which this cut does not pair, no fence counts as code.
    if (end > i && end < last) {
      add(true, i, end);
      i = end + 1;
      continue;
    }
    add(false, i, i);
    i++;
  }
  return out;
}

// The code spans of one prose piece, each within a line of a paragraph without `<` or an unclosed backtick run, on a line without `|`.
function spans(text: string): Piece[] {
  const out: Piece[] = [];
  const add = (code: boolean, part: string, to = out) => {
    const last = to.at(-1);
    if (last && last.code === code) last.text += part;
    else if (part) to.push({ code, text: part });
  };
  for (const paragraph of text.split(/(\n[ \t]*\n)/)) {
    if (paragraph.includes('<')) { add(false, paragraph); continue; }
    const found: Piece[] = [];
    let unclosed = false;
    for (const line of paragraph.split(/(?<=\n)/)) {
      // A line with `|` may be no table, where a span opened on it runs on.
      if (line.includes('|')) { if (line.includes('`')) unclosed = true; add(false, line, found); continue; }
      let i = 0;
      let plain = '';
      while (i < line.length) {
        if (line[i] !== '`') { plain += line[i]; i++; continue; }
        let n = 0;
        while (line[i + n] === '`') n++;
        let slashes = 0;
        while (line[i - 1 - slashes] === '\\') slashes++;
        // An escaped backtick is a character; the run goes on after it.
        if (slashes % 2) { plain += '`'; i++; continue; }
        let j = i + n;
        let closed = -1;
        while (j < line.length) {
          if (line[j] !== '`') { j++; continue; }
          let m = 0;
          while (line[j + m] === '`') m++;
          if (m === n) { closed = j + m; break; }
          j += m;
        }
        if (closed < 0) { unclosed = true; plain += line.slice(i, i + n); i += n; continue; }
        add(false, plain, found);
        plain = '';
        add(true, line.slice(i, closed), found);
        i = closed;
      }
      add(false, plain, found);
    }
    if (unclosed) add(false, paragraph);
    else for (const piece of found) add(piece.code, piece.text);
  }
  return out;
}

const pieces = (text: string): Piece[] => blocks(text).flatMap((p) => (p.code ? [p] : spans(p.text)));

const destination = (s: string) => (s.startsWith('<') && s.endsWith('>') ? s.slice(1, -1) : s);
// An image at its `![`: inline with a URL in one plain form, or a reference ([label][ref], [label][], [label]).
const IMAGE = /!\[((?:[^[\]\\\n]|\\.)*)\](?:\(\s*(<[^<>\n]*>|[^\s()<>]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)|\[((?:[^[\]\\\n]|\\.)*)\])?/y;
// The tags a browser loads an image or media from, and their attributes that name one.
const TAG = /^<(?:img|image|picture|video|audio)(?=[\s/>])/i;
const SOURCE = /(?:^|[\s/"'])([\w-]*src(?:set)?|background|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const tagOwn = (tag: string): boolean => {
  const urls = [...tag.matchAll(SOURCE)].flatMap((m) => {
    const value = m[2] ?? m[3] ?? m[4] ?? '';
    return /srcset$/i.test(m[1] ?? '') ? value.split(',').map((c) => c.trim().split(/\s+/)[0] ?? '') : [value.trim()];
  });
  return urls.length > 0 && urls.every(own);
};

// The text with each image embed from an outside host outside code made harmless: a markdown image becomes a link, an img, image,
// picture, video or audio tag shows as text. found holds each one as written, for a check to report.
export function ownImages(text: string): { text: string; found: string[] } {
  const normal = text.replace(/\r\n?/g, '\n');
  const parts = pieces(normal);
  // Every reference definition holds `]:`, in a quote, a list item, across lines or in code alike; without one no reference resolves.
  const defines = normal.includes(']:');
  const found: string[] = [];
  const fix = (s: string) => {
    let out = '';
    let i = 0;
    while (i < s.length) {
      let slashes = 0;
      while (s[i - 1 - slashes] === '\\') slashes++;
      if (s.startsWith('![', i) && slashes % 2 === 0) {
        IMAGE.lastIndex = i;
        const m = IMAGE.exec(s);
        const end = IMAGE.lastIndex;
        // A reference GitHub may resolve: a `(` after it starts an inline image this pattern cannot read.
        const inline = m?.[2] !== undefined;
        const unread = !m || (!inline && s[end] === '(');
        // A reference is kept only in a text with no definition, where it shows as text: labels match by rules this check does not copy.
        const keep = m && !unread && (inline ? own(destination(m[2] ?? '')) : !defines);
        if (m && keep) { out += m[0]; i = end; continue; }
        found.push(m && !unread ? m[0] : (s.slice(i, i + 60).split('\n')[0] ?? ''));
        i++;
        continue;
      }
      const tag = TAG.exec(s.slice(i, i + 9));
      if (tag) {
        const closing = /^<picture/i.test(tag[0]) ? s.slice(i).search(/<\/picture\s*>/i) : s.indexOf('>', i) - i;
        const whole = closing < 0 ? s.slice(i) : s.slice(i, i + closing + 1);
        if (!tagOwn(whole)) {
          found.push(whole.slice(0, 80));
          out += '&lt;';
          i++;
          continue;
        }
      }
      out += s[i];
      i++;
    }
    return out;
  };
  return { text: parts.map((p) => (p.code ? p.text : fix(p.text))).join(''), found };
}
