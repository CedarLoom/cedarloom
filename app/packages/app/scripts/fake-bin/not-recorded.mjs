// What a fake does with a command it does not record: it lists the command in FAKE_BIN_MISSES, which fails the e2e run,
// says so on stderr and exits with `exitCode`.
import { appendFileSync } from 'node:fs';

export const notRecorded = (command, args, exitCode) => {
  const missed = `not recorded: ${[command, ...args].join(' ')}\n`;
  if (process.env.FAKE_BIN_MISSES) appendFileSync(process.env.FAKE_BIN_MISSES, missed);
  process.stderr.write(missed);
  process.exit(exitCode);
};
