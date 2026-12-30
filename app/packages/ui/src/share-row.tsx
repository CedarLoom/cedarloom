import type { SharedFile } from '@cedarloom/core';
import { Anchor, Text } from '@mantine/core';
import { createContext, type ReactNode, use, useState } from 'react';
import { focused } from './load.tsx';
import { text } from './message.ts';
import { Refused, useRequest } from './request.ts';
import { type Carried, RefusedLine, SavedLine, useCarry, useLastChange } from './said.tsx';
import { SettingQuestion, short } from './setting-question.tsx';
import { inFile } from './setting-rows.ts';
import {
  barOfAll,
  isShared,
  ownAt,
  share,
  type ShareConfig,
  type SharedChange,
  type ShareItem,
  type ShareRead,
  type Standing,
  standingOf,
  takeBack,
} from './share.ts';
import { forgetShared, keepShared } from './shared-keys.ts';

/** The project whose settings a page shares through its cedarloom.json. */
export interface Sharing {
  repo: string;
  /** Whether the project has a local copy, whose cedarloom.json can be written. */
  hasClone: boolean;
  from: ShareRead;
  /** What is committed and merged of the file, null while it is not read. */
  git: SharedFile | null;
  config: ShareConfig;
}

/** Null on the page of all projects or an organization, whose settings no cedarloom.json holds. */
export const ShareContext = createContext<Sharing | null>(null);

/** Where the settings `keys` of a row of a project stand. */
export const useStanding = (keys: readonly string[]): Standing => {
  const sharing = use(ShareContext);
  return sharing === null ? 'none' : standingOf(sharing.from, keys, sharing.git);
};

/** Whether both the user and cedarloom.json set `key` to the same, so either reads as set here. */
export const useIsShared = (key: string | null): boolean => {
  const sharing = use(ShareContext);
  return sharing !== null && key !== null && isShared(sharing.from, key);
};

interface ShareProps {
  /** What the question calls the setting, and its value in words. */
  name: string;
  value: string;
  items: readonly ShareItem[];
}

// Writes the user's own values into the file, or takes that back, and keeps the last change made for its Undo.
const useShare = ({ repo, config }: Sharing, { name, items }: Omit<ShareProps, 'value'>) => {
  const { isLast, mark } = useLastChange();
  const [last, setLast] = useState<{
    change: SharedChange;
    state: 'made' | 'undone' | 'partial';
    count: number;
  } | null>(null);
  const undo = async (change: SharedChange): Promise<string | null> => {
    const refused = await takeBack(config, change);
    if (refused === null) forgetShared(repo, change.own);
    return refused;
  };
  const carriedOf = (change: SharedChange, state: 'made' | 'partial'): Carried => ({
    name,
    words: `${name}: ${text(state === 'made' ? 'ui.share.done' : 'ui.share.partial')}`,
    undo: { run: () => undo(change), ask: null },
  });
  const carry = useCarry(
    last !== null && isLast && last.state !== 'undone' ? carriedOf(last.change, last.state) : null,
  );
  const ended = (change: SharedChange, state: 'made' | 'undone' | 'partial'): void => {
    mark({ path: inFile(items[0]?.key ?? ''), scope: 'project' });
    setLast((now) => ({ change, state, count: (now?.count ?? 0) + 1 }));
  };
  // `left` is what of a share still stands in the file, so its Undo stays.
  const refuse = (why: string, left: SharedChange | null): Refused => {
    const again = left === null ? null : { run: () => undo(left), ask: null };
    carry({ name, words: `${name}: ${why}`, failed: true, undo: again });
    return new Refused(why);
  };
  const back = async (change: SharedChange): Promise<void> => {
    const refused = await undo(change);
    if (refused !== null) throw refuse(refused, change);
    ended(change, 'undone');
  };
  const write = async (): Promise<void> => {
    // What a refused share left goes first, or the next one's Undo would keep it.
    if (last?.state === 'partial') await back(last.change);
    const answer = await share(config, items);
    if ('refused' in answer) {
      if (answer.left !== null) ended(answer.left, 'partial');
      throw refuse(answer.refused, answer.left);
    }
    keepShared(repo, answer.made.own);
    carry(carriedOf(answer.made, 'made'));
    ended(answer.made, 'made');
  };
  const request = useRequest((over: SharedChange | null) => (over === null ? write() : back(over)));
  return { request, last: isLast ? last : null };
};

