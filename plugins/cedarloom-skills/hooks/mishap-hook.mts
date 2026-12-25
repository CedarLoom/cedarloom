// Slim mishap-only SessionStart hook: injects one line telling the session when and how to record a mishap.
// Usage: node mishap-hook.mts [--agent claude|codex|antigravity] | --help
// Never writes sessions.jsonl or creates state folders; exits silently when disabled.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from '../lib/main.mts';

const AGENTS = ['claude', 'codex', 'antigravity'] as const;
type HookAgent = (typeof AGENTS)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Returns true only when explicitly disabled via env or user cedarloom.json monitor.mishaps === false.
function mishapsDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env['CEDARLOOM_MISHAPS'] === '0') return true;
  const xdgConfig = env['XDG_CONFIG_HOME'];
  const configBase = xdgConfig && isAbsolute(xdgConfig) ? xdgConfig : join(env['HOME'] || homedir(), '.config');
  const configPath = join(configBase, 'cedarloom', 'cedarloom.json');
  let raw: string;
  try {
    raw = readFileSync(configPath, 'utf8');
  } catch {
    // No readable user config: the mishap log stays on.
    return false;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return false;
    const monitor = parsed['monitor'];
    if (!isRecord(monitor)) return false;
    return monitor['mishaps'] === false;
  } catch {
    return false;
  }
}

function mishapGuidance(scriptPath: string = fileURLToPath(new URL('../skills/kaizen/scripts/mishap.mts', import.meta.url))): string {
  // Forward slashes: every shell and Node.js take them, and a backslash would be an escape in some shells.
  const command = `node ${JSON.stringify(scriptPath.split(sep).join('/'))}`;
  return `Mishap log: record a failure, a correction from the user, a rule or guard that blocked legitimate work, or waste over about 10 extra tool calls, 15 minutes or 50k tokens, with \`${command} add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text>\`. Run \`${command} list\` to reuse a known slug, or \`--help\` for the rules.`;
}

function formatHookOutput(
  agent: HookAgent,
  stdinText: string,
  line: string = mishapGuidance(),
): string {
  let payload: Record<string, unknown> = {};
  if (stdinText.trim()) {
    try {
      const parsed: unknown = JSON.parse(stdinText);
      if (isRecord(parsed)) payload = parsed;
    } catch {
      payload = {};
    }
  }
  if (agent === 'antigravity') {
    return JSON.stringify({
      injectSteps: [{ systemMessage: { systemMessage: line } }],
    });
  }
  const eventName = typeof payload['hook_event_name'] === 'string' && payload['hook_event_name']
    ? payload['hook_event_name']
    : 'SessionStart';
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: line,
    },
  });
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--help') {
    process.stdout.write(
      'Slim mishap-only SessionStart hook.\nUsage: node mishap-hook.mts [--agent claude|codex|antigravity] | --help\n',
    );
    process.exit(0);
  }
  const { values } = parseArgs({
    args: argv,
    options: { agent: { type: 'string', default: 'claude' } },
  });
  const agent = values.agent;
  if (!(AGENTS as readonly string[]).includes(agent)) {
    process.stderr.write(`mishap-hook: --agent takes ${AGENTS.join(', ')}, not ${agent}\n`);
    process.exit(1);
  }
  if (mishapsDisabled()) {
    if (agent === 'antigravity') process.stdout.write('{}');
    process.exit(0);
  }
  let stdinText = '';
  try {
    stdinText = readFileSync(0, 'utf8');
  } catch {
    stdinText = '';
  }
  process.stdout.write(formatHookOutput(agent as HookAgent, stdinText));
}
