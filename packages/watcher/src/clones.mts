// Prints each watched repository with the clone the watcher works in (common.mts watchedClones) as JSON, [{ "repo", "clone" }], for an
// extension command that takes repos: packages/extensions/src/run.mts runs it as a child process, never by import. A failure prints its reason on
// stderr and exits 1.
// Usage: node clones.mts
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { help } from '@cedarloom/shared/help';
import { message, watchedClones } from './common.mts';

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    console.log(JSON.stringify(watchedClones()));
  } catch (e) {
    console.error(message(e));
    process.exit(1);
  }
}
