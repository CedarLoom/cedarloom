import './usage-card.css';
import type { AccountUsage, WindowUse } from '@cedarloom/core';
import type { ReactNode } from 'react';
import { accountText, noWindows, windowText } from './account-text.ts';
import { text } from './message.ts';
import { Resets, UsageBar } from './usage-lines.tsx';
import { usageText, useUsageShows } from './usage-shows.tsx';
import { room, type VendorUsage } from './vendor-usage.ts';
import { relativeText, useNow } from './when.tsx';

// From this age the watcher no longer counts a reading.
const STALE_MS = 15 * 60_000;

/** An agent as the usage chip and card show it, with its state as text. */
export interface ShownVendor extends VendorUsage {
  state: string;
}

/** The tone of an agent's state, as the chip and the card color it. */
export const USAGE_TONE = { ok: 'ok', near: 'warn', limited: 'bad', unknown: 'neutral' } as const;

// A window of an account: its short name, the meter with a tick at its line, its use, and when it resets.
const Window = ({ label, meter }: { label: string; meter: WindowUse }) => (
  <div className="usage-window" data-over={meter.pct >= meter.line}>
    <span aria-hidden>{text('ui.usage.window', { window: meter.window })}</span>
    <UsageBar label={label} meter={meter} />
    <span className="usage-window-pct" aria-hidden>
      {usageText(meter.pct, useUsageShows())}
    </span>
    <span className="usage-window-reset">
      <Resets at={meter.resetsAt} />
    </span>
  </div>
);

const tagOf = (usage: AccountUsage): 'limited' | 'off' | 'active' | null => {
  const left = room(usage);
  if (left !== null && left <= 0) return 'limited';
  if (usage.active) return 'active';
  return usage.disabled ? 'off' : null;
};

// An account: its number and model group, a tag (At line once a window reached its line, Active on the signed-in one,
// Off where it is switched off), then its windows, or why it has none, its single models' use and the age of an old reading.
const Account = ({ usage }: { usage: AccountUsage }): ReactNode => {
  const { agent, account, group, windows, models, readAt } = usage;
  const tag = tagOf(usage);
  const shows = useUsageShows();
  const now = useNow();
  return (
    <li className="usage-account" data-limited={tag === 'limited'}>
      <span className="usage-account-name">
        {text('ui.usage.account', { account })}
        {group !== null && <span className="usage-account-group">{group}</span>}
        {tag !== null && <span className="usage-account-tag">{text('ui.usage.tag', { tag })}</span>}
      </span>
      {windows.map((meter) => (
        <Window
          key={meter.window}
          label={text('ui.usage.meter', { agent, account: accountText(usage), window: meter.window })}
          meter={meter}
        />
      ))}
      {models.map(({ name, windows: own }) => (
        <span key={name} className="usage-account-none">
          {[name, ...own.map((use) => windowText(use, shows))].join(' · ')}
        </span>
      ))}
      {readAt !== null && now - Date.parse(readAt) > STALE_MS && (
        <span className="usage-account-none">
          {text('ui.usage.read', { when: relativeText(Date.parse(readAt), now) })}
        </span>
      )}
      {windows.length === 0 && <span className="usage-account-none">{noWindows(usage)}</span>}
    </li>
  );
};

/**
 * The usage tooltip: a section per agent in the report's order with its state, then a row per account, or per model group
 * of one, the most room first. It scrolls inside itself.
 */
export const UsageCard = ({ vendors }: { vendors: readonly ShownVendor[] }): ReactNode => (
  <div className="usage-sections" role="group" aria-label={text('ui.usage.title')} tabIndex={0}>
    {vendors.map(({ agent, state, tone, accounts, why }) => (
      <section key={agent}>
        <div className="usage-vendor" data-tone={USAGE_TONE[tone]}>
          <span className="top-dot" aria-hidden />
          {state}
        </div>
        {why !== null && <div className="usage-account-none">{why}</div>}
        <ul className="usage-accounts">
          {accounts.map((usage) => (
            <Account key={accountText(usage)} usage={usage} />
          ))}
        </ul>
      </section>
    ))}
  </div>
);
