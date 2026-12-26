// What the owner's GitHub App may do and where it is installed, for cedarloom setup and doctor: read from GitHub with the App's own key,
// which stays in this process.
// Usage: node app-check.mts < asked.json
// asked.json: { "repos": ["<owner/repo>", ...], "app": { "client", "key" } }, app in the form of the user config's
// workers.tokens.github.app, which counts without it.
// Prints { "login", "permissions", "repos": { "<owner/repo>": { "permissions", "all" } | null } }: all, whether the installation covers every
// repository of the account; null, not installed there. Exit 0; 1 with the reason on stderr; 2 a usage error.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GithubApp } from '@cedarloom/contracts/session';
import { help } from '@cedarloom/shared/help';
import { appRights, configuredApp } from './credentials.mts';

function main() {
  type Asked = { repos?: unknown; app?: GithubApp } | null;
  const asked = ((): Asked => { try { return JSON.parse(readFileSync(0, 'utf8')) as Asked; } catch { return null; } })();
  if (!asked || !Array.isArray(asked.repos)) {
    console.error('usage: node app-check.mts < asked.json, { "repos": [...], "app": {...} }');
    return 2;
  }
  try {
    const app = asked.app ?? configuredApp();
    if (!app) throw new Error('workers.tokens.github names no GitHub App');
    console.log(JSON.stringify(appRights(app, asked.repos as string[])));
    return 0;
  } catch (e) {
    console.error((e as Error).message.split('\n')[0]);
    return 1;
  }
}
if (realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) process.exitCode = main();
