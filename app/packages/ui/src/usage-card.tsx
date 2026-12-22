import './usage-card.css';
import type { AccountUsage, UsageMeter } from '@cedarloom/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import { Resets, UsageBar } from './usage-lines.tsx';
import { usageText, useUsageShows } from './usage-shows.tsx';
import { room, type VendorUsage } from './vendor-usage.ts';

/** An agent as the usage chip and card show it: its state as text, and whether its accounts show in numbers. */
export interface ShownVendor extends VendorUsage {
  state: string;
  numbers: boolean;
}

/** The tone of an agent's state, as the chip and the card color it. */
export const USAGE_TONE = { ok: 'ok', near: 'warn', limited: 'bad' } as const;

// A window of an account: its short name, the meter with a tick at its line, its use, and when it resets.
const Window = ({ label, window, meter }: { label: string; window: 'fiveHour' | 'sevenDay'; meter: UsageMeter }) => (
  <div className="usage-window" data-over={meter.pct >= meter.line}>
    <span aria-hidden>{text('ui.usage.window', { window })}</span>
    <UsageBar label={label} meter={meter} />
    <span className="usage-window-pct" aria-hidden>
      {usageText(meter.pct, useUsageShows())}
    </span>
    <span className="usage-window-reset">
      <Resets at={meter.resetsAt} />
    </span>
  </div>
);

// An account: its number, Active on the one the agent runs on or At line once a window reached its line, and its windows.
const Account = ({ usage, active }: { usage: AccountUsage; active: boolean }): ReactNode => {
  const { agent, account, fiveHour, sevenDay } = usage;
  const limited = room(usage) <= 0;
  return (
    <li className="usage-account" data-limited={limited}>
      <span className="usage-account-name">
        {text('ui.usage.account', { account })}
        {(active || limited) && (
          <span className="usage-account-tag">{text('ui.usage.tag', { tag: limited ? 'limited' : 'active' })}</span>
        )}
      </span>
      {(['fiveHour', 'sevenDay'] as const).map((window) => (
        <Window
          key={window}
          label={text('ui.usage.meter', { agent, account, window })}
          window={window}
          meter={window === 'fiveHour' ? fiveHour : sevenDay}
        />
      ))}
    </li>
  );
};

/**
 * The usage tooltip: a section per agent in the report's order with its state, then, for agents shown in numbers, a row
 * per account, the most room first.
 */
export const UsageCard = ({ vendors }: { vendors: readonly ShownVendor[] }): ReactNode => (
  <div className="usage-sections">
    {vendors.map(({ agent, state, tone, numbers, best, accounts }) => (
      <section key={agent}>
        <div className="usage-vendor" data-tone={USAGE_TONE[tone]}>
          <span className="top-dot" aria-hidden />
          {state}
        </div>
        {numbers && (
          <ul className="usage-accounts">
            {accounts.map((usage) => (
              <Account key={usage.account} usage={usage} active={usage === best && tone !== 'limited'} />
            ))}
          </ul>
        )}
      </section>
    ))}
  </div>
);
