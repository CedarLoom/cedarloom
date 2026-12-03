// Usage: node bot-settings.mjs [--check] <role> <home> --other <home>... --lock <host lock folder> [--keep <plugin>@<marketplace>]... [--off <plugin>@<marketplace>]..., every path absolute, the home also its real path: no . or .. segment and no link in it. Writes <home>/.claude/settings.json of a bot (setup-bots.md, Bot homes) from its template in bot-settings.json: role is project or cleanup, and each names every other bot's home with --other and the host lock folder with --lock; the project bot's file tools write no host.json there and read no other home's .claude/. A rule with <other home> repeats for each --other. The template's plugins and each --keep are on, each --off is off. With --check it writes nothing and exits 0 only when the file's text is exactly what it would write now. Any other input prints the error, exits 1 and writes nothing.
// Every template denies file-tool writes to the instruction files of a home, and the project template those of its clones/, checkouts/ and results/ too, since Claude Code and Codex load CLAUDE.md, CLAUDE.local.md, AGENTS.md and .mcp.json from the folder a run starts in, and Claude Code loads CLAUDE.md and .claude/ from a folder below the home once a run reads files there: a run that wrote one would steer the next. A refused MEMORY.md write keeps the project bot's memory off.
import { lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { escaped, isMain } from './policy.mjs';
import { writeState } from './state.mjs';
import { PLAIN, readRegular } from './worker-settings.mjs';

const ROLES = ['cleanup', 'project'];
const PLUGIN_ID = /^[A-Za-z0-9][\w.-]*@[A-Za-z0-9][\w.-]*$/;

// The settings of one bot from templates (bot-settings.json); paths and plugin ids are checked by the caller.
export function botSettings(templates, role, { home, others = [], lock, keep = [], off = [] }) {
  const template = templates[role];
  // Callbacks insert each path as it is: a replacement string reads $& or $' in it as a pattern.
  const fill = (text) => text.replaceAll('<role>', role).replaceAll('<home>', () => home).replaceAll('<host lock folder>', () => lock);
  const deny = template.permissions.deny.flatMap((rule) => (rule.includes('<other home>') ? others.map((other) => fill(rule.replaceAll('<other home>', () => other))) : [fill(rule)]));
  // Sorted, so the same plugins in another order write the same text and --check passes.
  const plugins = { ...template.enabledPlugins, ...Object.fromEntries(keep.map((id) => [id, true])), ...Object.fromEntries(off.map((id) => [id, false])) };
  const enabledPlugins = Object.fromEntries(Object.keys(plugins).sort().map((id) => [id, plugins[id]]));
  return { ...template, enabledPlugins, env: Object.fromEntries(Object.entries(template.env).map(([k, v]) => [k, fill(v)])), permissions: { ...template.permissions, deny } };
}

if (isMain(import.meta.url)) {
  try {
    const usage = 'usage: node bot-settings.mjs [--check] project|cleanup <home> --other <home>... --lock <host lock folder> [--keep <plugin>@<marketplace>]... [--off <plugin>@<marketplace>]...';
    const { values, positionals } = parseArgs({ args: process.argv.slice(2), allowPositionals: true, strict: true, options: { check: { type: 'boolean' }, other: { type: 'string', multiple: true }, lock: { type: 'string' }, keep: { type: 'string', multiple: true }, off: { type: 'string', multiple: true } } });
    const [role, home, ...rest] = positionals;
    const others = values.other ?? [];
    if (!ROLES.includes(role) || !home || rest.length || values.lock === undefined || !others.length) throw new Error(usage);
    // A pattern character or a bracket in a path would widen or break every rule with it.
    for (const path of [home, ...others, values.lock]) if (!PLAIN.test(path)) throw new Error(`${escaped(path)} is not an absolute path without a pattern character, a bracket or a trailing /`);
    if (others.includes(home)) throw new Error('--other names the bot\'s own home');
    // The rules name the home as written, so they hold only when that is its real path: no doc says Claude Code normalizes . or .. segments.
    if (home.split('/').some((part) => part === '.' || part === '..')) throw new Error(`${escaped(home)} has a . or .. segment: not written or read`);
    // A home not made yet: the real path of its deepest existing part, the missing names appended, so a link in any parent shows.
    let at = home;
    const missing = [];
    while (!lstatSync(at, { throwIfNoEntry: false })) { missing.unshift(basename(at)); at = dirname(at); }
    let real;
    try { real = join(realpathSync.native(at), ...missing); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ELOOP') throw e; throw new Error(`${escaped(home)} resolves through a link that leads nowhere: not written or read`); }
    if (real !== home) throw new Error(`${escaped(home)} resolves through a link or another spelling to ${escaped(real)}: not written or read`);
    const templates = JSON.parse(readFileSync(new URL('./bot-settings.json', import.meta.url), 'utf8'));
    const keep = values.keep ?? [], off = values.off ?? [];
    for (const id of [...keep, ...off]) if (!PLUGIN_ID.test(id)) throw new Error(`${escaped(id)} is not a <plugin>@<marketplace> id`);
    // An --off would otherwise win over the template and over --keep, turning off a plugin the bot needs or the user keeps.
    const always = Object.keys(templates[role].enabledPlugins);
    for (const id of off) if (always.includes(id) || keep.includes(id)) throw new Error(`--off ${escaped(id)}: the bot keeps that plugin`);
    const settings = botSettings(templates, role, { home, others, lock: values.lock, keep, off });
    const file = join(home, '.claude', 'settings.json'), text = `${JSON.stringify(settings, null, 2)}\n`;
    if (lstatSync(dirname(file), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${escaped(dirname(file))} is a link: not written or read`);
    if (values.check) {
      if (readRegular(file) !== text) throw new Error(`${escaped(file)} is not the settings file this script writes for those arguments`);
    } else {
      mkdirSync(dirname(file), { recursive: true });
      // A rename replaces the file, never a link's target.
      writeState(file, settings);
    }
  } catch (e) {
    console.error(escaped(e.message));
    process.exitCode = 1;
  }
}
