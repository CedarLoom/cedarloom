import { OwnRuleText, type RuleTexts as Read } from '@cedarloom/core';
import { Anchor, Button, Code, Group, Stack, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';
import { settingAt } from './settings-topics.ts';
import { Meter } from './usage-lines.tsx';

type RuleText = Read['texts'][number];
type TextProps = { client: Api; clone: string | undefined; limit: number; one: RuleText };

// Opens the own text `name` in the program this machine opens its file with.
const OpenText = ({ client, clone, name }: Pick<TextProps, 'client' | 'clone'> & OwnRuleText): ReactNode => {
  const { sending, error, data, send } = useRequest(async () =>
    accepted(await client.POST('/api/rule-texts/open', { params: { query: cloneQuery(clone) }, body: { name } })),
  );
  return (
    <Group gap="sm">
      <Button size="xs" variant="default" loading={sending} onClick={() => void send()}>
        {text('ui.rule-texts.open')}
      </Button>
      <Text size="xs" c={error === null ? 'dimmed' : 'var(--cl-danger-text)'} aria-live="polite">
        {error ?? (data === undefined ? '' : text('ui.rule-texts.opened'))}
      </Text>
    </Group>
  );
};

const OneText = ({ client, clone, limit, one: { name, file, bytes, error, text: shown } }: TextProps): ReactNode => {
  const title = text('ui.rule-texts.name', { name });
  const size = bytes === null ? null : text('ui.rule-texts.size', { bytes, limit });
  const own = OwnRuleText.safeParse({ name }).data;
  return (
    <Stack gap={4}>
      <Group gap="sm">
        <Title order={4} size="h6">
          {title}
        </Title>
        {bytes !== null && size !== null && (
          <>
            <Meter reading={{ used: bytes, cap: limit, label: title, value: size }} />
            <Text size="xs" c="dimmed">
              {size}
            </Text>
          </>
        )}
      </Group>
      <Code className="guards-code">{file}</Code>
      {error !== null && (
        <Text size="sm" c="var(--cl-danger-text)">
          {text('ui.rule-texts.left-out', { error })}
        </Text>
      )}
      {own !== undefined && bytes !== null && <OpenText client={client} clone={clone} name={own.name} />}
      {shown !== null && (
        <details>
          <summary>{text('ui.rule-texts.preview')}</summary>
          <Code block className="guards-code rule-text" tabIndex={0}>
            {shown}
          </Code>
        </details>
      )}
    </Stack>
  );
};

/** The texts CedarLoom adds to each session, in the clone of `clone` or anywhere without one: their files, size and content, read only. */
export const RuleTexts = ({ client, clone }: { client: Api; clone: string | undefined }): ReactNode => (
  <Stack component="section" gap="sm" aria-label={text('ui.rule-texts')}>
    <Title order={3} size="h5">
      {text('ui.rule-texts')}
    </Title>
    <Text size="sm">
      {text('ui.rule-texts.about')}{' '}
      <Anchor size="sm" renderRoot={(props) => <Link {...settingAt('rules.extra')} {...props} />}>
        {text('ui.rule-texts.setting')}
      </Anchor>
    </Text>
    <Load
      queryKey={['guard', 'rule-texts', clone ?? null]}
      request={() => client.GET('/api/rule-texts', { params: { query: cloneQuery(clone) } })}
    >
      {({ limit, texts }) =>
        texts.map((one) => <OneText key={one.name} client={client} clone={clone} limit={limit} one={one} />)
      }
    </Load>
  </Stack>
);
