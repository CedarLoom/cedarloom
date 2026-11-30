import { z } from 'zod';
import type { Output } from './process-output.ts';

/** Whether a login has write access to the repository; a failed lookup refuses. */
export type Writes = (login: string | undefined) => Output<boolean>;

/** An owner question as gh issue list and gh issue view print it. */
export const Question = z.object({
  number: z.number().int().positive(),
  author: z.object({ login: z.string() }).nullable(),
  body: z.string(),
  comments: z.array(
    z.object({
      author: z.object({ login: z.string() }).nullable(),
      authorAssociation: z.string(),
      body: z.string(),
      createdAt: z.string(),
    }),
  ),
});
export type Question = z.infer<typeof Question>;
type Comment = Question['comments'][number];

// The rules below follow the coordinator's approval.mjs, so runs state holds what its pick holds.
const COMMENT = /<!--[\s\S]*?(-->|$)/g;
const FORMAT = /<(b|br|code|del|em|i|ins|kbd|s|strong|sub|sup)\s*\/?>/gi;
const NAMED_ISSUE = /^Issue: ([A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+#[1-9]\d*)\r?$/gm;
const FULL_ANSWER = /^Owner answer \(([^)]*)\): ((?:[^.\n]|\.(?=\S))*)/;

// Up to the last ")" every "](" finds its ")", so the replace stays linear on many "](".
const untargeted = (text: string): string => {
  const end = text.lastIndexOf(')') + 1;
  return text.slice(0, end).replace(/\]\([^)]*\)/g, ']') + text.slice(end);
};

// What the owner sees of a cell: tags, entities, link targets and emphasis marks show no text.
const shown = (cell: string): string =>
  untargeted(
    cell
      .replace(/<\/[a-z][^<>]*>/gi, '')
      .replace(FORMAT, '')
      .replace(/&(#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi, ' '),
  )
    .replace(/[*_~`]/g, '')
    .trim();

const labelOf = (option: string): string | undefined => /^\([^()]+\)/.exec(shown(option))?.[0];

const cellsOf = (line: string): string[] | null =>
  /^\s*\|(.*)\|\s*$/
    .exec(line)?.[1]
    ?.split(/(?<!\\)\|/)
    .map((cell) => cell.trim()) ?? null;

// The first cells of the rows of the first table whose header starts with Option.
const optionCells = (body: string): string[] => {
  let rows: string[] | null = null;
  for (const row of body.replace(COMMENT, '').split(/\r?\n/).map(cellsOf)) {
    if (row === null) {
      if (rows !== null) return rows;
    } else if (rows === null) {
      if (row[0] === 'Option') rows = [];
    } else if (!row.every((cell) => /^:?-+:?$/.test(cell))) rows.push(row[0] ?? '');
  }
  return rows ?? [];
};

// The option a comment names alone, by its label or the bare letter of a one-character label; null unless exactly one
// option row has it.
const picked = (labels: string[], comment: string): string | null => {
  const said = comment.trim().replace(/\.$/, '').toLowerCase();
  const found = labels.filter((label) => {
    const low = label.toLowerCase();
    return low === said || (/^\([a-z\d]\)$/.test(low) && low[1] === said);
  });
  return found.length === 1 && found[0] !== undefined ? found[0].slice(1, -1) : null;
};

const plain = (text: string): string =>
  text
    .replace(/\(recommended\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
const textOf = (cell: string): string => plain(cell.slice(labelOf(cell)?.length ?? 0));

// An answer keeps the hold unless it names exactly one option row whose text does not start with Hold.
const holds = (option: string, body: string): boolean => {
  const said = plain(option.replace(/\.$/, ''));
  const rows = optionCells(body)
    .map(shown)
    .filter((cell) => {
      const label = labelOf(cell)?.toLowerCase() ?? '';
      return said !== '' && [plain(cell), label, label.slice(1, -1), textOf(cell)].includes(said);
    });
  return rows.length !== 1 || /^hold\b/.test(textOf(rows[0] ?? ''));
};

type Trusts = (comment: Comment) => Output<boolean>;

// The owner, or a member with write access, answers or voids an answer.
const ownerOf =
  (writes: Writes): Trusts =>
  (comment) => {
    if (comment.authorAssociation === 'OWNER') return { value: true };
    return comment.authorAssociation === 'MEMBER' ? writes(comment.author?.login) : { value: false };
  };

const isFull = (comment: Comment): boolean => comment.body.startsWith('Owner answer (');
// gh's order is not promised: the newest comment is the one written last.
const byTime = (a: Comment, b: Comment): number =>
  Number(a.createdAt > b.createdAt) - Number(a.createdAt < b.createdAt);

// Whether a head comment of the asker or an owner voids the answer before it.
const voided = (later: Comment[], asker: string | undefined, owner: Trusts): Output<boolean> => {
  for (const comment of later) {
    if (!comment.body.startsWith('Head: ')) continue;
    if (comment.author?.login === asker) return { value: true };
    const voids = owner(comment);
    if ('refusal' in voids || voids.value) return voids;
  }
  return { value: false };
};

// The option an answer names; a malformed Owner answer line refuses, as it would hide the answer before it.
const optionOf = (
  repository: string,
  question: Question,
  comment: Comment,
  labels: string[],
): Output<string | null> => {
  if (!isFull(comment)) return { value: picked(labels, comment.body) };
  const found = FULL_ANSWER.exec(comment.body);
  return found === null
    ? { refusal: { code: 'question.answer-invalid', params: { repository, number: question.number } } }
    : { value: (found[2] ?? '').trim().slice(0, 200) };
};

// The option of the owner's newest answer, or null without one.
const answerOf = (repository: string, question: Question, writes: Writes): Output<string | null> => {
  const owner = ownerOf(writes);
  const comments = question.comments.toSorted(byTime);
  const labels = optionCells(question.body).flatMap((cell) => labelOf(cell) ?? []);
  for (const [at, comment] of [...comments.entries()].toReversed()) {
    if (!isFull(comment) && picked(labels, comment.body) === null) continue;
    const answers = owner(comment);
    if ('refusal' in answers) return answers;
    if (!answers.value) continue;
    const voids = voided(comments.slice(at + 1), question.author?.login, owner);
    if ('refusal' in voids) return voids;
    return voids.value ? { value: null } : optionOf(repository, question, comment, labels);
  }
  return { value: null };
};

/**
 * The issue numbers of the repository that the questions still wait on: each named in an Issue line of a question
 * whose owner answer is missing or keeps the hold.
 */
export const waitedOn = (repository: string, questions: Question[], writes: Writes): Output<Set<number>> => {
  const prefix = `${repository.toLowerCase()}#`;
  const held = new Set<number>();
  for (const question of questions) {
    const named = [...question.body.matchAll(NAMED_ISSUE)].flatMap(([, ref]) => ref ?? []);
    if (named.length === 0) continue;
    const option = answerOf(repository, question, writes);
    if ('refusal' in option) return option;
    if (option.value !== null && !holds(option.value, question.body)) continue;
    for (const ref of named) if (ref.toLowerCase().startsWith(prefix)) held.add(Number(ref.slice(prefix.length)));
  }
  return { value: held };
};
