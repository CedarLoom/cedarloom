// The owner-only paths this repository's cedarloom.json adds to the built-in list, as the watcher reads them for a pull request here.
import { readFileSync } from 'node:fs';

const { ownerPaths } = JSON.parse(readFileSync(new URL('../../../cedarloom.json', import.meta.url), 'utf8'));
export const REPO_BLOCKED = Object.values(ownerPaths).flatMap((kind) => kind.block);
