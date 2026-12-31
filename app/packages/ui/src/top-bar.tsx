import './top-bar.css';
import type { SetupChecks, WatcherRuns } from '@cedarloom/core';
import { Stack, Text, VisuallyHidden } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Play, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { AgentsAtOnce, FreeButton } from './free-now.tsx';
import { FullBanner } from './full-banner.tsx';
import { detectOs } from './github-page.ts';
import { checkKind, checkName } from './check-name.ts';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { ThemeButton } from './theme-switch.tsx';
import { KeyTip, TopChip } from './top-chip.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { TONE, type WatcherLight } from './watcher-light.ts';
import { hostOf, useStopping, useWatcherLight, watcherWord } from './use-watcher.ts';
import { relativeText, useNow } from './when.tsx';
import { accepted, useRequest } from './request.ts';
import { Ways } from './ways.tsx';

// The overview and the watcher's runs change with its poll, at least a minute apart.
const REFRESH_MS = 60_000;

type Check = SetupChecks['checks'][number];

// The lights under which the watcher runs, so its tasks and polls say what it does.
const LIVE = new Set<WatcherLight>(['running', 'starting', 'failing', 'stale']);

// When the watcher last looked for work, or that it does now; null before its first poll.
const lookedLine = (light: WatcherLight, { began, polled }: WatcherRuns, now: number): string | null => {
  if (light === 'stale') return text('ui.top.overdue');
  if (began !== null || light === 'starting') return text('ui.top.looking');
  return polled === null ? null : text('ui.top.looked', { when: relativeText(Date.parse(polled), now) });
};

// What a live watcher does: its tasks, why the waiting ones wait, and when it last looked for work.
const liveLines = (light: WatcherLight, runs: WatcherRuns, now: number): string[] => {
  const { workers, room } = hostOf(runs) ?? { workers: 0 };
  const waiting = runs.waiting ?? 0;
  const full = waiting > 0 && room != null && room.limit <= workers;
  const looked = lookedLine(light, runs, now);
  return [
    text('ui.top.now', { workers, waiting }),
    ...(full ? [text('ui.top.why', { limitedBy: room.limitedBy })] : []),
    ...(looked === null ? [] : [looked]),
  ];
};

// The chip's tooltip, at most four short lines: what the watcher does or why it does not, and the first thing to fix.
const watcherLines = (
  light: WatcherLight,
  { runs, failed, fixes, now }: { runs: WatcherRuns | null; failed: string | null; fixes: Check[]; now: number },
): string[] => {
  const [first] = fixes;
  return [
    ...(runs !== null && LIVE.has(light) ? liveLines(light, runs, now) : [text('ui.top.what', { light })]),
    ...(failed === null && first !== undefined
      ? [text('ui.top.fix', { name: checkName(checkKind(first.id)), more: fixes.length - 1 })]
      : []),
    ...(failed === null ? [] : [failed]),
  ];
};

/** Starts the watcher and reads its runs again; the refusal of a start that failed. */
export const useStart = (client: Api): { sending: boolean; failed: string | null; start: () => void } => {
  const queries = useQueryClient();
  const starting = useRequest(async () => {
    const done = await client.POST('/api/fix', { body: { kind: 'watcher-start' } });
    await queries.invalidateQueries({ queryKey: ['runs'] });
    return accepted(done).output;
  });
  return { sending: starting.sending, failed: starting.error, start: () => void starting.send() };
};

// The lights of a watcher that does not run, which Start starts.
const STARTABLE = new Set<WatcherLight | null>(['unstarted', 'stopped', 'crashed']);

/**
 * The watcher's light as a chip, with a Start button while it does not run, in a slot of fixed width so no state
 * moves what follows; it links to Health, which holds the details. A live line says each new state, politely.
 */
const WatcherHint = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const { answered } = useAnswer(['runs'], () => client.GET('/api/watcher/runs'), REFRESH_MS);
  const runs = dataOf(answered);
  const fixes = useStopping();
  const now = useNow();
  const read = useWatcherLight(watched, now);
  const { sending, failed, start } = useStart(client);
  const light = sending ? 'starting' : read;
  const said = light === null ? '' : watcherWord(light, runs);
  const lines = light === null ? [] : watcherLines(light, { runs, failed, fixes, now });
  return (
    <div className="top-watcher">
      {light !== null && (
        <TopChip
          tone={TONE[light]}
          mark={<span className="top-dot" aria-hidden />}
          label={said}
          tip={
            <Stack gap={2}>
              {lines.map((line) => (
                <Text key={line} size="xs">
                  {line}
                </Text>
              ))}
            </Stack>
          }
          link={{ to: '/health' }}
        >
          <VisuallyHidden>{lines.join('. ')}</VisuallyHidden>
        </TopChip>
      )}
      {/* It stays while the start is sent, so a failed one leaves the focus on it. */}
      {(sending || STARTABLE.has(read)) && (
        <button
          type="button"
          className="top-start"
          aria-label={text('ui.fix.cli', { label: 'start' })}
          aria-disabled={sending}
          onClick={sending ? undefined : start}
        >
          <Play size={12} aria-hidden />
          <span className="top-label">{text('ui.top.start')}</span>
        </button>
      )}
      <VisuallyHidden aria-live="polite">{failed === null ? said : `${said}. ${failed}`}</VisuallyHidden>
    </div>
  );
};

/**
 * The bar above every view: the watcher's state, full autonomy, "Free now", command palette trigger, what waits and the
 * theme button.
 * On a phone the menu button stands first, in `menu`. Else empty until the session opens, so its box is there from the
 * first paint.
 */
export const TopBar = ({
  client,
  watched,
  menu,
  paletteOpen,
  onOpenPalette,
}: {
  client: Api | null;
  watched: WatchedRepos;
  menu: (node: HTMLElement | null) => void;
  paletteOpen: boolean;
  onOpenPalette: () => void;
}): ReactNode => (
  <section className="top-bar" aria-label={text('ui.top')}>
    <span className="top-menu" ref={menu} />
    {client !== null && (
      <>
        <WatcherHint client={client} watched={watched} />
        <AgentsAtOnce client={client} />
        <FullBanner client={client} />
        <FreeButton client={client} watched={watched} />
        <KeyTip
          name={text('ui.palette.trigger')}
          keys={text('ui.palette.shortcut', { os: detectOs() === 'macOS' ? 'mac' : 'other' })}
        >
          <button
            type="button"
            className="top-palette"
            aria-haspopup="dialog"
            aria-expanded={paletteOpen}
            onClick={onOpenPalette}
          >
            <Search size={15} aria-hidden />
            <span className="top-label">{text('ui.palette.trigger')}</span>
          </button>
        </KeyTip>
        <Ways client={client} />
        <ThemeButton />
      </>
    )}
  </section>
);
