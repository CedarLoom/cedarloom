import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { redact } from '@cedarloom/shared/redact';
import { userFolder } from '@cedarloom/shared/state';
import { z } from 'zod';

/** One answer the app keeps across its restarts. */
export interface StoredAnswer<T> {
  /** The answer and its age in milliseconds, or null when none is stored that this app and this config may show. */
  load: () => { value: T; age: number } | null;
  /** Called as a read starts; what it returns stores that read's answer under the config the read started with. */
  begin: () => (value: T) => void;
  /** Removes the answer, as after a change it does not show. */
  drop: () => void;
}

/** The answers the app keeps across its restarts. */
export interface AnswerStore {
  /** The answer named `name`, which must match `schema` to be shown. */
  of: <T>(name: string, schema: z.ZodType<T>) => StoredAnswer<T>;
  /** Removes every answer, also one this app did not ask for yet. */
  clear: () => void;
}

interface Place {
  /** The folder of the answers, which the store makes. */
  folder: string;
  env: Readonly<Record<string, string | undefined>>;
  home: string;
  /** The app's version: the format of an answer may change with it. */
  version: string;
  /** The wall clock, as an answer's age counts across restarts. */
  clock: { now: () => Date };
  /** Takes the error of a file that could not be read, written or removed; the app goes on without it. */
  fail: (error: unknown) => void;
}

// The largest answer stored, and the most answers: the cost page alone has one per window and scope.
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_FILES = 50;

const Entry = z.strictObject({ version: z.string(), config: z.string(), at: z.number(), value: z.unknown() });
type Entry = z.infer<typeof Entry>;

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 32);

const missing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

// The file's text, or null without the file.
const textOf = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
};

// The entry a file holds, or undefined when it is larger than one the store writes, or none.
const entryOf = (file: string): Entry | undefined => {
  if ((statSync(file, { throwIfNoEntry: false })?.size ?? Infinity) > MAX_BYTES) return undefined;
  try {
    return Entry.safeParse(JSON.parse(textOf(file) ?? 'null')).data;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
};

// Removes the oldest answers past MAX_FILES but `written`, the newest one; another app process may remove one first, or be
// writing a temporary file, which has another name.
const prune = (folder: string, written: string): void => {
  const files = readdirSync(folder)
    .filter((name) => /^[0-9a-f]{32}\.json$/.test(name))
    .map((name) => join(folder, name))
    .filter((file) => file !== written);
  if (files.length < MAX_FILES) return;
  const aged = files.map((file) => ({ file, at: statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0 }));
  for (const { file } of aged.toSorted((a, b) => b.at - a.at).slice(MAX_FILES - 1)) rmSync(file, { force: true });
};

/**
 * The answers the app keeps in files only their user can read, on Windows with the access rights of the state folder. An
 * answer of another app version, of another user config or of a shape its schema refuses is not shown. Text with the
 * shape of a secret is stored redacted.
 */
export const answerStore = ({ folder, env, home, version, clock, fail }: Place): AnswerStore => {
  // Runs `act`; an error goes to `fail` and gives `otherwise`.
  const tried = <T>(act: () => T, otherwise: T): T => {
    try {
      return act();
    } catch (error) {
      fail(error);
      return otherwise;
    }
  };
  const configNow = (): string => hash(textOf(join(userFolder({ HOME: home, ...env }), 'cedarloom.json')) ?? '');
  const of: AnswerStore['of'] = (name, schema) => {
    const file = join(folder, `${hash(name)}.json`);
    const drop = (): void => tried(() => rmSync(file, { force: true }), undefined);
    return {
      drop,
      load: () =>
        tried(() => {
          const entry = entryOf(file);
          if (entry === undefined || entry.version !== version || entry.config !== configNow()) return null;
          const age = clock.now().getTime() - entry.at;
          const value = schema.safeParse(entry.value);
          // A clock set back since makes the age unknown.
          return value.success && age >= 0 ? { value: value.data, age } : null;
        }, null),
      begin: () => {
        const config = tried(configNow, null);
        return (value) => {
          if (config === null) return;
          const shown: unknown = JSON.parse(
            JSON.stringify(value, (_key, part: unknown) => (typeof part === 'string' ? redact(part) : part)),
          );
          const text = JSON.stringify({ version, config, at: clock.now().getTime(), value: shown } satisfies Entry);
          // An older answer must not come back in place of one that is too large to store.
          if (Buffer.byteLength(text) > MAX_BYTES) drop();
          else
            tried(() => {
              mkdirSync(folder, { recursive: true, mode: 0o700 });
              writeFileAtomic(file, text);
              prune(folder, file);
            }, undefined);
        };
      },
    };
  };
  return { of, clear: () => tried(() => rmSync(folder, { recursive: true, force: true }), undefined) };
};
