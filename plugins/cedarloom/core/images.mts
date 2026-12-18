// Agent text (watcher/thread.mjs agentPost, skills/workflow/scripts/text.mts) embeds no image from an outside host: a viewer's browser
// fetches an embedded image whenever the page is viewed, so its URL is an outbound channel. An image stays when its URL is on the forge's
// attachment hosts or relative to the forge.
// shortcut: GitHub's attachment hosts only; an absolute upload URL of another forge becomes a link. Add its host when an agent posts one.
const ATTACHMENT = /^https:\/\/(?:github\.com\/(?:user-attachments\/|[\w.-]+\/[\w.-]+\/assets\/)|(?:private-)?user-images\.githubusercontent\.com\/)/i;
// No scheme, no `//` or `\` (a browser reads `/\` as `//`), no entity or escape that could decode to one.
const RELATIVE = /^(?:\/(?![/\\])|[\w.~-])[^\s:&\\]*$/;
const own = (url: string): boolean => ATTACHMENT.test(url) || RELATIVE.test(url);

// Where the cut between code and the rest is unsure, the text counts as outside code: there an embed is changed too, which can cost a code
// sample a character but never lets an image through. So code is only a closed fence at the margin outside an HTML block, and a code
// span within one line of a paragraph that holds no `<` (raw HTML and autolinks win over a code span) and no `|` (a table splits its
// cells before it reads code spans).
type Piece = { code: boolean; text: string };
// HTML blocks that run to an end marker, blank lines and fences included (CommonMark 4.6, kinds 1 to 5); any other line that starts with
// `<` counts as an HTML block to the next blank line.
const HTML_BLOCKS: [RegExp, RegExp][] = [
  [/^ {0,3}<(?:script|pre|style|textarea)(?:[\s>]|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^ {0,3}<!--/, /-->/],
  [/^ {0,3}<\?/, /\?>/],
  [/^ {0,3}<![a-z]/i, />/],
  [/^ {0,3}<!\[CDATA\[/, /\]\]>/],
];
const FENCE = /^(?:(`{3,})[^`]*|(~{3,}).*)$/;

function blocks(text: string): Piece[] {
  const lines = text.split('\n');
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
      if (marked) while (j < lines.length - 1 && !marked[1].test(lines[j] ?? '')) j++;
      else while (j < lines.length - 1 && (lines[j + 1] ?? '').trim() !== '') j++;
      add(false, i, j);
      i = j + 1;
      continue;
    }
    const fence = FENCE.exec(line);
    const mark = fence ? fence[1] ?? fence[2] ?? '' : '';
    const close = new RegExp(`^ {0,3}${mark}${mark[0] === '`' ? '`' : '~'}*[ \\t]*$`);
    const end = fence ? lines.findIndex((l, k) => k > i && close.test(l)) : -1;
    if (end > i) {
      add(true, i, end);
      i = end + 1;
      continue;
    }
    add(false, i, i);
    i++;
  }
  return out;
}

// The code spans of one prose piece, each within a line of a paragraph without `<` and a line without `|`.
function spans(text: string): Piece[] {
  const out: Piece[] = [];
  const add = (code: boolean, part: string) => {
    const last = out.at(-1);
    if (last && last.code === code) last.text += part;
    else if (part) out.push({ code, text: part });
  };
  for (const paragraph of text.split(/(\n[ \t]*\n)/)) {
    if (paragraph.includes('<')) { add(false, paragraph); continue; }
    for (const line of paragraph.split(/(?<=\n)/)) {
      if (line.includes('|')) { add(false, line); continue; }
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
        if (closed < 0) { plain += line.slice(i, i + n); i += n; continue; }
        add(false, plain);
        plain = '';
        add(true, line.slice(i, closed));
        i = closed;
      }
      add(false, plain);
    }
  }
  return out;
}

const pieces = (text: string): Piece[] => blocks(text).flatMap((p) => (p.code ? [p] : spans(p.text)));

const destination = (s: string) => (s.startsWith('<') && s.endsWith('>') ? s.slice(1, -1) : s);
const label = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
// An image at its `![`: inline with a URL in one plain form, or a reference ([label][ref], [label][], [label]).
const IMAGE = /!\[((?:[^[\]\\\n]|\\.)*)\](?:\(\s*(<[^<>\n]*>|[^\s()<>]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)|\[((?:[^[\]\\\n]|\\.)*)\])?/y;
// A reference definition anywhere, in a quote, a list or a footnote too, as GitHub reads every one of them for the whole text.
const DEFINITION = /\[((?:[^[\]\\\n]|\\.)+)\]:[ \t]*\n?[ \t]*(<[^<>\n]*>|\S+)/g;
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
  const parts = pieces(text.replace(/\r\n?/g, '\n'));
  const prose = parts.filter((p) => !p.code).map((p) => p.text).join('\n');
  const defined = new Map<string, string>();
  let outsideDefinition = false;
  for (const m of prose.matchAll(DEFINITION)) {
    const url = destination(m[2] ?? '');
    if (!own(url)) outsideDefinition = true;
    const key = label(m[1] ?? '');
    if (!defined.has(key)) defined.set(key, url);
  }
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
        const reference = m && !inline && !unread ? defined.get(label(m[3] || m[1] || '')) : undefined;
        // A reference is kept only where no definition names an outside host: labels fold by Unicode case rules this check does not copy.
        const keep = m && !unread && (inline ? own(destination(m[2] ?? '')) : reference === undefined ? !outsideDefinition : own(reference) && !outsideDefinition);
        // A reference with no definition at all shows as text.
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
