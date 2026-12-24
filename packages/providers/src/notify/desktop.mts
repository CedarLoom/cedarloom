// The desktop notify provider: osascript on macOS, notify-send elsewhere, where installed; without one it shows nothing.
import { execFileSync } from 'node:child_process';
import { executable } from '@cedarloom/shared/git';
import { watcherEnv } from '@cedarloom/shared/child';
import type { NotifyProvider } from '@cedarloom/contracts/notify';
import { failure } from './url.mts';

export const desktop: NotifyProvider = {
  name: 'desktop',
  send: async ({ body }, _userFile, log) => {
    const mac = process.platform === 'darwin';
    const file = executable(mac ? 'osascript' : 'notify-send');
    if (!file) return [];
    const args = mac ? ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "CedarLoom"', '-e', 'end run', body] : ['CedarLoom', body];
    let failed: string | null = null;
    try {
      execFileSync(file, args, { encoding: 'utf8', env: watcherEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true });
    } catch (e) {
      failed = failure(e);
      log(`desktop notification not shown: ${failed}`, 'warn');
    }
    return [{ to: 'desktop', failed }];
  },
};
