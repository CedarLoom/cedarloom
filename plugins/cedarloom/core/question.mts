// A worker's structured question (docs/providers/session.md#result-file) and the option-checking rules shared with the `question` text
// kind (skills/workflow/scripts/text-kinds.mts): 2 to 4 options keyed A to D, each with a 1-to-5-word label without IDs, a recommended
// option key, and why.

const LETTERS = ['A', 'B', 'C', 'D'] as const;
type Letter = (typeof LETTERS)[number];
type QuestionOption = { label: string };
export type Choice = { letter: Letter; label: string };
export type Question = {
  text: string;
  options: { A: QuestionOption; B: QuestionOption; C?: QuestionOption; D?: QuestionOption };
  recommended: Letter;
  why: string;
};

export const OPTION_LIMITS = [2, 4] as const;
export const LABEL_WORDS = 5;
// An issue or pull request number, a commit id, or a task, dispatch or message id.
export const ID = /(?:[\w.-]+\/[\w.-]+)?#\d+|\b[0-9a-f]{7,40}\b|\b(?:task|ctx|msg)_[0-9a-z]+\b/;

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
// Without HTML comments, also one that a removed comment leaves behind (<!-<!-- -->- x -->).
export const uncommented = (value: string): string => {
  const next = value.replace(/<!--[\s\S]*?-->/g, ' ');
  return next === value ? value : uncommented(next);
};
// Prose without fenced code, HTML comments, inline code and URLs: a code span or a URL counts as one word.
export const prose = (value: string) => uncommented(value)
  .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ')
  .replace(/`([^`\n]*)`/g, (_, code: string) => token('code', code))
  .replace(/https?:\/\/\S+?(?=[.,;:!?)\]]*(?:\s|$))/g, (url) => token('url', url));
export const words = (value: string) => prose(value).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));

// The JSON shape named in worker briefs (watcher/watch.mts, watcher/alerts.mts).
export const QUESTION_SHAPE = '`{"text": "<question>", "options": {"A": {"label": "<1 to 5 words, no ID>"}, "B": {"label": "..."}}, "recommended": "A", "why": "<reason>"}` (2 to 4 options keyed `A` to `D`)';

// Quotes every CommonMark line ending (\r\n, lone \r, or \n) so untrusted text cannot break out of a blockquote.
export const quote = (text: string) => text.split(/\r\n?|\n/).map((line) => `> ${line}`).join('\n');

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// Parses and validates a worker's result.question object; refuses strings and any invalid option or recommendation.
export function parseQuestion(raw: unknown): Question {
  if (!isObject(raw)) throw new Error('question must be an object with text, options, recommended and why');
  const rawText = raw['text'];
  if (typeof rawText !== 'string' || rawText.trim() === '') throw new Error('question.text must be a non-empty string');
  const rawOptions = raw['options'];
  if (!isObject(rawOptions)) throw new Error('question.options must be an object keyed A to D');
  const keys = Object.keys(rawOptions);
  const [least, most] = OPTION_LIMITS;
  if (keys.length < least || keys.length > most) throw new Error(`question.options must have ${least} to ${most} options keyed A to D`);
  const expected = LETTERS.slice(0, keys.length);
  if (!expected.every((letter) => keys.includes(letter))) throw new Error(`question.options must be keyed ${expected.join(', ')}`);

  const parsed: Partial<Record<Letter, QuestionOption>> = {};
  for (const letter of expected) {
    const entry = rawOptions[letter];
    if (!isObject(entry)) throw new Error(`question.options.${letter} must be an object with label`);
    const rawLabel = entry['label'];
    if (typeof rawLabel !== 'string' || rawLabel.trim() === '') throw new Error(`question.options.${letter}.label must be a non-empty string`);
    if (/[\r\n]/.test(rawLabel)) throw new Error(`question.options.${letter}.label must be one line`);
    const label = rawLabel.trim();
    const count = words(label).length;
    if (count < 1 || count > LABEL_WORDS) throw new Error(`question.options.${letter}.label has ${count} words, must be 1 to ${LABEL_WORDS}`);
    if (ID.test(label)) throw new Error(`question.options.${letter}.label holds an ID: name the option in words`);
    if (ATTRIBUTION.some((pattern) => pattern.test(label))) throw new Error(`question.options.${letter}.label holds AI attribution`);
    const plain = prose(label);
    if (EM_DASH.test(plain)) throw new Error(`question.options.${letter}.label holds an em dash`);
    if (EMOJI.test(plain) || EMOTICON.test(plain)) throw new Error(`question.options.${letter}.label holds an emoji or emoticon`);
    parsed[letter] = { label };
  }

  const recommended = raw['recommended'];
  if (typeof recommended !== 'string' || !expected.includes(recommended as Letter)) throw new Error(`question.recommended must be one of ${expected.join(', ')}`);
  const rawWhy = raw['why'];
  if (typeof rawWhy !== 'string' || rawWhy.trim() === '') throw new Error('question.why must be a non-empty string');

  const options: Question['options'] = {
    A: parsed.A!,
    B: parsed.B!,
    ...(parsed.C === undefined ? {} : { C: parsed.C }),
    ...(parsed.D === undefined ? {} : { D: parsed.D }),
  };
  return { text: rawText.trim(), options, recommended: recommended as Letter, why: rawWhy.trim() };
}

// Formats a structured question body (without the pull request heading) as quoted text, a lettered option list marking the
// recommendation, and the reason why.
export function formatQuestion(q: Question): string {
  const items = LETTERS.flatMap((letter) => {
    const option = q.options[letter];
    if (!option) return [];
    const mark = letter === q.recommended ? ' (Recommended)' : '';
    return [`- **${letter}:** ${option.label}${mark}`];
  });
  const why = /[\r\n]/.test(q.why) ? `**Recommended (${q.recommended}):**\n\n${quote(q.why)}` : `**Recommended (${q.recommended}):** ${q.why}`;
  return `${quote(q.text)}\n\n${items.join('\n')}\n\n${why}`;
}

// An option letter as a word, not the end of one ("I'd"): a lower-case "a" before another word than "or" is the article.
const NAMED = /(?<!\w['’]?)(?:[A-Db-d]\b|a\b(?![ \t]+(?!or\b)\w))/g;

// The option of a posted question (formatQuestion) that reply chooses: its first word is the option's letter, alone on its line or
// before punctuation and a space, as "B", "b." or "B, go". Any other reply is free text (null): a letter before more words ("A better
// way"), one whose other text, quoted lines aside, starts with a no or names another option ("A, B or C?"), and one that chooses an
// option the question lacks or whose label holds a "<", as GitHub may hide what follows from the reader. Only the recommended
// option's label loses the " (Recommended)" formatQuestion adds.
export function choiceIn(question: string, reply: string): Choice | null {
  const [, first, after] = /^([A-D])(?:[ \t]*(?:$|[\r\n])|[.,:;)!](?:\s|$))([^]*)/i.exec(reply.trim()) ?? [];
  if (first === undefined || after === undefined) return null;
  const rest = after.split(/\r\n?|\n/).filter((line) => !line.startsWith('>')).join('\n');
  if (/^[\s*_"'`]*(?:no|none|not|nope|neither|never|don['’]?t)\b/i.test(rest)) return null;
  const letter = first.toUpperCase() as Letter;
  if (rest.match(NAMED)?.some((other) => other.toUpperCase() !== letter)) return null;
  const item = `- **${letter}:** `;
  const line = question.split(/\r\n?|\n/).find((l) => l.startsWith(item))?.slice(item.length);
  const label = letter === /^\*\*Recommended \(([A-D])\):\*\*/m.exec(question)?.[1] ? line?.replace(/ \(Recommended\)$/, '') : line;
  return label === undefined || label.includes('<') ? null : { letter, label };
}
