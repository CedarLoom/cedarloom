import { spawn } from 'node:child_process';

// How long the opener may take to fail before it counts as started: some keep running while the page is open.
const SETTLE_MS = 3000;

export interface Opener {
  readonly command: string;
  readonly args: readonly string[];
}

/** The system's opener for a URL: open on macOS, xdg-open elsewhere. */
export function opener(platform: NodeJS.Platform, url: string): Opener {
  // shortcut: Windows is untested and gets xdg-open too, which fails there with its message; add start once someone runs it.
  return { command: platform === 'darwin' ? 'open' : 'xdg-open', args: [url] };
}

/**
 * Runs the opener in a process group of its own, so CedarLoom ending this one leaves the page open. It fails when the opener
 * cannot start or exits non-zero within a few seconds, as xdg-open does without a display.
 */
export function openFile({ command, args }: Opener, settleMs = SETTLE_MS): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', shell: false });
    const timer = setTimeout(() => {
      child.unref();
      resolve();
    }, settleMs);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`${command} did not start: ${error.message}`));
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${command} failed (${signal ?? `exit ${String(code)}`})`));
    });
  });
}
