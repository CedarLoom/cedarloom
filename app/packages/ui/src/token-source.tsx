import { NativeSelect, Stack, Textarea, TextInput } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import { fitsProgram, fitsText, type TokenBy, type TokenDraft, tokenDraftOf, type TokenForms } from './token-source.ts';

interface TokenControlProps {
  label: ReactNode;
  description: string | undefined;
  forms: TokenForms;
  draft: TokenDraft;
  disabled: boolean;
  edit: (next: TokenDraft) => void;
}

// The fields of the picked source; a text that does not fit is marked.
const Fields = ({ forms, draft, disabled, edit }: Omit<TokenControlProps, 'label' | 'description'>): ReactNode => {
  const { by, file, command, client, key } = draft;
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
        error={command !== '' && !fitsProgram(forms.command, command)}
        value={command}
        onChange={(event) => edit({ ...draft, command: event.currentTarget.value })}
      />
    );
  if (by === '' || forms.app === null) return null;
  return (
    <>
      <TextInput
        {...shared}
        label={text('ui.settings.token', { part: 'client' })}
        description={forms.app.client.description}
        error={client !== '' && !fitsText(forms.app.client, client)}
        value={client}
        onChange={(event) => edit({ ...draft, client: event.currentTarget.value })}
      />
      <TokenControl
        label={text('ui.settings.token', { part: 'key' })}
        description={undefined}
        forms={forms.app.key}
        draft={key ?? tokenDraftOf(undefined)}
        disabled={disabled}
        edit={(next) => edit({ ...draft, key: next })}
      />
    </>
  );
};

/** The source of a token or key, File, Command or App, with its fields. It names where the secret is and never holds it. */
export const TokenControl = ({ label, description, ...fields }: TokenControlProps): ReactNode => {
  const { forms, draft, disabled, edit } = fields;
  const sources: TokenBy[] = forms.app === null ? ['file', 'command'] : ['file', 'command', 'app'];
  return (
    <Stack gap="xs">
      <NativeSelect
        label={label}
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
