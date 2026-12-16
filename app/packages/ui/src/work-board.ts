/** A job's tokens so far and its tokens cap, each null where unread or, for the cap, lifted. */
export interface Usage {
  used: number | null;
  cap: number | null;
}

/** A pull request merged in the overview's period. */
export interface DoneCard {
  repo: string;
  number: number | null;
  title: string;
  url: string;
  mergedAt: string;
}

// How far back Done shows merged pull requests, in milliseconds: the last 24 hours.
const DONE_WINDOW_MS = 86_400_000;

// The most cards Done shows before linking to the rest in Tasks.
const DONE_LIMIT = 10;

/** The merged pull requests of the last 24 hours, at most `limit`, and the rest (older or past the limit). */
export const recentDone = (
  merged: readonly DoneCard[],
  now: number,
  limit = DONE_LIMIT,
): { shown: DoneCard[]; rest: DoneCard[] } => {
  const recent: DoneCard[] = [];
  const older: DoneCard[] = [];
  for (const card of merged) {
    const at = Date.parse(card.mergedAt);
    if (!Number.isNaN(at) && now - at <= DONE_WINDOW_MS) recent.push(card);
    else older.push(card);
  }
  return { shown: recent.slice(0, limit), rest: [...recent.slice(limit), ...older] };
};
