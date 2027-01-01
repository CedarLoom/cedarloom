import { DAY_MS } from './task-format.ts';

/** How often and when the owner last picked each palette entry, by its id. */
export type Picks = Readonly<Record<string, { count: number; last: number }>>;

// A letter that starts a word scores more than one inside it, and one right after the last matched letter more again; a
// skip over letters costs, so one run beats letters strewn over several words.
const WORD_START = 3;
const RUN = 2;
const GAP = 2;

const startsWord = (text: string, index: number): boolean => index === 0 || /[\s\-_/#.:([]/.test(text[index - 1] ?? '');

// Mid-word, only the whole word unbroken starts a match, as the tail of a compound such as Systemzustand.
const startsMatch = (word: string, text: string, index: number): boolean =>
  startsWord(text, index) || text.startsWith(word, index);

// The larger score, where any is.
const larger = (a: number | null, b: number | null): number | null => {
  if (a === null || b === null) return a ?? b;
  return Math.max(a, b);
};

// The best score of the letters of one word of the query, in order, within text; null when they are not all in it.
const wordScore = (word: string, text: string): number | null => {
  // last[j]: the best score of the letters so far with the latest at j; gap: the best ending before j - 1.
  let last: (number | null)[] = [];
  for (let at = 0; at < word.length; at++) {
    const letter = word.charAt(at);
    let gap: number | null = null;
    last = Array.from(text, (char, j) => {
      const previous = last[j - 1] ?? null;
      const from = at === 0 ? 0 : larger(gap === null ? null : gap - GAP, previous === null ? null : previous + RUN);
      gap = larger(gap, previous);
      if (char !== letter || from === null || (at === 0 && !startsMatch(word, text, j))) return null;
      return from + 1 + (startsWord(text, j) ? WORD_START : 0);
    });
  }
  return last.reduce(larger, null);
};

/**
 * How well query matches an entry: each word of the query as letters in order within the label, at double weight, or
 * else within one of the other fields; null when a word matches none.
 */
const matchScore = (query: string, label: string, others: readonly string[]): number | null => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const name = label.toLowerCase();
  const rest = others.map((field) => field.toLowerCase());
  let total = 0;
  for (const word of words) {
    const inLabel = wordScore(word, name);
    const inRest = rest.map((field) => wordScore(word, field)).filter((score): score is number => score !== null);
    if (inLabel === null && inRest.length === 0) return null;
    total += inLabel === null ? Math.max(...inRest) : 2 * inLabel;
  }
  return total;
};

/** The weight of an entry's past picks: more for frequent ones, more again for one picked within a day or a week. */
const pickBoost = (pick: Picks[string] | undefined, now: number): number => {
  if (pick === undefined) return 0;
  const age = now - pick.last;
  const frequent = 2 * Math.log2(1 + pick.count);
  if (age < DAY_MS) return frequent + 4;
  return age < 7 * DAY_MS ? frequent + 2 : frequent;
};

/** The entries that match query, best first by match and past picks; equal ones keep their order. */
export const rankEntries = <Entry extends { id: string; label: string; group: string; keywords?: string | undefined }>(
  entries: readonly Entry[],
  query: string,
  picks: Picks,
  now: number,
): Entry[] =>
  entries
    .flatMap((entry) => {
      const score = matchScore(query, entry.label, [entry.group, entry.keywords ?? '']);
      return score === null ? [] : [{ entry, score: score + pickBoost(picks[entry.id], now) }];
    })
    .toSorted((a, b) => b.score - a.score)
    .map(({ entry }) => entry);
