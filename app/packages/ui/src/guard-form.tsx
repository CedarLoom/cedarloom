import type { JsonValue } from '@cedarloom/core';
import { Code, Group, NativeSelect, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { type FormEvent, type ReactNode, useState } from 'react';
import {
  draftOf,
  entryOf,
  EXAMPLE_LISTS,
  type ExampleRow,
  type FieldErrors,
  MATCH_FIELDS,
  OWN_PREFIX,
  type RuleDraft,
  withExample,
  withMatch,
} from './guard-draft.ts';
import { GuardAction, GuardReason, SaveButton } from './guard-fields.tsx';
import { errorsOf, type RuleChange, type RuleWrite } from './guard-write.ts';
import { text } from './message.ts';
import { SoftButton } from './soft-button.tsx';

const PLACEHOLDERS = { command: 'terraform destroy', option: '--force', path: 'infra/**' } as const;

type RowList = 'match' | (typeof EXAMPLE_LISTS)[number];
type PartProps = {
  draft: RuleDraft;
  /** What is wrong with a row, or with one field of it, while it still holds what was sent. */
  errorIn: (list: RowList, row: { key: number }, field?: string) => string | undefined;
  patch: (change: Partial<RuleDraft>) => void;
};

const NameField = ({
  name,
  error,
  type,
}: {
  name: string;
  error: string | undefined;
  type: (name: string) => void;
}): ReactNode => (
  <TextInput
    className="guard-field"
    label={text('ui.guards.form.name')}
    leftSection={<Code>{OWN_PREFIX}</Code>}
    leftSectionWidth="4.75rem"
    placeholder="live-infra"
    autoComplete="off"
    spellCheck={false}
    value={name}
    error={error}
    onChange={({ currentTarget: { value } }) => type(value)}
  />
);

// What to look for: a call matches a row when it fits every field that is filled in, and one row is enough.
const MatchRows = ({ draft: { match }, errorIn, patch }: PartProps): ReactNode => (
  <fieldset className="guard-group">
    <legend>{text('ui.guards.form.match')}</legend>
    <Text size="xs" c="dimmed">
      {text('ui.guards.form.match.how')}
    </Text>
    {match.map((row, at) => (
      <div key={row.key} role="group" aria-label={text('ui.guards.form.row', { n: at + 1 })} className="guard-row">
        {MATCH_FIELDS.map((field) => (
          <TextInput
            key={field}
            className="guard-field"
            label={text('ui.guards.form.field', { field })}
            placeholder={PLACEHOLDERS[field]}
            autoComplete="off"
            spellCheck={false}
            value={row[field]}
            error={errorIn('match', row, `.${field}`)}
            onChange={({ currentTarget: { value } }) =>
              patch({ match: match.with(at, Object.assign({}, row, { [field]: value })) })
            }
          />
        ))}
        {match.length > 1 && (
          <SoftButton
            off={false}
            name={text('ui.guards.form.remove-row', { n: at + 1 })}
            label={text('ui.settings.remove')}
            onClick={() => patch({ match: match.toSpliced(at, 1) })}
          />
        )}
      </div>
    ))}
    <SoftButton off={false} label={text('ui.guards.form.add-row')} onClick={() => patch({ match: withMatch(match) })} />
  </fieldset>
);

const Example = ({
  n,
  row,
  error,
  change,
  remove,
}: {
  n: number;
  row: ExampleRow;
  error: string | undefined;
  change: (row: ExampleRow) => void;
  remove: (() => void) | null;
}): ReactNode => (
  <div role="group" aria-label={text('ui.guards.form.example', { n })} className="guard-row">
    <Group gap="xs" wrap="nowrap" align="flex-start">
      <NativeSelect
        className="guard-kind"
        aria-label={text('ui.guards.form.kind-of')}
        value={row.kind}
        data={(['command', 'path'] as const).map((kind) => ({
          value: kind,
          label: text('ui.guards.form.kind', { kind }),
        }))}
        onChange={({ currentTarget: { value } }) => change({ ...row, kind: value === 'path' ? 'path' : 'command' })}
      />
      <Textarea
        aria-label={text('ui.guards.form.example', { n })}
        className="guard-field guard-example"
        rows={1}
        spellCheck={false}
        value={row.text}
        error={error}
        onChange={({ currentTarget: { value } }) => change({ ...row, text: value })}
      />
    </Group>
    {remove !== null && (
      <SoftButton
        off={false}
        name={text('ui.guards.form.remove-example', { n })}
        label={text('ui.settings.remove')}
        onClick={remove}
      />
    )}
  </div>
);

const Examples = ({ draft, errorIn, patch }: PartProps): ReactNode => (
  <>
    {EXAMPLE_LISTS.map((list) => {
      const rows = draft[list];
      return (
        <fieldset key={list} className="guard-group">
          <legend>{text('ui.guards.form.examples', { list })}</legend>
          {rows.map((row, at) => (
            <Example
              key={row.key}
              n={at + 1}
              row={row}
              error={errorIn(list, row)}
              change={(next) => patch({ [list]: rows.with(at, next) })}
              remove={rows.length > 1 ? () => patch({ [list]: rows.toSpliced(at, 1) }) : null}
            />
          ))}
          <SoftButton
            off={false}
            label={text('ui.guards.form.add-example')}
            onClick={() => patch({ [list]: withExample(rows) })}
          />
        </fieldset>
      );
    })}
  </>
);

type FormProps = {
  id: string;
  /** What the user config holds for the rule. */
  entry: JsonValue | undefined;
  /** Whether the user config holds a rule `id` already. */
  taken: (id: string) => boolean;
  write: RuleWrite;
  save: (change: RuleChange) => void;
  /** The line about the last change, which stays in view with Save. */
  said: ReactNode;
};

// The rule as it is typed, what the last save found wrong with it, and the save of the whole of it.
const useRuleForm = ({ id, entry, taken, write, save }: Omit<FormProps, 'said'>) => {
  const [typed, setTyped] = useState<RuleDraft | null>(null);
  const [sent, setSent] = useState<RuleDraft | null>(null);
  const [isTaken, setIsTaken] = useState(false);
  const isNew = id === OWN_PREFIX;
  const draft = typed ?? draftOf(id, entry);
  const off = typed === null || write.sending;
  const errors: FieldErrors | null = isTaken ? new Map([['name', 'taken']]) : errorsOf(write);
  const errorAt = (field: string): string | undefined => {
    const error = errors?.get(field);
    return error && text('ui.guards.form.error', { error });
  };
  // An error goes once its field is edited.
  const errorOf = (field: 'name' | 'description' | 'reason'): string | undefined =>
    sent?.[field] === draft[field] ? errorAt(field) : undefined;
  const errorIn: PartProps['errorIn'] = (list, row, field = '') => {
    const at = sent?.[list].findIndex((one) => one === row) ?? -1;
    return at < 0 ? undefined : errorAt(`${list}[${at}]${field}`);
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (off) return;
    const saved = `${OWN_PREFIX}${draft.name.trim()}`;
    // A second rule of the name would replace the first.
    const refused = isNew && taken(saved);
    setSent(draft);
    setIsTaken(refused);
    if (refused) return;
    save({
      id: saved,
      value: entryOf(draft, entry),
      change: isNew ? 'added' : 'rule',
      // What is typed while it is saved stays.
      made: () => setTyped((now) => (now === draft ? null : now)),
    });
  };
  const patch = (change: Partial<RuleDraft>): void => setTyped({ ...draft, ...change });
  return { isNew, draft, off, errorOf, errorIn, patch, submit };
};

/**
 * The form of an own rule, or of a new one where `id` is the prefix alone. Save writes the whole rule at once, and the config
 * loader tries it on its examples first, so nothing is saved where one goes wrong.
 */
export const GuardForm = ({ said, ...shown }: FormProps): ReactNode => {
  const { isNew, draft, off, errorOf, errorIn, patch, submit } = useRuleForm(shown);
  const part: PartProps = { draft, errorIn, patch };
  return (
    <form aria-label={text('ui.guards.form')} onSubmit={submit}>
      <Stack gap="xs">
        {isNew && <NameField name={draft.name} error={errorOf('name')} type={(name) => patch({ name })} />}
        <TextInput
          className="guard-field"
          label={text('ui.guards.form.description')}
          placeholder={text('ui.guards.form.description.example')}
          value={draft.description}
          error={errorOf('description')}
          onChange={({ currentTarget: { value } }) => patch({ description: value })}
        />
        <MatchRows {...part} />
        <GuardAction values={['refuse', 'ask']} value={draft.action} choose={(action) => patch({ action })} />
        <GuardReason value={draft.reason} error={errorOf('reason')} type={(reason) => patch({ reason })} />
        <Examples {...part} />
        <Text size="xs" c="dimmed">
          {text('ui.guards.form.tries')}
        </Text>
      </Stack>
      <div className="guard-bar">
        <SaveButton off={off} />
        {said}
      </div>
    </form>
  );
};
