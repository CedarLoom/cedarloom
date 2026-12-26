import type { AccountUsage } from '@cedarloom/core';
import { text } from './message.ts';

/** An account by its number, and the model group whose quota it is. */
export const accountText = ({ account, group }: AccountUsage): string =>
  group === null ? String(account) : `${String(account)} ${group}`;

/** Why an account shows no window: it pays per use, or gave no reading. */
export const noWindows = ({ kind, status }: AccountUsage): string =>
  text('ui.usage.no-windows', { why: kind === 'api-key' ? 'api_key' : status });
