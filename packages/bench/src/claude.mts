// A bench session on Claude Code, whose output streams its tokens, models, account and tool calls.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { runGroup } from '@cedarloom/shared/process-group';
import { accountHash } from '@cedarloom/monitor/account';
import { agent } from '@cedarloom/hosts/agent/contract';
import type { Worker } from '@cedarloom/hosts/registry';
import { CEDARLOOM, INLINE, workerSettings, workerStyle } from '@cedarloom/providers/session/worker';
import { ENV_FILE, pinEnv } from '@cedarloom/providers/session/pinned-env';
import { escaped } from '@cedarloom/shared/child';
import { MODEL_ID, spent, type Tokens } from '@cedarloom/watcher/bench-lines';
import { requireProgram } from '@cedarloom/shared/lock';
import { type BenchHost, type Doc, type Env, type Session, type SessionRun, sumOf, TRANSCRIPT_MAX, usageOf } from './session.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The text a tool call of a Claude Code worker puts out of the run: a Bash command, a fetched URL or a search.
const toolText = (name: unknown, input: unknown): string => (isObject(input) ? [name === 'Bash' ? input['command'] : name === 'WebFetch' ? input['url'] : name === 'WebSearch' && typeof input['query'] === 'string' ? `search: ${input['query']}` : undefined].filter((v) => typeof v === 'string').join('') : '');

// The version in the manifest of the CedarLoom plugin folder plugin; null when unread.
export function versionAt(plugin: string): string | null {
  try {
    const version = (JSON.parse(readFileSync(join(plugin, '.claude-plugin', 'plugin.json'), 'utf8')) as Doc)['version'];
    return typeof version === 'string' ? version : null;
  } catch { return null; }
}

// The version of the installed CedarLoom a worker loads, in the folder claude plugin list names for it, run in dir with env; null
// when unread.
function installedVersion(env: Env, dir: string): string | null {
  let listed: unknown;
  try {
    listed = JSON.parse(execFileSync(requireProgram('claude'), ['plugin', 'list', '--json'], { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true }));
  } catch { return null; }
  const found = Array.isArray(listed) ? listed.find((p) => isObject(p) && p['id'] === CEDARLOOM && typeof p['installPath'] === 'string') : undefined;
  return found === undefined ? null : versionAt(found['installPath']);
}

// The hash of the account a Claude Code session's transcript names, as the usage scan hashes it; null when unread.
function accountOf(env: Env, session: string | null): string | null {
  if (session === null || !/^[\w-]{1,100}$/.test(session)) return null;
  const projects = join(env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] || homedir(), '.claude'), 'projects');
  let folders: string[] = [];
  try { folders = readdirSync(projects); } catch { return null; }
  for (const folder of folders) {
    let lines: string[];
    try { lines = readFileSync(join(projects, folder, `${session}.jsonl`), 'utf8').split('\n'); } catch { continue; }
    for (const line of lines) {
      let uuid: unknown;
      try { uuid = (JSON.parse(line) as Doc)['accountUuid']; } catch { continue; }
      if (typeof uuid === 'string') return accountHash(uuid);
    }
  }
  return null;
}

// The error result of a Claude Code worker that is not signed in, or whose sign-in expired.
const SIGNED_OUT = /\b(?:Not logged in|Invalid API key|OAuth token has expired|Please run \/login)\b/i;

// The result of a tool call a PreToolUse hook refused, the guard's among them.
const HOOK_REFUSAL = /PreToolUse:\S+ hook error/;