const SAID = { made: 'ui.share.done', undone: 'ui.settings.undone-here', partial: 'ui.share.partial' } as const;

const Said = ({ name, request, last }: { name: string } & ReturnType<typeof useShare>): ReactNode => {
  if (request.sending) return null;
  return (
    <>
      {last !== null && (
        <SavedLine
          key={last.count}
          name={name}
          undo={last.state === 'undone' ? null : () => void request.send(last.change)}
          focus={request.error === null}
        >
          {text(SAID[last.state])}
        </SavedLine>
      )}
      {request.error !== null && <RefusedLine message={request.error} focus />}
    </>
  );
};

const Question = ({
  name,
  value,
  repo,
  confirm,
  keep,
}: Omit<ShareProps, 'items'> & { repo: string; confirm: () => void; keep: () => void }): ReactNode => (
  <SettingQuestion
    title={text('ui.share.title', { name, known: String(short(value) !== ''), value })}
    about={text('ui.share.about', { repo })}
    critical={false}
    confirmLabel={text('ui.share.confirm')}
    keepLabel={text('ui.share.keep')}
    confirm={confirm}
    keep={keep}
  />
);

// The button, or why there is none; nothing where the file holds the value already.
const Way = ({
  sharing: { from, hasClone },
  name,
  items,
  disabled,
  isCancelled,
  ask,
}: Omit<ShareProps, 'value'> & {
  sharing: Sharing;
  disabled: boolean;
  /** Whether the question was, so the button takes the focus back. */
  isCancelled: boolean;
  ask: () => void;
}): ReactNode => {
  const bar = barOfAll(from, items);
  if (bar !== null)
    return (
      <Text size="xs" c="dimmed" component="span">
        {text('ui.share.barred', { bar })}
      </Text>
    );
  return (
    <Anchor
      ref={isCancelled ? focused : undefined}
      component="button"
      type="button"
      size="xs"
      // As the link back: a 24 px target that keeps the row's height.
      py={4}
      my={-4}
      ta="inherit"
      // Without a copy it is no way to anything, so it does not look like one.
      {...(!hasClone && { c: 'dimmed', underline: 'never' })}
      aria-label={hasClone ? text('ui.share.label', { name }) : undefined}
      disabled={!hasClone || disabled}
      onClick={ask}
    >
      {text('ui.share.button', { copy: String(hasClone) })}
    </Anchor>
  );
};

const ShareSlot = ({ sharing, ...props }: ShareProps & { sharing: Sharing }): ReactNode => {
  const { name, value, items } = props;
  const { repo, from } = sharing;
  const { request, last } = useShare(sharing, props);
  const [asks, setAsks] = useState<'no' | 'yes' | 'cancelled'>('no');
  const isOpen = items.some(({ key }) => ownAt(from, key) !== undefined && !isShared(from, key));
  const isAsking = isOpen && asks === 'yes' && barOfAll(from, items) === null;
  const ask = (): void => {
    request.reset();
    setAsks('yes');
  };
  const confirm = (): void => {
    setAsks('no');
    void request.send(null);
  };
  return (
    <div className="setting-line-share">
      {isOpen && (
        <Way
          sharing={sharing}
          name={name}
          items={items}
          disabled={isAsking || request.sending}
          isCancelled={asks === 'cancelled'}
          ask={ask}
        />
      )}
      {isAsking ? (
        <Question name={name} value={value} repo={repo} confirm={confirm} keep={() => setAsks('cancelled')} />
      ) : (
        <Said name={name} request={request} last={last} />
      )}
    </div>
  );
};

/** What writes the user's own value of a project's row into cedarloom.json after a question, or why it cannot; its room alone where there is nothing to share, and nothing outside a project. */
export const Share = (props: ShareProps): ReactNode => {
  const sharing = use(ShareContext);
  return sharing !== null && <ShareSlot {...props} sharing={sharing} />;
};
