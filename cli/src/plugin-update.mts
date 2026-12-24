// How cedarloom update moves the plugin and its skills bundle of each host to a release.
import { type SpawnSyncOptions } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REPOSITORY } from '@cedarloom/hosts/host';
import { NPM_LIMITS } from './npm.mts';
import { claudeExtraMarketplaceFile, claudeHasKnownMarketplace, claudeMarketplaceLocation, claudeUserMarketplaceRef, copilotHome, installedList, installOf, MARKETPLACE, missingFile, PLUGIN, PLUGIN_AGENTS, type PluginAgent, readSkillsPin, scriptIn, skillsTag, stateFolder } from './plugin.mts';
import { run } from './process.mts';
import { readJson } from './values.mts';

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
// Returns the settings file that kept Claude Code at another version, if one did.
function updateClaude(u: Updating): string | undefined {
  let drifted: string | undefined;
  // Refresh the cedarloom marketplace first so we can read the target tag's skills-version.json before updating cedarloom@cedarloom.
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
    // The ref of a marketplace the user settings declare: moved, then added at, when moves allows it.
    // The source the user settings declare market at, once moved to ref where moves allows it.
    const declaredAt = (market: string, repo: string, ref: string, moves?: RegExp): string | undefined => {
      // Settings that cannot be written, such as a link into a read-only folder, keep the ref: the marketplace then updates there.
      try { return claudeUserMarketplaceRef(market, repo, ref, moves); } catch (e) {
        console.error(`warning: ${market} not moved to ${ref}, the Claude Code user settings were not written: ${(e as Error).message}`);
        return undefined;
      }
    };
    const refreshMarket = (market: string, repo: string, ref: string, optionalWhenUnregisteredExtra?: true, moves?: RegExp) => {
      // A marketplace the user's settings declare at ref takes `marketplace add` at it like an undeclared one, from the source
      // as declared.
      const declared = declaredAt(market, repo, ref, moves);
      const extraFile = declared === undefined ? claudeExtraMarketplaceFile(market) : undefined;
      const useUpdate = extraFile !== undefined && claudeHasKnownMarketplace(market);
      const args = useUpdate ? ['plugin', 'marketplace', 'update', market] : ['plugin', 'marketplace', 'add', `${declared ?? repo}#${ref}`];
      const out = u.run(args, claudeOpts);
      if (out.status !== 0) {
        const note = extraFile ? ` (declared under extraKnownMarketplaces in ${extraFile})` : '';
        if (optionalWhenUnregisteredExtra && extraFile !== undefined && !useUpdate) {
          console.error(`warning: claude ${args.join(' ')} failed${note}; skipping optional ${market} refresh`);
          return undefined;
        }
        throw new Error(`claude ${args.join(' ')} failed${note}`);
      }
      return useUpdate ? extraFile : undefined;
    };
    // A cedarloom marketplace at a generated plugin-v<x.y.z> moves to this release; one that follows a branch such as the
    // README's #stable stays on it.
    const extraFile = refreshMarket(MARKETPLACE, REPOSITORY, u.tag, undefined, /^plugin-v\d+\.\d+\.\d+$/);
    const marketLoc = claudeMarketplaceLocation(MARKETPLACE);
    const targetPin = readSkillsPin(marketLoc ? join(marketLoc, 'plugins', 'claude-code') : installOf('claude')?.folder);
    // The skills marketplace moves to the release the plugin requires: one that follows another ref, such as the README's
    // #stable, serves skills releases outside the plugin's range, and Claude Code then refuses to load the plugin.
    const skillsExtraFile = refreshMarket(targetPin.marketplace, targetPin.repo, skillsTag(targetPin), true);
    // `plugin update` leaves an install at its own version as it is, so one that lacks a file is installed again. Its data
    // folder, which holds the away state of each session, stays.
    const own = installOf('claude');
    const lacks = own?.version === u.version ? missingFile(own.folder) : undefined;
    if (lacks) console.log(`${PLUGIN} ${u.version} in ${PLUGIN_AGENTS.claude.name} lacks ${lacks}: installing it again`);
    // A host the config names without an install takes one; its dependency, the skills bundle, comes with it.
    const cmds: { args: string[]; optional?: true }[] = [
      ...(lacks ? [{ args: ['plugin', 'uninstall', `${PLUGIN}@${MARKETPLACE}`, '--scope', 'user', '--keep-data'] }] : []),
      { args: ['plugin', lacks || own === undefined ? 'install' : 'update', `${PLUGIN}@${MARKETPLACE}`, '--scope', 'user'] },
      { args: ['plugin', 'update', `${targetPin.bundle}@${targetPin.marketplace}`, '--scope', 'user'], optional: true },
    ];
    for (const { args, optional } of cmds) {
      const out = u.run(args, claudeOpts);
      if (out.status !== 0 && !optional) throw new Error(`claude ${args.join(' ')} failed`);
    }
    const repaired = lacks ? installOf('claude') : undefined;
    const left = repaired && missingFile(repaired.folder);
    if (repaired && left) {
      u.step.next = `delete ${repaired.folder}, then cedarloom update`;
      throw new Error(`the plugin still lacks ${left} after its reinstall`);
    }
    const installedClaude = installOf('claude')?.version;
    if (extraFile && installedClaude && installedClaude !== u.version) {
      drifted = extraFile;
      console.error(`warning: Claude Code installed ${installedClaude} instead of ${u.version} because extraKnownMarketplaces in ${extraFile} declares ${MARKETPLACE}`);
    }
    if (skillsExtraFile) {
      const skillsRecords = (readJson(installedList()) as { plugins?: Record<string, ({ scope?: string; version?: string } | null)[]> } | undefined)?.plugins?.[`${targetPin.bundle}@${targetPin.marketplace}`];
      const installedSkills = skillsRecords?.find((i) => i?.scope === 'user')?.version;
      if (installedSkills && installedSkills !== targetPin.version) {
        console.error(`warning: Claude Code installed ${targetPin.bundle} ${installedSkills} instead of ${targetPin.version} because extraKnownMarketplaces in ${skillsExtraFile} declares ${targetPin.marketplace}`);
      }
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
  const pin = readSkillsPin(installOf('codex')?.folder);
  runAll(u, 'codex', [
    { args: ['plugin', 'marketplace', 'remove', pin.marketplace], optional: true },
    { args: ['plugin', 'marketplace', 'add', `${pin.repo}@${skillsTag(pin)}`] },
    { args: ['plugin', 'add', `${pin.bundle}@${pin.marketplace}`] },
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
  if (trust?.trusted === false) console.error(`warning: Codex does not run the plugin's hooks as they are now: ${String(trust.fix)}. Until then Codex can run shell commands and file edits without the guard, or refuse them with "PreToolUse hook failed".`);
}
// Antigravity has no update command: installing again replaces its copy.
function updateAntigravity(u: Updating) {
  runAll(u, 'antigravity', [{ args: ['plugin', 'install', `https://github.com/${REPOSITORY}/tree/${u.tag}/plugins/antigravity`] }]);
  const pin = readSkillsPin(installOf('antigravity')?.folder);
  runAll(u, 'antigravity', [{ args: ['plugin', 'install', `https://github.com/${pin.repo}/tree/${skillsTag(pin)}`] }]);
  return undefined;
}
// Copilot refuses to add a marketplace name it has registered, so the old one goes first; --force takes its plugin with it.
// A repository's settings can declare a marketplace of the same name, so it runs in a private folder, as Claude Code's update does.
function updateCopilot(u: Updating) {
  const cwd = mkdtempSync(join(stateFolder(), 'copilot-update-'));
  const at = { cwd, env: { ...process.env, COPILOT_HOME: resolve(copilotHome()) } };
  try {
    runAll(u, 'copilot', [
      { args: ['plugin', 'marketplace', 'remove', MARKETPLACE, '--force'], optional: true },
      { args: ['plugin', 'marketplace', 'add', `${REPOSITORY}#${u.tag}`] },
      { args: ['plugin', 'install', `${PLUGIN}@${MARKETPLACE}`] },
    ], at);
    const pin = readSkillsPin(installOf('copilot')?.folder);
    runAll(u, 'copilot', [
      { args: ['plugin', 'marketplace', 'remove', pin.marketplace, '--force'], optional: true },
      { args: ['plugin', 'marketplace', 'add', `${pin.repo}#${skillsTag(pin)}`] },
      { args: ['plugin', 'install', `${pin.bundle}@${pin.marketplace}`] },
    ], at);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
  return undefined;
}
export const UPDATES: Record<PluginAgent, (u: Updating) => string | undefined> = { claude: updateClaude, codex: updateCodex, antigravity: updateAntigravity, copilot: updateCopilot };
