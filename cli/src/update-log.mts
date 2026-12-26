// What cedarloom update leaves in watcher.log: its terminal output is gone where nobody reads it.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateFolder, VERSION } from './plugin.mts';
import { printable } from './values.mts';

// One line of the update, at the level of the watcher's own start and end lines. A log that cannot be written stops no update.
export function trace(text: string) {
  try {
    const own = join(stateFolder(), 'watcher.json');
    if (existsSync(own) && JSON.parse(readFileSync(own, 'utf8')).level === 'off') return;
    appendFileSync(join(stateFolder(), 'watcher.log'), `${new Date().toISOString()} error update: ${text.split('\n').map((l) => printable(l).trim()).filter(Boolean).join('; ')}\n`);
  } catch { /* the terminal has it */ }
}

// Prints a warning or an error of the update and leaves it in the log.
export function complain(text: string) {
  console.error(text);
  trace(text);
}

// Leaves the begin of this run (what: the part of an update it does) and its exit status. A run that was killed has no exit line.
export function traced(what: string) {
  mkdirSync(stateFolder(), { recursive: true, mode: 0o700 });
  trace(`cedarloom ${VERSION} begins${what}`);
  process.on('exit', (code) => trace(`cedarloom ${VERSION} exits with status ${code}`));
}
