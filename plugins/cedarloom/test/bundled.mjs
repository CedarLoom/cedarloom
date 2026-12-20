import { mkdirSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// A copy of the plugin folder gets the bundled packages where an installed plugin has them, in its node_modules.
export function linkBundled(plugin) {
  mkdirSync(join(plugin, 'node_modules'), { recursive: true });
  symlinkSync(dirname(createRequire(import.meta.url).resolve('yaml/package.json')), join(plugin, 'node_modules', 'yaml'));
}
