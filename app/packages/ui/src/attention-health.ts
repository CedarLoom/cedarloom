import type { Finding } from '@cedarloom/core';
import { text } from './message.ts';

/** A health check in plain words: its title, then what it means with its reading; a check this app does not know goes by its name. */
export const healthText = ({ params }: Finding): { title: string; detail: string } => {
  const check = String(params['check']);
  // The checks of a repository name it after a colon, as branch-red:acme/app.
  const [id = '', repo = ''] = check.split(':');
  const key = id.replaceAll('-', '_');
  const [value, threshold] = [String(params['value']), String(params['threshold'])];
  return {
    title: text('ui.attention.health-title', { key, check, repo }),
    detail: text('ui.attention.health-detail', { key, value, threshold }).trim(),
  };
};
