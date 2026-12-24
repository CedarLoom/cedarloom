const ATTACHMENT = /^https:\/\/(?:github\.com\/(?:user-attachments\/|[\w.-]+\/[\w.-]+\/assets\/)|(?:private-)?user-images\.githubusercontent\.com\/)/i;
const RELATIVE = /^(?:\/(?![/\\])|[\w.~-])[^\s:&\\]*$/;
const own = (url) => ATTACHMENT.test(url) || RELATIVE.test(url);
const FENCE = /^(?:(`{3,})[^`]*|(~{3,}).*)$/s;
const CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const HTML_LINE = /^[ \t>*+\-\d.)]*</;
function blocks(text) {
  const lines = text.split("\n");
  const indented = lines.findIndex((l) => /^ {1,3}(?:`{3}|~{3})/.test(l));
  let last = indented < 0 ? lines.length : indented;
  const out = [];
  const add = (code, from, to) => {
    const part = lines.slice(from, to + 1).join("\n") + (to < lines.length - 1 ? "\n" : "");
    const last2 = out.at(-1);
    if (last2 && last2.code === code) last2.text += part;
    else out.push({ code, text: part });
  };
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] ?? "";
    if (HTML_LINE.test(line)) last = Math.min(last, i);
    const fence = FENCE.exec(line);
    const mark = fence ? fence[1] ?? fence[2] ?? "" : "";
    const closes = (l) => {
      const run = CLOSE.exec(l)?.[1];
      return run !== void 0 && run[0] === mark[0] && run.length >= mark.length;
    };
    const end = fence ? lines.findIndex((l, k) => k > i && closes(l)) : -1;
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
function spans(text) {
  const out = [];
  const add = (code, part, to = out) => {
    const last = to.at(-1);
    if (last && last.code === code) last.text += part;
    else if (part) to.push({ code, text: part });
  };
  for (const paragraph of text.split(/(\n[ \t]*\n)/)) {
    if (paragraph.includes("<")) {
      add(false, paragraph);
      continue;
    }
    const found = [];
    let unclosed = false;
    for (const line of paragraph.split(/(?<=\n)/)) {
      if (line.includes("|")) {
        if (line.includes("`")) unclosed = true;
        add(false, line, found);
        continue;
      }
      let i = 0;
      let plain = "";
      while (i < line.length) {
        if (line[i] !== "`") {
          plain += line[i];
          i++;
          continue;
        }
        let n = 0;
        while (line[i + n] === "`") n++;
        let slashes = 0;
        while (line[i - 1 - slashes] === "\\") slashes++;
        if (slashes % 2) {
          plain += "`";
          i++;
          continue;
        }
        let j = i + n;
        let closed = -1;
        while (j < line.length) {
          if (line[j] !== "`") {
            j++;
            continue;
          }
          let m = 0;
          while (line[j + m] === "`") m++;
          if (m === n) {
            closed = j + m;
            break;
          }
          j += m;
        }
        if (closed < 0) {
          unclosed = true;
          plain += line.slice(i, i + n);
          i += n;
          continue;
        }
        add(false, plain, found);
        plain = "";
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
const pieces = (text) => blocks(text).flatMap((p) => p.code ? [p] : spans(p.text));
const destination = (s) => s.startsWith("<") && s.endsWith(">") ? s.slice(1, -1) : s;
const IMAGE = /!\[((?:[^[\]\\\n]|\\.)*)\](?:\(\s*(<[^<>\n]*>|[^\s()<>]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)|\[((?:[^[\]\\\n]|\\.)*)\])?/y;
const TAG = /^<(?:img|image|picture|video|audio)(?=[\s/>])/i;
const SOURCE = /(?:^|[\s/"'])([\w-]*src(?:set)?|background|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const tagOwn = (tag) => {
  const urls = [...tag.matchAll(SOURCE)].flatMap((m) => {
    const value = m[2] ?? m[3] ?? m[4] ?? "";
    return /srcset$/i.test(m[1] ?? "") ? value.split(",").map((c) => c.trim().split(/\s+/)[0] ?? "") : [value.trim()];
  });
  return urls.length > 0 && urls.every(own);
};
function ownImages(text) {
  const normal = text.replace(/\r\n?/g, "\n");
  const parts = normal.startsWith("\uFEFF") ? [{ code: false, text: normal }] : pieces(normal);
  const defines = normal.includes("]:");
  const found = [];
  const fix = (s) => {
    let out = "";
    let i = 0;
    while (i < s.length) {
      let slashes = 0;
      while (s[i - 1 - slashes] === "\\") slashes++;
      if (s.startsWith("![", i) && slashes % 2 === 0) {
        IMAGE.lastIndex = i;
        const m = IMAGE.exec(s);
        const end = IMAGE.lastIndex;
        const inline = m?.[2] !== void 0;
        const unread = !m || !inline && s[end] === "(";
        const keep = m && !unread && (inline ? own(destination(m[2] ?? "")) : !defines);
        if (m && keep) {
          out += m[0];
          i = end;
          continue;
        }
        found.push(m && !unread ? m[0] : s.slice(i, i + 60).split("\n")[0] ?? "");
        i++;
        continue;
      }
      const tag = TAG.exec(s.slice(i, i + 9));
      if (tag) {
        const closing = /^<picture/i.test(tag[0]) ? s.slice(i).search(/<\/picture\s*>/i) : s.indexOf(">", i) - i;
        const whole = closing < 0 ? s.slice(i) : s.slice(i, i + closing + 1);
        if (!tagOwn(whole)) {
          found.push(whole.slice(0, 80));
          out += "&lt;";
          i++;
          continue;
        }
      }
      out += s[i];
      i++;
    }
    return out;
  };
  return { text: parts.map((p) => p.code ? p.text : fix(p.text)).join(""), found };
}
export {
  ownImages
};
