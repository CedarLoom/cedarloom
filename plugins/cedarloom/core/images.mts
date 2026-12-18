// Agent text (watcher/thread.mjs agentPost, skills/workflow/scripts/text.mts) embeds no image from an outside host: a viewer's browser fetches an embedded image whenever the page is viewed, so its URL
// is an outbound channel. An image stays when its URL is on the forge's attachment hosts or relative to the forge.
// shortcut: GitHub's attachment hosts only; an absolute upload URL of another forge becomes a link. Add its host when an agent posts one.
const ATTACHMENT = /^https:\/\/(?:github\.com\/(?:user-attachments\/|[\w.-]+\/[\w.-]+\/assets\/)|(?:private-)?user-images\.githubusercontent\.com\/)/i;
// No scheme, no `//` or `\` (a browser reads `/\` as `//`), no entity or escape that could decode to one.
const RELATIVE = /^(?:\/(?![/\\])|[\w.~-])[^\s:&\\]*$/;
const own = (url: string): boolean => ATTACHMENT.test(url) || RELATIVE.test(url);

// Text cut into code (fenced blocks, and code spans within one line) and the rest. Where the cut is unsure the text counts as outside
// code: there an embed is changed too, which can cost a code sample a character but never lets an image through.
const FENCE = /^ {0,3}(?:(`{3,})[^`\n]*|(~{3,})[^\n]*)(?:\n|$)/y;
type Piece = { code: boolean; text: string };
function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  let plain = '';
  let i = 0;
  const code = (end: number) => {
    if (plain) out.push({ code: false, text: plain });
    out.push({ code: true, text: text.slice(i, end) });
    plain = '';
    i = end;
  };
  while (i < text.length) {
    FENCE.lastIndex = i;
    const fence = (i === 0 || text[i - 1] === '\n') ? FENCE.exec(text) : null;
    if (fence) {
      const mark = fence[1] ?? fence[2] ?? '';
      const close = new RegExp(`^ {0,3}${mark}${mark[0] === '`' ? '`' : '~'}*[ \\t]*$`, 'm');
      const rest = text.slice(FENCE.lastIndex);
      const found = close.exec(rest);
      code(found ? FENCE.lastIndex + found.index + found[0].length : text.length);
      continue;
    }
    if (text[i] === '`') {
      let n = 0;
      while (text[i + n] === '`') n++;
      let slashes = 0;
      while (text[i - 1 - slashes] === '\\') slashes++;
      // An escaped backtick is a character; the run goes on after it.
      if (slashes % 2) { plain += '`'; i++; continue; }
      const line = text.indexOf('\n', i);
      const end = line < 0 ? text.length : line;
      let j = i + n;
      let closed = -1;
      while (j < end) {
        if (text[j] !== '`') { j++; continue; }
        let m = 0;
        while (text[j + m] === '`') m++;
        if (m === n) { closed = j + m; break; }
        j += m;
      }
      if (closed < 0) { plain += text.slice(i, i + n); i += n; } else code(closed);
      continue;
    }
    plain += text[i];
    i++;
  }
  if (plain) out.push({ code: false, text: plain });
  return out;
}

const label = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const destination = (s: string) => (s.startsWith('<') && s.endsWith('>') ? s.slice(1, -1) : s);
// An image this text may keep, at the `![` that starts it: inline with its own URL, or by reference to a definition of one.
const IMAGE = /!\[((?:[^[\]\\\n]|\\.)*)\](?:\(\s*(<[^<>\n]*>|[^\s()<>]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)|\[((?:[^[\]\\\n]|\\.)*)\])?/y;
// Each attribute a browser fetches an image from, in an img or picture tag.
const SOURCE = /(?:^|[\s/"'])([\w-]*src(?:set)?|background|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const tagOwn = (tag: string): boolean => {
  const urls = [...tag.matchAll(SOURCE)].flatMap((m) => {
    const value = m[2] ?? m[3] ?? m[4] ?? '';
    return /srcset$/i.test(m[1] ?? '') ? value.split(',').map((c) => c.trim().split(/\s+/)[0] ?? '') : [value.trim()];
  });
  return urls.length > 0 && urls.every(own);
};

// The text with each image embed from an outside host outside code made harmless: a markdown image becomes a link, an img or picture
// tag shows as text. found holds each one as written, for a check to report.
export function ownImages(text: string): { text: string; found: string[] } {
  const parts = pieces(text.replace(/\r\n?/g, '\n'));
  const prose = parts.filter((p) => !p.code).map((p) => p.text).join('\n');
  const defined = new Map<string, string>();
  for (const m of prose.matchAll(/^ {0,3}\[((?:[^[\]\\\n]|\\.)+)\]:[ \t]*(<[^<>\n]*>|\S+)/gm)) {
    const key = label(m[1] ?? '');
    if (!defined.has(key)) defined.set(key, destination(m[2] ?? ''));
  }
  const found: string[] = [];
  const fix = (s: string) => {
    let out = '';
    let i = 0;
    while (i < s.length) {
      if (s.startsWith('![', i)) {
        IMAGE.lastIndex = i;
        const m = IMAGE.exec(s);
        const url = !m ? null : m[2] !== undefined ? destination(m[2]) : (defined.get(label(m[3] || m[1] || '')) ?? null);
        if (m && url !== null && own(url)) { out += m[0]; i = IMAGE.lastIndex; continue; }
        // Not an image this text may keep: without its `!` it is at most a link. A reference with no definition shows as text.
        if (!m || m[2] !== undefined || url !== null) found.push(m ? m[0] : s.slice(i, i + 40));
        i++;
        continue;
      }
      const tag = /^<(img|picture)(?=[\s/>])/i.exec(s.slice(i, i + 9));
      if (tag) {
        const end = /^picture$/i.test(tag[1] ?? '') ? s.slice(i).search(/<\/picture\s*>/i) : s.indexOf('>', i) - i;
        const whole = end < 0 ? s.slice(i) : s.slice(i, i + end + (/^img$/i.test(tag[1] ?? '') ? 1 : 0));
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
