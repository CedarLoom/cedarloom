// Installs or refreshes CedarLoom's review agents for OpenCode: copies agents/*.md beside this script into OpenCode's global agents
// folder (https://opencode.ai/docs/agents), creating it. Each file replaces its older copy by name; other files there stay.
// Usage: node install.mts
import { copyFileSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configHome } from '../skills/workflow/config.mts';

const source = fileURLToPath(new URL('agents/', import.meta.url));
// OpenCode's docs name ~/.config/opencode and no variable; its folders are the XDG defaults, so $XDG_CONFIG_HOME moves it, as for the CLI.
const target = join(configHome(process.env), 'opencode', 'agents');
mkdirSync(target, { recursive: true });
const names = readdirSync(source).filter((name) => name.endsWith('.md'));
for (const name of names) {
  // A new name and a rename, so OpenCode never loads half a file.
  const temp = join(target, `.${name}.${process.pid}.tmp`);
  copyFileSync(join(source, name), temp);
  renameSync(temp, join(target, name));
}
console.log(`${names.length} agents installed in ${target}`);
