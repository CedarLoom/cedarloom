// Usage: node bot-settings.mjs [--check] <role> <home> [--other <home>]... [--lock <host lock folder>] [--model <model> --effort <effort>] [--keep <plugin>@<marketplace>]... [--off <plugin>@<marketplace>]..., every path absolute. Writes <home>/.claude/settings.json of a bot (setup-bots.md, Bot homes) from its template in bot-settings.json: role is reviewer, maintain, cleanup, project or planner; a role bot names every other bot's home with --other and the host lock folder with --lock, the project bot only every other bot's home, the planner bot neither. The reviewer bot's gh reads its login from <home>/gh (GH_CONFIG_DIR), and the project bot's file tools read no other home's .claude/ or gh/. The planner bot takes the model map's plan task as --model <model> --effort <effort>, which its settings set as model and effortLevel. A rule with <other home> repeats for each --other. The template's plugins and each --keep are on, each --off is off. With --check it writes nothing and exits 0 only when the file's text is exactly what it would write now. Any other input prints the error, exits 1 and writes nothing.
// Every template denies file-tool writes to the instruction files of a home, and the reviewer, maintain and project templates those of its clones/ and results/ too, since Claude Code and Codex load CLAUDE.md, CLAUDE.local.md, AGENTS.md and .mcp.json from the folder a run starts in, and Claude Code loads CLAUDE.md and .claude/ from clones/ or results/ once a run reads files below it: a run that wrote one would steer the next. A refused MEMORY.md write keeps the project bot's and reviewer's memory off.
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { escaped, isMain } from './policy.mjs';
import { writeState } from './state.mjs';
import { PLAIN, readRegular } from './worker-settings.mjs';

const ROLES = ['reviewer', 'maintain', 'cleanup', 'project', 'planner'];
const PLUGIN_ID = /^[A-Za-z0-9][\w.-]*@[A-Za-z0-9][\w.-]*$/;

// The settings of one bot from templates (bot-settings.json); paths and plugin ids are checked by the caller. A template with a model key (the planner bot's) takes model and effort from the model map.
const templateOf = (templates, role) => templates[role === 'reviewer' ? 'role' : role];

export function botSettings(templates, role, { home, others = [], lock, model, effort, keep = [], off = [] }) {
  const template = templateOf(templates, role);
  // Callbacks insert each path as it is: a replacement string reads $& or $' in it as a pattern.
  const fill = (text) => text.replaceAll('<role>', role).replaceAll('<home>', () => home).replaceAll('<host lock folder>', () => lock);
  const deny = template.permissions.deny.flatMap((rule) => (rule.includes('<other home>') ? others.map((other) => fill(rule.replaceAll('<other home>', () => other))) : [fill(rule)]));
  const session = template.model === undefined ? {} : { model: template.model.replace('<model>', () => model), effortLevel: template.effortLevel.replace('<effort>', () => effort) };
  // Sorted, so the same plugins in another order write the same text and --check passes.
  const plugins = { ...template.enabledPlugins, ...Object.fromEntries(keep.map((id) => [id, true])), ...Object.fromEntries(off.map((id) => [id, false])) };
  const enabledPlugins = Object.fromEntries(Object.keys(plugins).sort().map((id) => [id, plugins[id]]));
  return { ...template, ...session, enabledPlugins, env: Object.fromEntries(Object.entries(template.env).map(([k, v]) => [k, fill(v)])), permissions: { ...template.permissions, deny } };
}

if (isMain(import.meta.url)) {
  try {
    const usage = 'usage: node bot-settings.mjs [--check] <role> <home> [--other <home>]... [--lock <host lock folder>] [--model <model> --effort <effort>] [--keep <plugin>@<marketplace>]... [--off <plugin>@<marketplace>]...';
    const { values, positionals } = parseArgs({ args: process.argv.slice(2), allowPositionals: true, strict: true, options: { check: { type: 'boolean' }, other: { type: 'string', multiple: true }, lock: { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' }, keep: { type: 'string', multiple: true }, off: { type: 'string', multiple: true } } });
    const [role, home, ...rest] = positionals;
    const others = values.other ?? [];
    // The project bot denies its file tools reads of the other homes, the planner bot names none.
    const lockless = role === 'project' || role === 'planner';
    if (!ROLES.includes(role) || !home || rest.length || lockless !== (values.lock === undefined) || (role === 'planner') !== !others.length) throw new Error(usage);
    // Only the planner bot runs from a chat, which no automation's --model and --effort set: its settings carry them.
    const session = [values.model, values.effort];
    if (role === 'planner' ? !session.every((value) => /^[A-Za-z0-9][\w.[\]-]*$/.test(value ?? '')) : session.some((value) => value !== undefined)) throw new Error(`${usage}: the planner bot, and only it, takes --model and --effort, the model map's plan task`);
    // A pattern character or a bracket in a path would widen or break every rule with it.
    for (const path of [home, ...others, ...(values.lock ? [values.lock] : [])]) if (!PLAIN.test(path)) throw new Error(`${escaped(path)} is not an absolute path without a pattern character, a bracket or a trailing /`);
    if (others.includes(home)) throw new Error('--other names the bot\'s own home');
    const templates = JSON.parse(readFileSync(new URL('./bot-settings.json', import.meta.url), 'utf8'));
    const keep = values.keep ?? [], off = values.off ?? [];
    for (const id of [...keep, ...off]) if (!PLUGIN_ID.test(id)) throw new Error(`${escaped(id)} is not a <plugin>@<marketplace> id`);
    // An --off would otherwise win over the template and over --keep, turning off a plugin the bot needs or the user keeps.
    const always = Object.keys(templateOf(templates, role).enabledPlugins);
    for (const id of off) if (always.includes(id) || keep.includes(id)) throw new Error(`--off ${escaped(id)}: the bot keeps that plugin`);
    const settings = botSettings(templates, role, { home, others, lock: values.lock, model: values.model, effort: values.effort, keep, off });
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
