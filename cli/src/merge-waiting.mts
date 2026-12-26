// The one sentence on a repository whose merge is on while every merge there waits for the owner, for doctor and merge on.
import { escaped } from '@cedarloom/shared/child';
import type { Resolved } from './plugin.mts';

// The merge row asks already at low risk, so it asks at every risk.
export const mergeWaits = (config: Pick<Resolved, 'merge' | 'answers'>) => config.merge && config.answers['merge']?.['low'] === 'ask';
export const mergeWaitsText = (repos: string[]) => escaped(`merge is on for ${repos.join(', ')}, but every merge there waits for you. To let the watcher merge up to medium risk: cedarloom config set autonomy.actions.merge '{"low":"notify","medium":"notify","high":"ask","critical":"ask"}'`);
