// What counts as prose in a written text, and the checks of its characters and words (the workflow's text.mts, packages/shared/src/question.mts and
// issue-text.mts), without I/O.

// The CI's forbidden characters (.github/scripts/check.mjs): the em dash and the emoji blocks.
export const EM_DASH = /\u2014/u;
export const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]|\u{FE0F}/u;
export const EMOTICON = /(^|\s)(?:[:;=]-?[()DPp]|<3|\^_\^)(?=\s|[.,!?]?$)/;
export const ATTRIBUTION = [
  /co-authored-by:.*\b(claude|anthropic|codex|openai|chatgpt|gpt|copilot|gemini|cursor|devin)\b/i,
  /\bgenerated (with|by) \[?(claude|codex|chatgpt|copilot|gemini|ai)\b/i,
  /\b(claude\.ai\/(code|chat|share)|chatgpt\.com\/(codex|c|share))\//i,
];

// One word for a code span or URL that keeps its letters and digits, so two lines that differ only there are not the same fact.
const token = (kind: string, value: string) => `${kind}_${value.replace(/[^\p{L}\p{N}]+/gu, '_')}`;
// Without HTML comments: each becomes a blank, so the text around one never makes another (<!-<!-- -->- x -->).
export const uncommented = (value: string): string => {
  let out = '', at = 0;
  for (;;) {
    const open = value.indexOf('<!--', at);
    const close = open < 0 ? -1 : value.indexOf('-->', open + 4);
    if (close < 0) return out + value.slice(at);
    out += `${value.slice(at, open)} `;
    at = close + 3;
  }
};
// Prose without fenced code, HTML comments, inline code and URLs: a code span or a URL counts as one word.
export const prose = (value: string) => uncommented(value)
  .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ')
  .replace(/`([^`\n]*)`/g, (_, code: string) => token('code', code))
  .replace(/https?:\/\/\S+?(?=[.,;:!?)\]]*(?:\s|$))/g, (url) => token('url', url));
export const words = (value: string) => prose(value).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));

// The #number references of a text that name no repository: a reader cannot tell which one a bare number points to. Not one: an HTML
// entity (&#8212;), the text of a link ([#12](url)), whose URL names the repository, or an Azure work item (AB#12). It walks back from
// each number, so the time stays linear on a text nobody checked.
function bareNumbers(value: string): string[] {
  const text = prose(value);
  const found: string[] = [];
  let last = 0;
  for (const match of text.matchAll(/#(\d+)\b(?!\]\()/g)) {
    if (text[match.index - 1] === '&') continue;
    let start = match.index;
    while (start > last && /[\w./-]/.test(text[start - 1] ?? '')) start--;
    last = match.index + match[0].length;
    const before = text.slice(start, match.index);
    if (!/^[\w.-]+(?:\/[\w.-]+)+$/.test(before) && before !== 'AB') found.push(`${before}${match[0]}`);
  }
  return found;
}
// What a public text may not hold, each problem behind the place it is at: AI attribution, an em dash, an emoji, a bare issue number.
export function publicProblems(where: string, value: string): string[] {
  const plain = prose(value);
  return [
    ...(ATTRIBUTION.some((pattern) => pattern.test(value)) ? [`${where}: AI attribution`] : []),
    ...(EM_DASH.test(plain) ? [`${where}: an em dash (use a comma, colon, parentheses or two sentences)`] : []),
    ...(EMOJI.test(plain) || EMOTICON.test(plain) ? [`${where}: an emoji or emoticon`] : []),
    ...bareNumbers(value).map((found) => `${where}: ${found} names no repository (write owner/repo#number or a URL)`),
  ];
}

// The first words of a sentence, in quotes, as a problem names it.
export const brief = (s: string) => `"${s.split(/\s+/).slice(0, 8).join(' ')}..."`;
// A shown line of a server's or a program's text: no control or bidirectional characters that rewrite the terminal.
export const shown = (value: string) => (value.trim().split('\n')[0] ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '?');
