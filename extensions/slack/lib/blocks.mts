// Parses structured question-bound owner steps from CedarLoom todo JSON and renders escaped Slack Block Kit button messages.
import { isAnswerLetter, isObject, isValidQuestionId, isValidRepoTarget, own, type AnswerLetter } from './verify.mts';

export type QuestionOption = {
  letter: AnswerLetter;
  label: string;
  recommended: boolean;
};

export type OwnerStep = {
  kind: string;
  target: string;
  reason: string;
  questionId: string;
  options: QuestionOption[];
};

const EXPECTED_LETTERS: readonly AnswerLetter[] = ['A', 'B', 'C', 'D'];
const ANSWERABLE_KINDS = new Set<string>(['needs-human', 'owner', 'owner-issue', 'merge']);
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const MAX_SECTION_CHARS = 3000;
const RECOMMENDED_SUFFIX = ' (Recommended)';

function cleanSingleLine(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== 'string') return null;
  if (/[\r\n]/.test(raw) || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(raw)) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || Array.from(trimmed).length > maxLen) return null;
  return trimmed;
}

/** Truncates by Unicode code points so surrogate pairs are never split. */
export function truncateCodePoints(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  if (max <= 3) return chars.slice(0, Math.max(0, max)).join('');
  return `${chars.slice(0, max - 3).join('')}...`;
}

/** Strips control/format chars, escapes Slack mrkdwn special chars, and bounds final length in one pass without cutting entities. */
export function escapeMrkdwn(raw: string, maxFinalChars = 2000): string {
  const cleaned = raw
    .replace(/\r\n?/g, '\n')
    .replace(UNSAFE_TEXT, (ch) => (ch === '\n' ? '\n' : ''));
  const limit = Math.max(0, maxFinalChars - 3);
  let out = '';
  let cutPrefix = '';
  for (const ch of cleaned) {
    const escaped = ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch;
    if (out.length + escaped.length > maxFinalChars) {
      return maxFinalChars >= 3 ? `${cutPrefix}...` : cutPrefix;
    }
    out += escaped;
    if (out.length <= limit) cutPrefix = out;
  }
  return out;
}

function validateContiguous(entries: QuestionOption[]): QuestionOption[] | null {
  if (entries.length < 2 || entries.length > 4) return null;
  const seen = new Set<AnswerLetter>();
  let recommendedCount = 0;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry || entry.letter !== EXPECTED_LETTERS[i] || seen.has(entry.letter)) return null;
    seen.add(entry.letter);
    if (entry.recommended) recommendedCount += 1;
  }
  if (recommendedCount > 1) return null;
  return entries;
}

function parseOptionArray(raw: unknown[], rec: unknown): QuestionOption[] | null {
  if (raw.length < 2 || raw.length > 4) return null;
  const entries: QuestionOption[] = [];
  for (const entry of raw) {
    if (!isObject(entry)) return null;
    const letter = own(entry, 'letter');
    if (!isAnswerLetter(letter)) return null;
    const label = cleanSingleLine(own(entry, 'label'), 60);
    if (label === null) return null;
    entries.push({ letter, label, recommended: own(entry, 'recommended') === true || rec === letter });
  }
  return validateContiguous(entries);
}

/** Only accepts structured question metadata carrying a valid question id and array options emitted by `cedarloom todo --json`. */
function parseStructuredQuestion(step: Record<string, unknown>): { options: QuestionOption[]; questionId: string } | null {
  const q = own(step, 'question');
  if (!isObject(q)) return null;
  const rawId = own(q, 'id');
  if (!isValidQuestionId(rawId)) return null;
  const rawOpts = own(q, 'options');
  if (!Array.isArray(rawOpts)) return null;
  const options = parseOptionArray(rawOpts, own(q, 'recommended'));
  return options ? { options, questionId: rawId } : null;
}

/** Extracts answerable owner steps (allowlisted question kind, valid target, structured question id + 2 to 4 contiguous A-D options). */
export function parseOwnerSteps(todoJson: unknown): { answerable: OwnerStep[]; skipped: number } {
  if (!isObject(todoJson) || !Array.isArray(own(todoJson, 'steps'))) return { answerable: [], skipped: 0 };
  const steps = own(todoJson, 'steps') as unknown[];
  const answerable: OwnerStep[] = [];
  let skipped = 0;
  for (const item of steps) {
    if (!isObject(item)) {
      skipped += 1;
      continue;
    }
    const kind = cleanSingleLine(own(item, 'kind'), 40);
    const target = own(item, 'target');
    const reason = own(item, 'reason');
    if (kind === null || !ANSWERABLE_KINDS.has(kind) || !isValidRepoTarget(target) || typeof reason !== 'string') {
      skipped += 1;
      continue;
    }
    const parsed = parseStructuredQuestion(item);
    if (!parsed) {
      skipped += 1;
      continue;
    }
    answerable.push({
      kind,
      target,
      reason,
      questionId: parsed.questionId,
      options: parsed.options,
    });
  }
  return { answerable, skipped };
}

export type SlackMessagePayload = {
  channel: string;
  text: string;
  unfurl_links: false;
  unfurl_media: false;
  blocks: Record<string, unknown>[];
};

/** Builds a Slack Block Kit message with confirm-guarded buttons bound to target, letter, and questionId. */
export function buildStepMessage(channel: string, step: OwnerStep): SlackMessagePayload {
  const safeTarget = escapeMrkdwn(step.target, 120);
  const safeKind = escapeMrkdwn(step.kind, 40);
  const header = `*CedarLoom ${safeKind}* on \`${safeTarget}\`\n`;
  const safeReason = escapeMrkdwn(step.reason, Math.max(0, MAX_SECTION_CHARS - header.length));
  const buttons = step.options.map((opt) => {
    const prefix = `${opt.letter}: `;
    const suffix = opt.recommended ? RECOMMENDED_SUFFIX : '';
    const maxLabelChars = Math.max(1, 75 - prefix.length - suffix.length);
    const buttonText = `${prefix}${truncateCodePoints(opt.label, maxLabelChars)}${suffix}`;
    const value = JSON.stringify({
      target: step.target,
      letter: opt.letter,
      questionId: step.questionId,
    });
    return {
      type: 'button',
      action_id: `cedarloom_answer_${opt.letter}`,
      text: { type: 'plain_text', text: buttonText, emoji: false },
      value,
      confirm: {
        title: { type: 'plain_text', text: truncateCodePoints(`Post answer ${opt.letter}?`, 100), emoji: false },
        text: {
          type: 'plain_text',
          text: truncateCodePoints(`Post ${opt.letter} (${opt.label}) on ${step.target} as the CedarLoom owner?`, 300),
          emoji: false,
        },
        confirm: { type: 'plain_text', text: 'Post answer', emoji: false },
        deny: { type: 'plain_text', text: 'Cancel', emoji: false },
      },
      ...(opt.recommended ? { style: 'primary' } : {}),
    };
  });

  return {
    channel,
    text: escapeMrkdwn(`CedarLoom ${step.kind} on ${step.target}`, 150),
    unfurl_links: false,
    unfurl_media: false,
    blocks: [
      {
        type: 'section',
        text: { type: 'mrkdwn', text: `${header}${safeReason}`, verbatim: true },
      },
      {
        type: 'actions',
        elements: buttons,
      },
    ],
  };
}
