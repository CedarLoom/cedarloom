import { join } from 'node:path';
import type { Change, ChangeDiff } from '@cedarloom/core';
import { createTwoFilesPatch, FILE_HEADERS_ONLY } from 'diff';
import { wayRefusal } from './apply.ts';
import { type FileFound, fileAt, sha256 } from './project-files.ts';
import type { Opened, ChangeView, ViewReads } from './store.ts';
import { inWriteRoots, isCredentials, isDenied } from './write-roots.ts';

export interface DiffRequest {
  /** The project root, absolute; the change's paths are relative to it. */
  root: string;
  /** The id of the change, as the caller gave it. */
  change: string;
}

type Step = ChangeDiff['steps'][number];
// A step's texts, null for no file, or why it shows none.
type Texts = { path: string; before: string | null; after: string | null } | Extract<Step, { withheld: unknown }>;

// The diff runs on the server's one thread: a text longer than this, or a replace with more removed and added lines
// than this edit length, shows none.
const MAX_TEXT_LENGTH = 1024 * 1024;
const MAX_EDIT_LENGTH = 2000;

// The text in the file at `path` when its bytes have this hash; a file the app may not read holds none.
const textIn = (path: string, hash: string): string | undefined => {
  let found: FileFound;
  try {
    found = fileAt(path);
  } catch (error) {
    if (isDenied(error)) return undefined;
    throw error;
  }
  return typeof found === 'object' && sha256(found.bytes) === hash ? found.bytes.toString('utf8') : undefined;
};

// The text with this hash: the project's file at the step's path, else a backup a step made of a file with this hash.
// The backup of a credentials file is never read.
const textOf = (root: string, store: ViewReads, path: string, hash: string): string | undefined => {
  if (inWriteRoots(path) && wayRefusal(root, path) === undefined) {
    const here = textIn(join(root, path), hash);
    if (here !== undefined) return here;
  }
  for (const { path: of, backup } of store.backupsOf(hash)) {
    const text = isCredentials(of) ? undefined : textIn(backup, hash);
    if (text !== undefined) return text;
  }
  return undefined;
};

const textsOf = (
  root: string,
  store: ViewReads,
  { path, status, beforeHash, afterHash }: Change['operations'][number],
  mayHaveStarted: boolean,
): Texts => {
  if (isCredentials(path)) return { path, withheld: 'credentials' };
  if (status === 'untouched' || (status === 'pending' && !mayHaveStarted)) return { path, withheld: 'unwritten' };
  const before = beforeHash === null ? null : textOf(root, store, path, beforeHash);
  const after = afterHash === null ? null : textOf(root, store, path, afterHash);
  return before === undefined || after === undefined ? { path, withheld: 'missing' } : { path, before, after };
};

const named = (side: 'a' | 'b', path: string, text: string | null): string =>
  text === null ? '/dev/null' : `${side}/${path}`;

// A create or a delete shows its whole file, as one side is empty.
const diffOf = (texts: Texts): Step => {
  if ('withheld' in texts) return texts;
  const { path, before, after } = texts;
  if ([before, after].some((text) => text !== null && text.length > MAX_TEXT_LENGTH)) {
    return { path, withheld: 'oversized' };
  }
  const diff = createTwoFilesPatch(
    named('a', path, before),
    named('b', path, after),
    before ?? '',
    after ?? '',
    undefined,
    undefined,
    {
      headerOptions: FILE_HEADERS_ONLY,
      maxEditLength: before === null || after === null ? Number.POSITIVE_INFINITY : MAX_EDIT_LENGTH,
    },
  );
  return diff === undefined ? { path, withheld: 'oversized' } : { path, diff };
};

/**
 * Each step of a change as the unified diff from the text it found to the text it wrote, or why it shows none; undefined
 * when the store has no such change. The texts come from one snapshot of the store, and the diffs are built after it.
 */
export const changeDiff = (view: ChangeView, { root, change }: DiffRequest): Opened<ChangeDiff | undefined> => {
  const read = view.reads((store, running) => {
    const steps = store.change(change)?.operations;
    // Steps run in order, so in a change still marked running only the first pending step may have started.
    const first = running.includes(change) ? steps?.findIndex(({ status }) => status === 'pending') : undefined;
    return steps?.map((step, position) => textsOf(root, store, step, position === first));
  });
  if (!read.ok) return read;
  return { ok: true, value: read.value && { steps: read.value.map(diffOf) } };
};
