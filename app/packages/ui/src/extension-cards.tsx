import { Anchor, Button, CopyButton, Group, Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import { Check, Copy, ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { Empty } from './listing.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { numberText } from './task-format.ts';

type Cards = Extract<components['schemas']['ExtensionViewData'], { kind: 'cards' }>['data'];
type Card = Cards['cards'][number];
type CardButton = NonNullable<Card['buttons']>[number];

/** The names of the view's actions the cards' buttons run, which the view then leaves out of its list of actions. */
export const cardActions = (data: Cards): Set<string> =>
  new Set(
    data.cards.flatMap(({ buttons }) =>
      (buttons ?? []).flatMap((button) => ('action' in button ? [button.action] : [])),
    ),
  );

// A button of a card: a link opens in a new tab, a copy keeps its width as it confirms, and an action asks before it runs unless it is granted.
const CardButtonOf = ({
  button,
  action,
}: {
  button: CardButton;
  action: (name: string, label: string) => ReactNode;
}) => {
  if ('url' in button)
    return (
      <Button
        component="a"
        href={button.url}
        target="_blank"
        rel="noreferrer"
        variant="default"
        size="xs"
        rightSection={<ExternalLink size={14} aria-hidden />}
      >
        {button.label}
      </Button>
    );
  if ('copy' in button)
    return (
      <CopyButton value={button.copy}>
        {({ copied, copy }) => (
          <Button
            variant="default"
            size="xs"
            onClick={copy}
            title={text('ui.copy', { copied })}
            leftSection={copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
          >
            {button.label}
          </Button>
        )}
      </CopyButton>
    );
  return action(button.action, button.label);
};

// A card's figures in a row.
const CardStats = ({ stats }: { stats: NonNullable<Card['stats']> }) => (
  <Group gap="lg" style={{ fontVariantNumeric: 'tabular-nums' }}>
    {stats.map(({ label, value }, index) => (
      <div key={index}>
        <Text size="xs" c="dimmed">
          {label}
        </Text>
        <Text fw={600}>{typeof value === 'number' ? numberText(value) : value}</Text>
      </div>
    ))}
  </Group>
);

// A card's items, each on its line, linked where it names a URL, its detail under it.
const CardItems = ({ items }: { items: NonNullable<Card['items']> }) => (
  <Stack component="ul" gap={6} m={0} p={0} style={{ listStyle: 'none' }}>
    {items.map(({ label, detail, url }, index) => (
      <li key={index}>
        {url === undefined ? (
          <Text size="sm">{label}</Text>
        ) : (
          <Anchor size="sm" href={url} target="_blank" rel="noreferrer">
            {label}
          </Anchor>
        )}
        {detail !== undefined && (
          <Text size="xs" c="dimmed">
            {detail}
          </Text>
        )}
      </li>
    ))}
  </Stack>
);

// One card: its title and detail, its figures in a row, its items each on a line, and its buttons at its foot.
const CardOf = ({ card, action }: { card: Card; action: (name: string, label: string) => ReactNode }) => (
  <Paper component="article" withBorder radius="md" p="md" aria-label={card.title}>
    <Stack gap="sm" h="100%">
      <div>
        <Text fw={600}>{card.title}</Text>
        {card.detail !== undefined && (
          <Text size="sm" c="dimmed">
            {card.detail}
          </Text>
        )}
      </div>
      {card.stats !== undefined && card.stats.length > 0 && <CardStats stats={card.stats} />}
      {card.items !== undefined && card.items.length > 0 && <CardItems items={card.items} />}
      {card.buttons !== undefined && card.buttons.length > 0 && (
        <Group gap="xs" mt="auto">
          {card.buttons.map((button, index) => (
            <CardButtonOf key={index} button={button} action={action} />
          ))}
        </Group>
      )}
    </Stack>
  </Paper>
);

/** The cards of a view, two to a row from a medium width on; `action` draws the button of a view action by its name. */
export const ExtensionCards = ({
  data,
  action,
}: {
  data: Cards;
  action: (name: string, label: string) => ReactNode;
}): ReactNode =>
  data.cards.length === 0 ? (
    <Empty>{text('ui.extension.empty')}</Empty>
  ) : (
    <SimpleGrid cols={{ base: 1, md: 2 }}>
      {data.cards.map((card, index) => (
        <CardOf key={index} card={card} action={action} />
      ))}
    </SimpleGrid>
  );
