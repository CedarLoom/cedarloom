// The command notify provider: with notify.command in the user config, that program gets each notice as one JSON line on stdin,
// the Notice of @cedarloom/contracts/notify, so a tool such as Apprise or curl reaches any service with no code per service.
import { execFile } from 'node:child_process';
import { isNotifyCommand } from '@cedarloom/config/config';
import { watcherEnv } from '@cedarloom/shared/child';
import type { NotifyProvider } from '@cedarloom/contracts/notify';
import { userNotify } from './url.mts';

const WHAT = 'command notification';

export const command: NotifyProvider = {
  name: 'command',
  send: async (notice, userFile, log) => {
    let failed: string | null = null;
    const fail = (why: string) => { failed = why; log(`${WHAT} not sent: ${why}`, 'warn'); };
    const argv = userNotify(userFile, 'command', WHAT, log);
    if (argv === undefined) return [];
    if (!isNotifyCommand(argv)) { fail('notify.command is no list with the absolute path of the program first, as the config needs'); return [{ to: 'command', failed }]; }
    const [file, ...args] = argv;
    await new Promise<void>((done) => {
      // The failure names its exit, signal or error code only: the command's message and output may quote its arguments, a webhook's secret.
      const child = execFile(file!, args, { env: watcherEnv(), timeout: 30_000, killSignal: 'SIGKILL', windowsHide: true }, (e) => {
        if (e) {
          const { code, killed, signal } = e as { code?: number | string; killed?: boolean; signal?: string | null };
          fail(killed ? 'no exit within 30 seconds' : typeof code === 'number' ? `exit ${code}` : signal ? `signal ${signal}` : String(code ?? 'not started'));
        }
        done();
      });
      // A command that exits without reading its stdin closes the pipe: its exit, not the write, decides.
      child.stdin?.on('error', () => {});
      child.stdin?.end(`${JSON.stringify(notice)}\n`);
    });
    return [{ to: 'command', failed }];
  },
};