// Runs claude in cwd and counts its tokens as its output streams them for the cap, and by the result's usage once it ends: its assistant messages, each once by its id, subagents' too.
// Each session has a memory folder of its own.
// Past cap, after timeoutMs, when stop is called, or once it ends, its process group is killed. error: the text of an error result, or why there
// was no result. models: the models its assistant messages name, its subagents' left out.
async function session(w: Worker, prompt: string, { cwd, dir, env, cap, timeoutMs, plugin, plugins, keep, onStop, log }: SessionRun): Promise<Session> {
  const memory = mkdtempSync(join(dir, 'memory-'));
  const pinned = pinEnv(cwd, env, { envFile: join(dir, ENV_FILE) });
  if (pinned.note) log(pinned.note);
  writeFileSync(join(dir, 'settings.json'), `${JSON.stringify({ ...workerSettings(cwd, plugin === undefined ? [] : [INLINE]), ...workerStyle(cwd), autoMemoryDirectory: memory, env: pinned.env }, null, 2)}\n`);
  const pluginDirs = [...(plugin === undefined ? [] : [plugin]), ...plugins];
  const argv = ['-p', '--output-format', 'stream-json', '--verbose', ...agent(w.agent).flags(w), ...pluginDirs.flatMap((d) => ['--plugin-dir', d]), '--settings', join(dir, 'settings.json'), prompt];
  const { child, kill, ended } = runGroup(requireProgram('claude'), argv, { cwd, env, stdio: ['ignore', 'pipe', 'ignore'], timeoutMs });
  const messages = new Map<string, Tokens>(), models = new Set<string>();
  let session: string | null = null, missing: string | null = null, result: Doc | null = null, capped = false, timedOut = false, stopped = false, calls = '', transcript = '', refused = 0, asked = 0;
  const tokens = (): Tokens => [...messages.values()].reduce(sumOf, usageOf({}));
  onStop(() => { stopped = true; kill(); });
  for await (const line of createInterface({ input: child.stdout! })) {
    if (keep) transcript = (transcript + line + '\n').slice(-TRANSCRIPT_MAX);
    let event: Doc;
    try { event = JSON.parse(line) as Doc; } catch { continue; }
    const message = isObject(event['message']) ? event['message'] : {};
    if (event['type'] === 'system' && typeof event['session_id'] === 'string') session ??= event['session_id'];
    // The session's own list of what it loaded: a run without CedarLoom measures nothing of it, so it ends here.
    if (event['type'] === 'system' && event['subtype'] === 'init' && !(Array.isArray(event['plugins']) && event['plugins'].some((p) => isObject(p) && p['name'] === 'cedarloom'))) {
      const errors = Array.isArray(event['plugin_errors']) ? event['plugin_errors'].filter(isObject).filter((p) => String(p['plugin']).startsWith('cedarloom@')) : [];
      missing = `Claude Code ran without CedarLoom: ${escaped(errors.map((p) => String(p['message'])).join('; ') || 'its init event does not name the plugin')}`;
      kill();
    }
    if (event['type'] === 'assistant' && typeof message['id'] === 'string' && isObject(message['usage'])) messages.set(message['id'], usageOf(message['usage']));
    // A message of Claude Code itself names <synthetic>, which MODEL_ID refuses.
    if (event['type'] === 'assistant' && !event['parent_tool_use_id'] && typeof message['model'] === 'string' && MODEL_ID.test(message['model'])) models.add(message['model']);
    if (event['type'] === 'result') result = event;
    if (event['type'] === 'assistant' && Array.isArray(message['content'])) for (const b of message['content']) if (isObject(b) && b['type'] === 'tool_use') { calls += `${toolText(b['name'], b['input'])}\n`; if (b['name'] === 'AskUserQuestion') asked++; }
    if (event['type'] === 'user' && Array.isArray(message['content'])) refused += message['content'].filter((b) => isObject(b) && b['type'] === 'tool_result' && b['is_error'] === true && HOOK_REFUSAL.test(typeof b['content'] === 'string' ? b['content'] : JSON.stringify(b['content']))).length;
    if (!capped && spent(tokens()) > cap) { capped = true; kill(); }
  }
  const exit = await ended;
  timedOut = exit.timedOut;
  const end = exit.error?.message ?? exit.signal ?? `exit ${exit.code}`;
  const said = result !== null && result['is_error'] === true ? String(result['result'] ?? '') : '';
  const error = missing !== null && !stopped ? missing : capped || timedOut ? null : stopped ? 'interrupted' : result === null ? `claude printed no result (${end})` : result['is_error'] === true ? `claude ended with an error: ${escaped(said.split('\n')[0] ?? '')}` : null;
  const halt = error === null || stopped ? false : agent('claude').limitOf(JSON.stringify(result), Date.now()) !== null || SIGNED_OUT.test(said);
  // A headless session lists what its permission rules refused, not what a hook did, in its result alone: without one the count is unread.
  if (result !== null && Array.isArray(result['permission_denials'])) refused += result['permission_denials'].length;
  // The stream's usage is partial (the output of a message at its start), so a run that ended counts the result's own: modelUsage, which
  // holds every model of the session, its subagents' too.
  const total = result !== null && isObject(result['modelUsage']) ? Object.values(result['modelUsage']).filter(isObject).map((m) => usageOf({ input_tokens: m['inputTokens'], output_tokens: m['outputTokens'], cache_creation_input_tokens: m['cacheCreationInputTokens'], cache_read_input_tokens: m['cacheReadInputTokens'] })) : null;
  return { tokens: total === null ? tokens() : total.reduce(sumOf, usageOf({})), account: accountOf(env, session), capped, timedOut, error, halt, calls, transcript, models: [...models], ...(missing === null || stopped ? {} : { unmeasured: true as const }), refused: result === null ? null : refused, asked };
}

export const claude: BenchHost = { session, pluginFolders: true, namesAccount: true, needsEffort: true, installedVersion };
