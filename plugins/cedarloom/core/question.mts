// A worker's structured question (docs/providers/session.md#result-file) and the option-checking rules shared with the `question` text
// kind (skills/workflow/scripts/text-kinds.mts): 2 to 4 options keyed A to D, each with a 1-to-5-word label without IDs, a recommended
// option key, and why.
// Usage: node question.mts answer|open (reads JSON from stdin, prints result JSON on stdout; exit 1 on answer refusal)
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { byAgent } from '../watcher/thread.mts';

// The heading of the comment that posts a worker's question on a pull request.
export const QUESTION = 'CedarLoom follow-up question:';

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

export type AnswerEdit = { editedAt: string; editor: string | null; diff: string | null };
export type AnswerPost = {
  id: string;
  databaseId?: string | null;
  url: string;
  author: string | null;
  association?: string;
  body: string;
  at: string;
  edits?: AnswerEdit[];
  editsTruncated?: boolean;
};
export type AnswerReview = { author: string | null; association?: string; body: string; at: string; state?: string };
export type AnswerInput = {
  kind: 'Issue' | 'PullRequest';
  state: string;
  labels: string[];
  viewer: string;
  viewerPermission: string | null;
  // The needs-human label's name and its last addition and removal.
  needsHuman: { label: string; labelled: string | null; unlabelled: string | null };
  issue: AnswerPost;
  comments: AnswerPost[];
  reviews?: AnswerReview[];
  letter: string;
  text?: string;
  question?: string;
};
export type AnswerResult =
  | { ok: true; letter: Letter; label: string; body: string; question: { id: string; databaseId: string | null; url: string; at: string } }
  | { ok: false; reason: string };

// Drops CommonMark fenced code blocks (backticks or tildes) so example options inside code fences never read as live options.
function withoutFences(text: string): string {
  const out: string[] = [];
  let fence: { char: '`' | '~'; len: number } | null = null;
  for (const line of text.split(/\r\n?|\n/)) {
    if (!fence) {
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (open && open[1] && (open[1][0] === '~' || !open[2]?.includes('`'))) {
        fence = { char: open[1][0] as '`' | '~', len: open[1].length };
        continue;
      }
      out.push(line);
    } else if (new RegExp(`^ {0,3}${fence.char}{${fence.len},}[ \\t]*$`).test(line)) {
      fence = null;
    }
  }
  return out.join('\n');
}

// Extracts a posted issue body or comment's formatted CedarLoom question block outside fenced code blocks (its contiguous
// blockquote directly above option A, its option lines, and its Recommended line), or null when none is present.
function questionBlock(body: string): string | null {
  const plain = withoutFences(body);
  const recMatch = /^\*\*Recommended \(([A-D])\):\*\*/m.exec(plain);
  const recommended = recMatch?.[1];
  if (!recommended) return null;
  const lines = plain.split(/\r\n?|\n/);
  const aIdx = lines.findIndex((l) => l.startsWith('- **A:** '));
  if (aIdx < 0 || !lines.some((l) => l.startsWith('- **B:** ')) || !lines.some((l) => l.startsWith(`- **${recommended}:** `))) return null;
  let start = aIdx;
  while (start > 0 && lines[start - 1]?.trim() === '') start -= 1;
  while (start > 0 && lines[start - 1]?.startsWith('>')) start -= 1;
  const quoteLines = lines.slice(start, aIdx).filter((l) => l.startsWith('>'));
  const optionLines = LETTERS.flatMap((l) => {
    const line = lines.find((ln) => ln.startsWith(`- **${l}:** `));
    return line ? [line] : [];
  });
  return [...quoteLines, ...optionLines, recMatch[0]].join('\n');
}

const sameLogin = (a: string | null | undefined, b: string) => a !== null && a !== undefined && a.toLowerCase() === b.toLowerCase();

