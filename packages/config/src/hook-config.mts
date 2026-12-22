import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { loadRiskClasses } from '@cedarloom/shared/skills';

// The working rules the working rules hook adds and the config loader names.
export const RULES = join(PLUGIN, 'instructions/global.md');
// Their section Write for the reader, the plugin's output style in Claude Code, which the hook adds where no setting selects that style.
export const STYLE = join(PLUGIN, 'instructions/style.md');
// Write for the reader as the hook adds it: the style without its front matter.
export const styleBody = () => readFileSync(STYLE, 'utf8').replace(/^---\n[\s\S]*?\n---\n+/, '');

// Replaces ## Classify the risk in global.md with the canonical classes and escalation rules from @cedarloom/skills when installed.
export function withSharedRiskClasses(rules: string): string {
  const shared = loadRiskClasses();
  if (!shared) return rules;
  const trimmed = shared.text.replace(/^# .*\r?\n+/, '').split(/^## Care by class\b/m)[0]?.trim();
  if (!trimmed) return rules;
  const body = trimmed.replace(/^## /gm, '### ');
  return rules.replace(/^## Classify the risk\r?\n[\s\S]*?(?=\r?\n## )/m, () => `## Classify the risk\n\n${body}\n`);
}

// The config a hook reads first, loaded inside its error handling: hook-settings.mts is imported here, not at the hook's start, so a module
// that fails to load is caught like a config that cannot be resolved. Either gives a warning, and the hook runs on its defaults; a
// module that loaded comes back with it, for what it reads alone.
export async function hookConfig(hook: string, project = '.', env: NodeJS.ProcessEnv = process.env, quiet = false) {
  let reason: string;
  let config: typeof import('./hook-settings.mts') | undefined;
  try {
    config = await import('./hook-settings.mts');
    const settings = config.hookSettings(project, env);
    if (settings.error === undefined) return { config, settings };
    reason = settings.error;
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  // warning, with the error, is for the user (systemMessage) and stderr; notice, a fixed line, is for the model.
  const warning = `cedarloom: the ${hook} hook could not load its config: ${reason.split('\n')[0]}`;
  if (!quiet) process.stderr.write(`${warning}\n`);
  return { warning, notice: `CedarLoom: the ${hook} hook could not load its config and ran on its defaults; its warning names the error.`, config };
}
