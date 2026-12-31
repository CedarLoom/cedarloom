// Runs the named browser tests of a red CI in Chromium on a fresh build, one run at a time on this computer (docs/agents/ui-tests.md).
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { requireProgram, withLock } from '@cedarloom/shared/lock';
import { stateFolder } from '@cedarloom/shared/state';

const WAIT_MS = 10 * 60_000;
const tests = process.argv.slice(2).filter((arg) => arg !== '--');
// Each with its line: a bare file or a word would run a whole spec or the whole suite.
if (tests.length === 0 || !tests.every((t) => /^e2e\/[\w-]+\.spec\.ts:\d+(:\d+)?$/.test(t))) {
  console.error('Usage: pnpm run e2e:failed e2e/<name>.spec.ts:<line>...');
  process.exit(2);
}

let locked = false;
try {
  mkdirSync(stateFolder(), { recursive: true });
  withLock(
    join(stateFolder(), 'e2e-failed.lock'),
    () => {
      locked = true;
      const pnpm = requireProgram('pnpm');
      const run = (...args: string[]) =>
        execFileSync(pnpm, args, { cwd: join(import.meta.dirname, '..'), stdio: 'inherit' });
      run('run', 'build');
      run('--filter', '@cedarloom/ui', 'exec', 'playwright', 'test', '--project=chromium', ...tests);
    },
    WAIT_MS,
  );
} catch (error) {
  if (!locked) console.error('e2e:failed did not run:', error);
  // A failed build or test has printed why.
  else if (!(error instanceof Error && 'status' in error)) console.error(error);
  process.exit(1);
}