// Resolves an Issue body as a CedarLoom question, deriving its timestamp from the revision that introduced or last changed its
// question block so later typo fixes or checkbox toggles do not advance it past replies or label removals, and a collaborator edit
// cannot inject a question into the owner's issue body.
function resolveIssueQuestion(issue: AnswerPost, viewer: string): { post: AnswerPost; index: number } | null {
  const normalized = issue.body.replace(/\r\n?/g, '\n');
  if (!sameLogin(issue.author, viewer) || !byAgent(normalized)) return null;
  const blockOf = (text: string) => (text.startsWith(QUESTION) ? text.trim() : questionBlock(text));
  const current = blockOf(issue.body);
  if (current === null) return null;
  if (!issue.edits || issue.edits.length === 0) return { post: issue, index: -1 };
  const sorted = [...issue.edits].sort((a, b) => Date.parse(a.editedAt) - Date.parse(b.editedAt));
  let introducedIdx = -1;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const rev = sorted[i]!;
    if (rev.diff === null) return null;
    if (!byAgent(rev.diff.replace(/\r\n?/g, '\n')) || blockOf(rev.diff) !== current) break;
    introducedIdx = i;
  }
  if (introducedIdx < 0) return null;
  if (introducedIdx === 0 && issue.editsTruncated === true) return null;
  const introduced = sorted[introducedIdx]!;
  if (!sameLogin(introduced.editor, viewer)) return null;
  return { post: { ...issue, at: introduced.editedAt }, index: -1 };
}

const PUSH = ['ADMIN', 'MAINTAIN', 'WRITE'];
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T/;

export type QuestionCheckInput = Omit<AnswerInput, 'letter' | 'text' | 'question'>;
export type OpenQuestion = {
  id: string;
  recommended?: Letter;
  options: { letter: Letter; label: string; recommended?: true }[];
};

type FoundQuestion =
  | { ok: true; newest: { post: AnswerPost; index: number } }
  | { ok: false; reason: string };

function findOpenQuestion(input: QuestionCheckInput, questionRef?: string): FoundQuestion {
  if (!input.viewer) return { ok: false, reason: 'gh login not read' };
  if (input.state !== 'OPEN') return { ok: false, reason: `not open (${input.state.toLowerCase()})` };
  const { label } = input.needsHuman;
  if (!input.labels.some((l) => l.toLowerCase() === label.toLowerCase())) return { ok: false, reason: `${label} is no longer on` };
  if (!PUSH.includes(input.viewerPermission ?? '')) return { ok: false, reason: `the gh login's access is ${input.viewerPermission ?? 'none'}, not write` };

  const isCommentQuestion = (post: AnswerPost, allowFormatted: boolean) =>
    sameLogin(post.author, input.viewer) && byAgent(post.body.replace(/\r\n?/g, '\n')) && (post.body.startsWith(QUESTION) || (allowFormatted && questionBlock(post.body) !== null));

  const issueCandidate = input.kind === 'Issue' ? resolveIssueQuestion(input.issue, input.viewer) : null;
  const candidates = [
    ...(issueCandidate ? [issueCandidate] : []),
    ...input.comments.map((post, index) => ({ post, index })).filter(({ post }) => isCommentQuestion(post, input.kind === 'Issue')),
  ].sort((a, b) => Date.parse(a.post.at) - Date.parse(b.post.at));
  const newest = candidates.at(-1);
  if (!newest) return { ok: false, reason: 'no CedarLoom question found' };
  const posted = Date.parse(newest.post.at);
  if (!Number.isFinite(posted)) return { ok: false, reason: 'the newest CedarLoom question has no readable timestamp' };

  const matchesRef = (post: AnswerPost, ref: string) =>
    post.id === ref || (post.databaseId !== undefined && post.databaseId !== null && post.databaseId !== '' && post.databaseId === ref) || post.url === ref || post.at === ref;
  if (questionRef !== undefined && !matchesRef(newest.post, questionRef)) {
    const older = candidates.slice(0, -1).some((c) => matchesRef(c.post, questionRef));
    const earlierTime = ISO_DATETIME.test(questionRef) && Date.parse(questionRef) < posted;
    return {
      ok: false,
      reason: older || earlierTime
        ? `a newer CedarLoom question exists (${newest.post.at})`
        : `question ${questionRef} is not the newest CedarLoom question (${newest.post.at})`,
    };
  }

  const labelled = input.needsHuman.labelled === null ? NaN : Date.parse(input.needsHuman.labelled);
  if (!Number.isFinite(labelled)) return { ok: false, reason: `${label} label event not found` };
  if (input.needsHuman.unlabelled !== null) {
    const unlabelled = Date.parse(input.needsHuman.unlabelled);
    if (!Number.isFinite(unlabelled) || !(unlabelled < posted)) {
      return { ok: false, reason: `${label} was removed after the newest question and added again for another reason` };
    }
  }

  const trustedPerson = (author: string | null | undefined, association: string | undefined) =>
    sameLogin(author, input.viewer) || association === 'OWNER';
  const isReplyBody = (body: string) => {
    const normalized = body.replace(/\r\n?/g, '\n');
    return normalized.trim() !== '' && !byAgent(normalized);
  };
  const commentReply = input.comments.find((c, index) => {
    if (newest.index >= 0 && index === newest.index) return false;
    const at = Date.parse(c.at);
    const after = newest.index >= 0 ? index > newest.index || at > posted : at > posted;
    return after && trustedPerson(c.author, c.association) && isReplyBody(c.body);
  });
  if (commentReply) return { ok: false, reason: `the newest question already has a reply from ${commentReply.author ?? 'owner'} at ${commentReply.at}` };
  const reviewReply = (input.reviews ?? []).find((r) =>
    r.state !== 'PENDING' && Date.parse(r.at) > posted && trustedPerson(r.author, r.association) && isReplyBody(r.body),
  );
  if (reviewReply) return { ok: false, reason: `the newest question already has a reply from ${reviewReply.author ?? 'owner'} at ${reviewReply.at}` };

  return { ok: true, newest };
}

