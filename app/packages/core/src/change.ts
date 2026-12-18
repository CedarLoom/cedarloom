import { z } from 'zod';
import { JsonValue } from './canonical-json.ts';
import { CreateFile, DeleteFile, Hash, ReplaceFile } from './plan.ts';

/** A change id: file-name safe, and with no leading "-", so a command line never reads it as a flag. */
export const ChangeId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);

// Exactly what Date.prototype.toISOString writes, so stored timestamps sort as text.
const timestamp = z.iso.datetime({ precision: 3 });

/** What a change did for the user. */
const Action = z.enum([
  'workflow.new',
  'workflow.edit',
  'workflow.generate',
  'workflow.off',
  'workflow.on',
  'bot.install',
  'bot.snapshot',
  'bot.restore',
  'undo',
]);

const summaryShape = {
  id: ChangeId,
  kind: z.enum(['apply', 'undo']),
  action: Action,
  /** The workflow name or change id the change acted on. */
  subject: z.string().nullable(),
  /** interrupted: the change stopped without an end, and no process holds the store lock. */
  status: z.enum(['running', 'done', 'failed', 'interrupted']),
  startedAt: timestamp,
  endedAt: timestamp.nullable(),
  undoes: ChangeId.nullable(),
  undoneBy: ChangeId.nullable(),
};

// A change is an undo exactly when it names the change it undoes; a running change has no end.
const consistent = (
  change: {
    id: string;
    kind: string;
    action: string;
    status: string;
    endedAt: string | null;
    undoes: string | null;
    undoneBy: string | null;
  },
  context: z.core.$RefinementCtx,
): void => {
  const issue = (path: string, message: string): void => {
    context.addIssue({ code: 'custom', path: [path], message });
  };
  if ((change.kind === 'undo') !== (change.undoes !== null)) issue('undoes', 'undoes is set exactly when kind is undo');
  if ((change.kind === 'undo') !== (change.action === 'undo'))
    issue('action', 'action is undo exactly when kind is undo');
  if (change.status === 'running' && change.endedAt !== null) issue('endedAt', 'a running change has no end');
  if (change.undoes === change.id || change.undoneBy === change.id) issue('id', 'a change cannot undo itself');
};

export const ChangeSummary = z.strictObject(summaryShape).superRefine(consistent);
export type ChangeSummary = z.infer<typeof ChangeSummary>;

/** A settings entry the change wrote or removed, by a JSON Pointer with no array index; `before`: the value it replaced. */
export const SettingsEntry = z.strictObject({
  pointer: z.string().startsWith('/'),
  value: JsonValue,
  before: z.exactOptional(JsonValue),
});
export type SettingsEntry = z.infer<typeof SettingsEntry>;

// An operation as the journal records it: the plan's hashes without the texts, its step status, its settings entries,
// and what its undo needs.
const journal = {
  /** failed and settled: the step may have changed its path; untouched: it stopped before any change. */
  status: z.enum(['pending', 'done', 'failed', 'settled', 'untouched']),
  entries: z.array(SettingsEntry).nullable(),
  /** The permission bits of the file a delete removed, which its undo gives back; null for any other step. */
  mode: z.int().min(0).max(0o777).nullable(),
  /** How many of the innermost folders of the path the step made, which its undo removes while they hold nothing. */
  madeFolders: z.int().nonnegative(),
};
const texts = { before: true, after: true } as const;

export const ChangeOperation = z.discriminatedUnion('kind', [
  CreateFile.omit(texts).extend(journal),
  ReplaceFile.omit(texts).extend(journal),
  DeleteFile.omit(texts).extend(journal),
]);

/** A change with its journal: every field the store keeps, so the store schema holds all of them from its first version. */
export const Change = z
  .strictObject({
    ...summaryShape,
    planHash: Hash,
    operations: z.array(ChangeOperation),
    /** The definition text each generation used, by workflow name. */
    generatedFrom: z.array(z.strictObject({ name: z.string(), definition: z.string() })),
  })
  .superRefine(consistent);
export type Change = z.infer<typeof Change>;
