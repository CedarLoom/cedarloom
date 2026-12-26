import { NativeSelect, Stack, Switch, Textarea, TextInput } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import { fitsCommand, fitsText, NO_TOKEN, type TokenBy, type TokenDraft, type TokenForms } from './token-source.ts';

interface TokenControlProps {
  /** What names the pick of the source: a label of its own or the heading of the setting's row. */
  naming: { label?: ReactNode; 'aria-labelledby'?: string };
  description: string | undefined;
  forms: TokenForms;
  draft: TokenDraft;
  disabled: boolean;
  edit: (next: TokenDraft) => void;
}

// The fields of an app: its client ID, the source of its private key and whether the watcher approves with it.
const AppFields = ({
  app,
  draft,
  disabled,
  edit,
}: Pick<TokenControlProps, 'draft' | 'disabled' | 'edit'> & { app: NonNullable<TokenForms['app']> }): ReactNode => {
  const { client, key, approve } = draft;
  return (
    <>
      <TextInput
        disabled={disabled}
        spellCheck={false}
        autoComplete="off"
        label={text('ui.settings.token', { part: 'client' })}
        description={app.client.description}
        error={client !== '' && !fitsText(app.client, client)}
        value={client}
        onChange={(event) => edit({ ...draft, client: event.currentTarget.value })}
      />
      <TokenControl
        naming={{ label: text('ui.settings.token', { part: 'key' }) }}
        description={undefined}
        forms={app.key}
        draft={key ?? NO_TOKEN}
        disabled={disabled}
        edit={(next) => edit({ ...draft, key: next })}
      />
      <Switch
        label={text('ui.settings.token', { part: 'approve' })}
        description={app.approve.description}
        disabled={disabled}
        checked={approve ?? app.approve.default === true}
        onChange={(event) => edit({ ...draft, approve: event.currentTarget.checked })}
      />
    </>
  );
};

// The fields of the picked source; a text that does not fit is marked.
const Fields = ({ forms, draft, disabled, edit }: Omit<TokenControlProps, 'naming' | 'description'>): ReactNode => {
  const { by, file, command } = draft;
  const shared = { disabled, spellCheck: false, autoComplete: 'off' };
  if (by === 'file')
    return (
      <TextInput
        {...shared}
        label={text('ui.settings.token', { part: 'path' })}
        description={forms.file.description}
        error={file !== '' && !fitsText(forms.file, file)}
        value={file}
        onChange={(event) => edit({ ...draft, file: event.currentTarget.value })}
      />
    );
  if (by === 'command')
    return (
      <Textarea
        {...shared}
        autosize
        minRows={2}
        label={text('ui.settings.token', { part: 'arguments' })}
        description={forms.command.description}
        error={command !== '' && !fitsCommand(forms.command, command)}
        value={command}
        onChange={(event) => edit({ ...draft, command: event.currentTarget.value })}
      />
    );
  return by === '' || forms.app === null ? null : (
    <AppFields app={forms.app} draft={draft} disabled={disabled} edit={edit} />
  );
};

/** The source of a token or key, File, Command or App, with its fields. It names where the secret is and never holds it. */
export const TokenControl = ({ naming, description, ...fields }: TokenControlProps): ReactNode => {
  const { forms, draft, disabled, edit } = fields;
  const sources: TokenBy[] = forms.app === null ? ['file', 'command'] : ['file', 'command', 'app'];
  return (
    <Stack gap="xs">
      <NativeSelect
        {...naming}
        description={description}
        disabled={disabled}
        data={['' as const, ...sources].map((by) => ({
          value: by,
          label: text('ui.settings.token', { part: by === '' ? 'none' : by }),
        }))}
        value={draft.by}
        onChange={(event) => edit({ ...draft, by: sources.find((by) => by === event.currentTarget.value) ?? '' })}
      />
      <Fields {...fields} />
    </Stack>
  );
};