// Extracts the active unanswered CedarLoom question (id and contiguous A..D options) using the same validation rules as checkAnswer.
export function openQuestion(input: QuestionCheckInput): OpenQuestion | null {
  const found = findOpenQuestion(input);
  if (!found.ok) return null;
  const plain = withoutFences(found.newest.post.body);
  const recMatch = /^\*\*Recommended \(([A-D])\):\*\*/m.exec(plain);
  const rec = recMatch?.[1] as Letter | undefined;
  const options: OpenQuestion['options'] = [];
  for (const letter of LETTERS) {
    const chosen = choiceIn(plain, letter);
    if (!chosen) break;
    options.push({ letter: chosen.letter, label: chosen.label, ...(chosen.letter === rec ? { recommended: true } : {}) });
  }
  const id = found.newest.post.id || found.newest.post.at;
  if (options.length < 2 || !id) return null;
  const recommended = rec && options.some((o) => o.letter === rec) ? rec : undefined;
  return { id, ...(recommended ? { recommended } : {}), options };
}

// Validates an owner answer against a freshly read pull request or issue, without I/O. Returns the comment body to post as the owner
// (without the agent line) or why the answer is refused.
export function checkAnswer(input: AnswerInput): AnswerResult {
  const rawLetter = typeof input.letter === 'string' ? input.letter.trim().toUpperCase() : '';
  if (!(LETTERS as readonly string[]).includes(rawLetter)) return { ok: false, reason: `not an option letter (A to D): ${String(input.letter)}` };
  const letter = rawLetter as Letter;
  const rawText = input.text === undefined ? '' : input.text.replace(/\r\n?/g, '\n');
  if (byAgent(rawText)) return { ok: false, reason: 'answer text cannot include the CedarLoom agent marker' };
  const note = rawText.trim();

  const found = findOpenQuestion(input, input.question);
  if (!found.ok) return found;
  const { newest } = found;

  const chosen = choiceIn(withoutFences(newest.post.body), letter);
  if (!chosen) return { ok: false, reason: `option ${letter} is not offered by the newest question` };

  const body = note === '' ? chosen.letter : /[\r\n]/.test(note) ? `${chosen.letter}\n\n${note}` : `${chosen.letter}. ${note}`;
  return {
    ok: true,
    letter: chosen.letter,
    label: chosen.label,
    body,
    question: { id: newest.post.id, databaseId: newest.post.databaseId ?? null, url: newest.post.url, at: newest.post.at },
  };
}

const isMain = () => {
  try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
};
if (isMain()) {
  const [command, ...rest] = process.argv.slice(2);
  if ((command !== 'answer' && command !== 'open') || rest.length > 0) {
    console.error('usage: question.mts answer|open');
    process.exitCode = 2;
  } else {
    try {
      const parsed = JSON.parse(readFileSync(0, 'utf8')) as unknown;
      if (!isObject(parsed) || (parsed['kind'] !== 'Issue' && parsed['kind'] !== 'PullRequest') || !Array.isArray(parsed['labels']) || !Array.isArray(parsed['comments']) || !isObject(parsed['issue']) || !isObject(parsed['needsHuman']) || typeof parsed['needsHuman']['label'] !== 'string' || !parsed['needsHuman']['label']) {
        throw new Error(`question.mts ${command}: invalid input`);
      }
      if (command === 'open') {
        console.log(JSON.stringify(openQuestion(parsed as QuestionCheckInput)));
      } else {
        const result = checkAnswer(parsed as AnswerInput);
        if (!result.ok) {
          console.error(result.reason);
          process.exitCode = 1;
        } else {
          console.log(JSON.stringify(result));
        }
      }
    } catch (e) {
      console.error((e as Error).message);
      process.exitCode = 2;
    }
  }
}
