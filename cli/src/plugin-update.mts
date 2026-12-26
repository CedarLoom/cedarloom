// How cedarloom update moves the plugin and the skills plugin of each host to a release.
import { type SpawnSyncOptions } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REPOSITORY } from '@cedarloom/hosts/host';
import { NPM_LIMITS } from './npm.mts';
import { claudeExtraMarketplaceFile, claudeHasKnownMarketplace, claudeInstall, claudeUserMarketplaceRef, copilotHome, installOf, MARKETPLACE, missingFile, PLUGIN, PLUGIN_AGENTS, type PluginAgent, scriptIn, SKILLS_PLUGIN, stateFolder } from './plugin.mts';
import { run } from './process.mts';
import { codexTables } from './skills-bundle.mts';
import { complain } from './update-log.mts';

// The release and its marketplace tag; step.next, the command that gets the user further should the update stop; run, a command of the
// host's CLI, which a failure names.
type Updating = { version: string; tag: string; step: { next?: string }; run: (args: string[], options: SpawnSyncOptions) => ReturnType<typeof run> };
type Args = { args: string[]; optional?: true };

function runAll(u: Updating, agent: PluginAgent, commands: Args[], at: SpawnSyncOptions = {}) {
  for (const { args, optional } of commands) {
    const out = u.run(args, { stdio: 'inherit', ...NPM_LIMITS, ...at });
    if (out.status !== 0 && !optional) throw new Error(`${PLUGIN_AGENTS[agent].program} ${args.join(' ')} failed`);
  }
}
// The marketplace earlier releases installed the skills plugin from. An update takes it out where it still is, with the plugin from it,
// once the skills of this release are in: both would offer the same commands. A failure leaves the old copy, which a warning names.
const OLD_SKILLS = 'cedarloom-skills';
function dropOldSkills(u: Updating, agent: PluginAgent, commands: string[][], at: SpawnSyncOptions = {}) {
  for (const args of commands) {
    if (u.run(args, { stdio: 'inherit', ...NPM_LIMITS, ...at }).status !== 0) complain(`warning: ${PLUGIN_AGENTS[agent].program} ${args.join(' ')} failed: the earlier skills plugin stays beside the new one until you run it`);
  }
}
// Returns the settings file that kept Claude Code at another version, if one did.
function updateClaude(u: Updating): string | undefined {
  let drifted: string | undefined;
  // When Claude Code managed or user settings declare a registered marketplace under extraKnownMarketplaces, `marketplace add`
  // from another source/ref is refused; refresh it in place with `marketplace update` instead. Run from a private 0700 folder
  // under stateFolder() (with any relative CLAUDE_CONFIG_DIR resolved first) so project settings in cwd or shared /tmp never
  // steer a user-scope update.
  const claudeCwd = mkdtempSync(join(stateFolder(), 'claude-update-'));
  chmodSync(claudeCwd, 0o700);
  const claudeEnv = process.env['CLAUDE_CONFIG_DIR']
    ? { ...process.env, CLAUDE_CONFIG_DIR: resolve(process.env['CLAUDE_CONFIG_DIR']) }
    : process.env;
  const claudeOpts = { cwd: claudeCwd, env: claudeEnv, stdio: 'inherit' as const, ...NPM_LIMITS };
  try {
    // The source the user settings declare the marketplace at, once moved to the release where they name an earlier one.
    const declaredAt = (): string | undefined => {
      // Settings that cannot be written, such as a link into a read-only folder, keep the ref: the marketplace then updates there.
      try { return claudeUserMarketplaceRef(MARKETPLACE, REPOSITORY, u.tag, /^plugin-v\d+\.\d+\.\d+$/); } catch (e) {
        complain(`warning: ${MARKETPLACE} not moved to ${u.tag}, the Claude Code user settings were not written: ${(e as Error).message}`);
        return undefined;
      }
    };
    // A cedarloom marketplace at a generated plugin-v<x.y.z> moves to this release; one that follows a branch such as the
    // README's #stable stays on it. One the user's settings declare at u.tag takes `marketplace add` at it like an undeclared one,
    // from the source as declared.
    const declared = declaredAt();
    const declaring = declared === undefined ? claudeExtraMarketplaceFile(MARKETPLACE) : undefined;
    const extraFile = declaring !== undefined && claudeHasKnownMarketplace(MARKETPLACE) ? declaring : undefined;
    const market = extraFile ? ['plugin', 'marketplace', 'update', MARKETPLACE] : ['plugin', 'marketplace', 'add', `${declared ?? REPOSITORY}#${u.tag}`];
    if (u.run(market, claudeOpts).status !== 0) throw new Error(`claude ${market.join(' ')} failed${declaring ? ` (declared under extraKnownMarketplaces in ${declaring})` : ''}`);
    // `plugin update` leaves an install at its own version as it is, so one that lacks a file is installed again. Its data
    // folder, which holds the away state of each session, stays.
    const own = installOf('claude');
    const lacks = own?.version === u.version ? missingFile(own.folder) : undefined;
    if (lacks) console.log(`${PLUGIN} ${u.version} in ${PLUGIN_AGENTS.claude.name} lacks ${lacks}: installing it again`);
    const claude = (args: string[]) => { if (u.run(args, claudeOpts).status !== 0) throw new Error(`claude ${args.join(' ')} failed`); };
    // A host the config names without an install takes one.
    if (lacks) claude(['plugin', 'uninstall', `${PLUGIN}@${MARKETPLACE}`, '--scope', 'user', '--keep-data']);
    claude(['plugin', lacks || own === undefined ? 'install' : 'update', `${PLUGIN}@${MARKETPLACE}`, '--scope', 'user']);
    const repaired = lacks ? installOf('claude') : undefined;
    const left = repaired && missingFile(repaired.folder);
    if (repaired && left) {
      u.step.next = `delete ${repaired.folder}, then cedarloom update`;
      throw new Error(`the plugin still lacks ${left} after its reinstall`);
    }
    const installedClaude = installOf('claude')?.version;
    if (extraFile && installedClaude && installedClaude !== u.version) {
      drifted = extraFile;
      complain(`warning: Claude Code installed ${installedClaude} instead of ${u.version} because extraKnownMarketplaces in ${extraFile} declares ${MARKETPLACE}`);
    }
    // A marketplace kept at another version may hold a release without the skills.
    if (!drifted) {
      claude(['plugin', claudeInstall(SKILLS_PLUGIN) ? 'update' : 'install', `${SKILLS_PLUGIN}@${MARKETPLACE}`, '--scope', 'user']);
      if (claudeHasKnownMarketplace(OLD_SKILLS)) dropOldSkills(u, 'claude', [['plugin', 'marketplace', 'remove', OLD_SKILLS]], claudeOpts);
    }
  } finally {
    rmSync(claudeCwd, { recursive: true, force: true });
  }
  return drifted;
}
function updateCodex(u: Updating) {
  runAll(u, 'codex', [
    { args: ['plugin', 'marketplace', 'remove', MARKETPLACE], optional: true },
    { args: ['plugin', 'marketplace', 'add', `${REPOSITORY}@${u.tag}`] },
    { args: ['plugin', 'add', `${PLUGIN}@${MARKETPLACE}`] },
  ]);
  // Before the skills steps, whose failure ends the update.
  hooksToTrust();
  runAll(u, 'codex', [{ args: ['plugin', 'add', `${SKILLS_PLUGIN}@${MARKETPLACE}`] }]);
  const id = `${SKILLS_PLUGIN}@${OLD_SKILLS}`, tables = codexTables();
  dropOldSkills(u, 'codex', [
    ...(tables.has(`plugins."${id}"`) ? [['plugin', 'remove', id]] : []),
    ...(tables.has(`marketplaces.${OLD_SKILLS}`) ? [['plugin', 'marketplace', 'remove', OLD_SKILLS]] : []),
  ]);
  return undefined;
}
// Codex trusts a plugin's hooks for the folder's files as they were; a call it refuses because they changed names no reason to the agent.
// Says nothing where the installed plugin's check gives no answer: doctor and config compare report that.
function hooksToTrust() {
  const folder = installOf('codex')?.folder;
  if (folder === undefined) return;
  const check = run(process.execPath, [scriptIn(folder, 'packages/hosts/src/agent/codex.mts')], { timeout: 30_000, killSignal: 'SIGKILL' });
  let trust: { trusted?: unknown; fix?: unknown } | null = null;
  try { trust = JSON.parse(check.stdout); } catch { /* no answer */ }
  if (trust?.trusted === false) complain(`warning: Codex does not run the plugin's hooks as they are now: ${String(trust.fix)}. Until then Codex can run shell commands and file edits without the guard, or refuse them with "PreToolUse hook failed".`);
}
// Antigravity has no update command: installing again replaces its copy of the same name, wherever that came from.
function updateAntigravity(u: Updating) {
  runAll(u, 'antigravity', ['antigravity', SKILLS_PLUGIN].map((folder) => ({ args: ['plugin', 'install', `https://github.com/${REPOSITORY}/tree/${u.tag}/plugins/${folder}`] })));
  return undefined;
}
// Copilot refuses to add a marketplace name it has registered, so the old one goes first; --force takes its plugins with it.
// A repository's settings can declare a marketplace of the same name, so it runs in a private folder, as Claude Code's update does.
function updateCopilot(u: Updating) {
  const cwd = mkdtempSync(join(stateFolder(), 'copilot-update-'));
  const at = { cwd, env: { ...process.env, COPILOT_HOME: resolve(copilotHome()) } };
  try {
    runAll(u, 'copilot', [
      { args: ['plugin', 'marketplace', 'remove', MARKETPLACE, '--force'], optional: true },
      { args: ['plugin', 'marketplace', 'add', `${REPOSITORY}#${u.tag}`] },
      { args: ['plugin', 'install', `${PLUGIN}@${MARKETPLACE}`] },
      { args: ['plugin', 'install', `${SKILLS_PLUGIN}@${MARKETPLACE}`] },
    ], at);
    if (existsSync(join(copilotHome(), 'installed-plugins', OLD_SKILLS))) dropOldSkills(u, 'copilot', [['plugin', 'marketplace', 'remove', OLD_SKILLS, '--force']], at);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
  return undefined;
}
export const UPDATES: Record<PluginAgent, (u: Updating) => string | undefined> = { claude: updateClaude, codex: updateCodex, antigravity: updateAntigravity, copilot: updateCopilot };
