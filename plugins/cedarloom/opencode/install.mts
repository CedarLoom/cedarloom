// Installs or refreshes CedarLoom's review agents for OpenCode: copies agents/*.md beside this script into OpenCode's global agents
// folder (https://opencode.ai/docs/agents), creating it. Each file replaces its older copy by name; other files there stay.
// Usage: node install.mts
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configHome } from '@cedarloom/config/config';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';

const source = fileURLToPath(new URL('agents/', import.meta.url));
// OpenCode's docs name ~/.config/opencode and no variable; its folders are the XDG defaults, so $XDG_CONFIG_HOME moves it, as for the CLI.
const target = join(configHome(process.env), 'opencode', 'agents');
mkdirSync(target, { recursive: true });
const names = readdirSync(source).filter((name) => name.endsWith('.md'));
for (const name of names) {
  // OpenCode never loads half a file.
  writeFileAtomic(join(target, name), readFileSync(join(source, name)), { mode: 0o644 });
}
console.log(`${names.length} agents installed in ${target}`);
