import { createHash } from "node:crypto";
import { closeSync, constants, createReadStream, fstatSync, openSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { accountHash } from "./account.mjs";
import { ContextScan, contextMarkdown, resultChars } from "./context.mjs";
import { hookSettings, USAGE_REPO, usageRepo } from "../core/config.mjs";
import { antigravityFolders, claudeProjects, codexSessions, stateFolder } from "../core/state.mjs";
const HELP = `Usage scan: counts what your agents used, from the session transcripts of Claude Code in \${CLAUDE_CONFIG_DIR:-~/.claude}/projects,
each sandboxed job's private home and each cswap session profile's own projects folder, Codex in \${CODEX_HOME:-~/.codex}/sessions and Antigravity in ~/.gemini/antigravity-cli, both also in each job's private home.

node scan.mjs [--since <period>] [--agent <agent>] [--project <name>] [--worktree <path>] [--temp <path>] [--hash-projects] [--json]
  --since          24h, 7d (default), 30d, all, <n>h, <n>d or a date such as 2026-11-01
  --agent          only the sessions of claude, codex or antigravity
  --project        only the sessions whose repository or folder name contains <name> (any case), or whose label is <name>
  --worktree       only the sessions whose working folder is <path>, as the watcher reads a worker's tokens
  --temp           also the sessions whose working folder is <path> or below it, on any agent, their rows marked as a reviewer's
  --hash-projects  label each repository and project with a short hash of its name instead of the name
  --json           print the counts as JSON instead of the Markdown table of the top tools, skills and subagents
It reads transcripts and sessions.jsonl of the CedarLoom state folder and writes nothing. The output holds agent names, names, counts,
days, last use times, session ids, model names, hashed account ids, repository and project labels, token totals and CI-watch times only, and with
monitor.context on token sums, call counts and rewrite causes per group and tool result sizes in characters.
It runs while monitor.scripts is on in the user config cedarloom.json, as it is by default.`;
const SCHEMA_VERSION = 12;
const ALLOWED = /* @__PURE__ */ new Set(["schema_version", "since", "files", "sessions", "skipped_lines", "usage", "calls", "tokens", "agent", "project", "repo", "session", "day", "kind", "name", "count", "errors", "repeats", "ci_waits", "last_used", "model", "account", "subagent", "subagent_type", "reviewer", "input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "startup", "cache_rewrites", "tool_results", "role", "resend", "flagged", "cause", "largest", "total"]);
const TOKENS = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];
const AGENTS = ["claude", "codex", "antigravity"];
const AGENT_NAMES = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity" };
const NAME = /^[\w.:@-]{1,100}$/;
const name = (value) => typeof value === "string" && NAME.test(value) ? value : "other";
const folderOf = (path) => path.replace(/[^a-zA-Z0-9]/g, "-");
const CI_WATCH = /^(?:\w+=\S*\s+|timeout\s+\S+\s+)*(?:node\s.*\bwait-checks\.m[jt]s\b|gh\s+run\s+watch\b|gh\s+pr\s+checks\b.*\s--watch\b)/;
function watchesCi(command) {
  const parts = command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (q) => q.replace(/[;&|\n]/g, " ")).split(/(&&|\|\||[;|\n]|(?<![<>])&(?!>))/);
  const background = (i) => parts[i + 1] === "|" ? background(i + 2) : parts[i + 1] === "&";
  return parts.some((p, i) => i % 2 === 0 && CI_WATCH.test(p.trim().replace(/^[({!]\s*/, "")) && !background(i));
}
const zero = () => ({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
const addSpent = (target, used) => {
  for (const k of TOKENS) target[k] += used[k];
};
const splitSpent = (rows, used) => {
  const n = rows.length;
  if (n === 0) return;
  for (const k of TOKENS) {
    const base = Math.floor(used[k] / n);
    const rem = used[k] % n;
    for (let i = 0; i < n; i++) {
      const row = rows[i];
      if (row) row[k] += base + (i < rem ? 1 : 0);
    }
  }
};
const hasTokens = (used) => TOKENS.some((k) => used[k] > 0);
function readObject(file) {
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (!error.code) throw error;
    return void 0;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 65536) return void 0;
    const data = parsed(readFileSync(fd, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : void 0;
  } catch (error) {
    if (!error.code) throw error;
    return void 0;
  } finally {
    closeSync(fd);
  }
}
class Refused extends Error {
}
async function* lines(file) {
  let rest = "";
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (!error.code) throw error;
    return;
  }
  if (!fstatSync(fd).isFile()) return closeSync(fd);
  try {
    for await (const chunk of createReadStream("", { fd, encoding: "utf8" })) {
      const parts = chunk.split("\n");
      parts[0] = rest + parts[0];
      rest = parts.pop() ?? "";
      yield* parts;
    }
  } catch (error) {
    if (!error.code) throw error;
  }
}
function files(dir, base = "") {
  let found;
  try {
    found = readdirSync(join(dir, base), { withFileTypes: true });
  } catch {
    return [];
  }
  return found.flatMap((d) => d.isDirectory() ? files(dir, join(base, d.name)) : d.isFile() ? [join(base, d.name)] : []);
}
function entries(folder, recursive) {
  try {
    return readdirSync(folder, { encoding: "utf8", recursive }).sort();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return [];
  }
}
function since(value) {
  if (value === "all") return 0;
  const span = /^(\d+)([hd])$/.exec(value);
  const from = span ? Date.now() - Number(span[1]) * (span[2] === "h" ? 36e5 : 864e5) : /^\d{4}-\d\d-\d\d/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(new Date(from).getTime())) throw new Refused(`--since takes 24h, 7d, 30d, all, <n>h, <n>d or a date such as 2026-11-01, not ${value}`);
  return from;
}
async function sqlite() {
  const { emitWarning } = process;
  process.emitWarning = (warning, ...rest) => {
    if (!(rest[0] === "ExperimentalWarning" && String(warning).includes("SQLite"))) emitWarning.call(process, warning, ...rest);
  };
  try {
    return (await import("node:sqlite")).DatabaseSync;
  } finally {
    process.emitWarning = emitWarning;
  }
}
function workspace(Sqlite, file) {
  let data;
  try {
    const db = new Sqlite(file, { readOnly: true });
    try {
      data = db.prepare("select data from trajectory_metadata_blob").get()?.["data"];
    } finally {
      db.close();
    }
  } catch (error) {
    if (error.code !== "ERR_SQLITE_ERROR") throw error;
    return void 0;
  }
  if (!(data instanceof Uint8Array)) return void 0;
  const bytes = Buffer.from(data);
  const at = bytes.indexOf("file:///");
  if (at < 1 || bytes[at - 1] & 128) return void 0;
  let start = at - 1;
  while (start > 0 && bytes[start - 1] & 128) start--;
  let length = 0;
  for (let i = at - 1; i >= start; i--) length = length * 128 + (bytes[i] & 127);
  if (at + length > bytes.length) return void 0;
  try {
    return decodeURIComponent(bytes.subarray(at + "file://".length, at + length).toString("utf8"));
  } catch {
    return void 0;
  }
}
function parsed(text) {
  try {
    return JSON.parse(String(text));
  } catch {
    return void 0;
  }
}
async function scan(args2, scores, context) {
  const { values } = parseArgs({ args: args2, options: { since: { type: "string", default: "7d" }, agent: { type: "string" }, project: { type: "string" }, worktree: { type: "string" }, temp: { type: "string" }, "hash-projects": { type: "boolean" }, json: { type: "boolean" } } });
  if (values.agent !== void 0 && !AGENTS.includes(values.agent)) throw new Refused(`--agent takes ${AGENTS.join(", ")}, not ${values.agent}`);
  const from = since(values.since);
  const filter = values.project?.toLowerCase();
  const wanted = (agent) => values.agent === void 0 || values.agent === agent;
  const scanned = (agent) => wanted(agent) || values.temp !== void 0;
  if (values.temp !== void 0 && !isAbsolute(values.temp)) throw new Refused(`--temp takes an absolute path, not ${values.temp}`);
  const temp = values.temp === void 0 ? void 0 : resolve(values.temp);
  const below = (folder) => {
    if (temp === void 0 || typeof folder !== "string" || !isAbsolute(folder)) return false;
    const path = relative(temp, folder);
    return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
  };
  const skip = (agent, folder) => !below(folder) && (!wanted(agent) || values.worktree !== void 0 && folder !== values.worktree);
  const usage = /* @__PURE__ */ new Map();
  const tokens = /* @__PURE__ */ new Map();
  const messages = /* @__PURE__ */ new Set();
  const calls = /* @__PURE__ */ new Map();
  const inputs = /* @__PURE__ */ new Map();
  const watches = /* @__PURE__ */ new Map();
  let skipped = 0;
  const measured = context ? new ContextScan() : void 0;
  const recent = (file) => {
    try {
      return statSync(file).mtimeMs >= from;
    } catch {
      return false;
    }
  };
  const timeOf = (stamp) => {
    const at = typeof stamp === "string" ? Date.parse(stamp) : NaN;
    return at >= from ? new Date(at).toISOString() : void 0;
  };
  const cwds = /* @__PURE__ */ new Map();
  const note = (session, cwd) => {
    const seen = cwds.get(session) ?? cwds.set(session, []).get(session);
    if (typeof cwd === "string" && isAbsolute(cwd) && seen.at(-1) !== cwd) seen.push(cwd);
  };
  const read = [];
  const counter = (agent, project, session, subagent = false, type) => {
    const bump = (time, kind, n) => {
      const day = time.slice(0, 10);
      const key = [agent, project, session, day, kind, n].join("\0");
      const row = usage.get(key) ?? { agent, project, session, day, kind, name: n, count: 0, errors: 0, last_used: time, ...zero() };
      row.count++;
      if (time > row.last_used) row.last_used = time;
      usage.set(key, row);
      return row;
    };
    const seen = inputs.get(`${agent}\0${session}`) ?? inputs.set(`${agent}\0${session}`, /* @__PURE__ */ new Set()).get(`${agent}\0${session}`);
    const call = (time, tool, input) => {
      const row = bump(time, "tool", tool);
      if (!scores) return row;
      const hash = createHash("sha256").update(`${tool}\0${input}`).digest("hex");
      row.repeats = (row.repeats ?? 0) + Number(seen.has(hash));
      seen.add(hash);
      return row;
    };
    return { bump, call, spend: (day, model, used, account = null) => {
      const key = [agent, project, session, day, model, account, subagent, type].join("\0");
      const row = tokens.get(key) ?? { agent, project, session, day, model, account, subagent, ...type === void 0 ? {} : { subagent_type: type }, ...zero() };
      addSpent(row, used);
      tokens.set(key, row);
    } };
  };
  async function* records(file) {
    for await (const text of lines(file)) {
      if (!text.trim()) continue;
      try {
        yield JSON.parse(text);
      } catch {
        skipped++;
      }
    }
  }
  const accounts = /* @__PURE__ */ new Map();
  const away = /* @__PURE__ */ new Set();
  const passed = /* @__PURE__ */ new Set();
  const claudeSpawns = /* @__PURE__ */ new Map();
  const claudeAgentRow = /* @__PURE__ */ new Map();
  const claudeMetaTools = /* @__PURE__ */ new Set();
  const toolNames = /* @__PURE__ */ new Map();
  const claudeSubagents = [];
  const firstCwd = async (file) => {
    for await (const text of lines(file)) {
      const cwd = parsed(text)?.cwd;
      if (typeof cwd === "string") return cwd;
    }
    return void 0;
  };
  const tempPrefix = temp === void 0 || folderOf(temp) === "-" ? "-" : `${folderOf(temp)}-`;
  const any = values.worktree === void 0 && wanted("claude");
  const [config, ...jobs] = claudeProjects();
  const listed = (root) => {
    try {
      return readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    } catch {
      return [];
    }
  };
  const folders = scanned("claude") ? [...entries(config, false).map((f) => [config, f]), ...jobs.flatMap((root) => listed(root).map((f) => [root, f]))] : [];
  for (const [claude, folder] of folders) {
    const tempFolder = temp !== void 0 && (folder === folderOf(temp) || folder.startsWith(tempPrefix));
    if (!tempFolder && (!wanted("claude") || values.worktree !== void 0 && folder !== folderOf(values.worktree))) continue;
    for (const entry of files(join(claude, folder)).sort()) {
      const file = join(claude, folder, entry);
      if (!entry.endsWith(".jsonl") || !recent(file)) continue;
      const stem = entry.split(sep)[0].replace(/\.jsonl$/, "");
      const session = name(stem);
      const subagent = entry.includes(sep);
      if (away.has(session)) continue;
      if (subagent && !any && !passed.has(session)) {
        const cwd = await firstCwd(join(claude, folder, `${stem}.jsonl`));
        if (cwd !== void 0) {
          if (skip("claude", cwd)) {
            away.add(session);
            continue;
          }
          note(session, cwd);
          passed.add(session);
        }
      }
      const meta = subagent ? readObject(`${file.slice(0, -".jsonl".length)}.meta.json`) : void 0;
      const count = counter("claude", folder, session, subagent, typeof meta?.agentType === "string" ? name(meta.agentType) : void 0);
      const window = measured?.transcript("claude", folder, session, subagent ? typeof meta?.agentType === "string" ? name(meta.agentType) : "subagent" : claude.startsWith(stateFolder() + sep) ? "worker" : "session");
      let command;
      let activeSkill;
      let unmatchedSkill;
      const pendingSkills = /* @__PURE__ */ new Map();
      let lastTurn;
      let anonTurn = 0;
      const turns = /* @__PURE__ */ new Map();
      const preCutoffCalls = /* @__PURE__ */ new Set();
      const subSpent = zero();
      let subAgentId = subagent ? /^agent-(.+)\.jsonl$/.exec(basename(entry))?.[1] : void 0;
      let subFirstTime;
      let account = accounts.get(session) ?? null;
      let checked = any || passed.has(session);
      for await (const line of records(file)) {
        if (!checked && typeof line?.cwd === "string") {
          checked = true;
          if (skip("claude", line.cwd)) {
            away.add(session);
            break;
          }
          passed.add(session);
        }
        note(session, line?.cwd);
        if (typeof line?.accountUuid === "string") accounts.set(session, account = accountHash(line.accountUuid));
        if (subagent && typeof line?.agentId === "string" && !subAgentId) subAgentId = line.agentId;
        const time = timeOf(line?.timestamp);
        if (!line) continue;
        if (line.isCompactSummary === true) window?.compaction();
        const message = line.message;
        const content = message?.content;
        const blocks = (Array.isArray(content) ? content : []).filter((b) => typeof b === "object" && b !== null);
        if (!time) {
          const rawId = line.type === "assistant" && typeof message?.id === "string" ? message.id : void 0;
          if (line.type === "assistant" && message?.usage) window?.skip();
          if (rawId) {
            const turn = turns.get(rawId) ?? turns.set(rawId, { tools: [] }).get(rawId);
            for (const block of blocks) {
              const call = typeof block.id === "string" ? block.id : void 0;
              if (block.type !== "tool_use" || call && (calls.has(call) || preCutoffCalls.has(call))) continue;
              if (call) preCutoffCalls.add(call);
              turn.tools.push(null);
            }
          }
          continue;
        }
        const day = time.slice(0, 10);
        if (subagent && subFirstTime === void 0) subFirstTime = Date.parse(time);
        if (line.type === "assistant") {
          const rawId = typeof message?.id === "string" ? message.id : void 0;
          const turnId = rawId ?? `#${++anonTurn}`;
          if (lastTurn !== void 0 && turnId !== lastTurn && unmatchedSkill !== void 0) {
            activeSkill = unmatchedSkill;
            unmatchedSkill = void 0;
          }
          lastTurn = turnId;
          const turn = turns.get(turnId) ?? turns.set(turnId, { tools: [] }).get(turnId);
          const model = typeof message?.model === "string" && NAME.test(message.model) ? message.model : void 0;
          if (message?.usage && model && rawId && messages.has(rawId) && !turns.get(rawId)?.used) window?.skip();
          if (message?.usage && model && !(rawId && messages.has(rawId))) {
            if (rawId) messages.add(rawId);
            const used = message.usage;
            const spent = { input_tokens: Number(used["input_tokens"]) || 0, output_tokens: Number(used["output_tokens"]) || 0, cache_creation_input_tokens: Number(used["cache_creation_input_tokens"]) || 0, cache_read_input_tokens: Number(used["cache_read_input_tokens"]) || 0 };
            count.spend(day, model, spent, account);
            const creation = used["cache_creation"];
            window?.call(Date.parse(time), spent.input_tokens + spent.cache_creation_input_tokens + spent.cache_read_input_tokens, spent.cache_creation_input_tokens, model, Number(creation?.ephemeral_1h_input_tokens) > 0);
            turn.used = spent;
            if (subagent) addSpent(subSpent, spent);
            if (activeSkill) addSpent(activeSkill, spent);
          }
          for (const block of blocks) {
            const call = typeof block.id === "string" ? block.id : void 0;
            if (block.type !== "tool_use" || call && calls.has(call)) continue;
            const tool = name(block.name);
            if (call) toolNames.set(call, tool);
            const input = block.input ?? {};
            const toolRow = count.call(time, tool, JSON.stringify(input));
            turn.tools.push(toolRow);
            const rows = [toolRow];
            if (tool === "Agent" || tool === "Task") {
              const subRow = count.bump(time, "subagent", name(input["subagent_type"] ?? "general-purpose"));
              rows.push(subRow);
              if (call) claudeSpawns.set(call, { file, session, row: subRow, from: Date.parse(time) });
            }
            if (tool === "Skill") {
              const skillRow = count.bump(time, "skill", name(input["skill"]));
              rows.push(skillRow);
              if (call) pendingSkills.set(call, skillRow);
              else unmatchedSkill = skillRow;
            }
            const path = input["file_path"];
            if (tool === "Read" && typeof path === "string" && basename(path) === "SKILL.md") {
              const skillRow = count.bump(time, "skill", name(basename(dirname(path))));
              rows.push(skillRow);
              if (call) pendingSkills.set(call, skillRow);
              else unmatchedSkill = skillRow;
            }
            if (call) calls.set(call, rows);
            const command2 = input["command"];
            if (call && !subagent && tool === "Bash" && input["run_in_background"] !== true && typeof command2 === "string" && watchesCi(command2) && Number.isFinite(Date.parse(String(line.timestamp)))) watches.set(call, { row: toolRow, from: Date.parse(String(line.timestamp)) });
          }
        } else if (line.type === "user") {
          if (unmatchedSkill !== void 0) {
            activeSkill = unmatchedSkill;
            unmatchedSkill = void 0;
          }
          lastTurn = void 0;
          const resultAgent = line.toolUseResult && typeof line.toolUseResult === "object" ? line.toolUseResult.agentId : void 0;
          const matchedSpawns = [];
          for (const block of blocks) {
            if (typeof block.tool_use_id === "string" && block.type === "tool_result") {
              const tool = toolNames.get(block.tool_use_id);
              if (tool !== void 0) measured?.result("claude", folder, session, tool, resultChars(block.content), block.tool_use_id);
              const watch = watches.get(block.tool_use_id);
              if (watch && Number.isFinite(Date.parse(String(line.timestamp)))) watch.to ??= Date.parse(String(line.timestamp));
              const spawn = claudeSpawns.get(block.tool_use_id);
              if (spawn) {
                spawn.to ??= Date.parse(time);
                matchedSpawns.push(spawn);
              }
              const pending = pendingSkills.get(block.tool_use_id);
              if (pending) {
                pendingSkills.delete(block.tool_use_id);
                if (block.is_error !== true) activeSkill = pending;
              }
            }
          }
          if (typeof resultAgent === "string") {
            const bySource = typeof line.sourceToolUseID === "string" ? claudeSpawns.get(line.sourceToolUseID) : void 0;
            const target = bySource ?? (matchedSpawns.length === 1 ? matchedSpawns[0] : void 0);
            if (target) claudeAgentRow.set(`${session}\0${resultAgent}`, target);
          }
          for (const block of blocks) if (block.type === "tool_result" && block.is_error === true) {
            for (const row of calls.get(block.tool_use_id) ?? []) row.errors++;
            if (calls.has(block.tool_use_id)) calls.set(block.tool_use_id, []);
          }
          if (line.isMeta !== true && line.isCompactSummary !== true && !blocks.some((b) => b.type === "tool_result")) activeSkill = void 0;
          for (const t of typeof content === "string" ? [content] : blocks.map((b) => b.text)) {
            if (typeof t !== "string") continue;
            const slash = /<command-name>\/?([^<]+)<\/command-name>/.exec(t);
            if (slash) command = slash[1];
            else if (command && line.isMeta === true && line.sourceToolUseID === void 0 && t.startsWith("Base directory for this skill")) {
              activeSkill = count.bump(time, "skill", name(command));
              command = void 0;
            }
          }
        }
      }
      if (!away.has(session)) {
        for (const { used, tools } of turns.values()) if (used && tools.length) splitSpent(tools, used);
        if (subagent) {
          if (typeof meta?.toolUseId === "string") claudeMetaTools.add(meta.toolUseId);
          if (hasTokens(subSpent)) claudeSubagents.push({ session, file, agentId: subAgentId, meta, firstTime: subFirstTime, spent: subSpent });
        }
        read.push([folder, session]);
      }
    }
  }
  const matchedClaude = new Set(claudeAgentRow.values());
  for (const id of claudeMetaTools) {
    const spawn = claudeSpawns.get(id);
    if (spawn) matchedClaude.add(spawn);
  }
  const unresolvedClaude = [];
  for (const sub of claudeSubagents) {
    const byAgent = sub.agentId ? claudeAgentRow.get(`${sub.session}\0${sub.agentId}`) : void 0;
    if (byAgent) {
      addSpent(byAgent.row, sub.spent);
      matchedClaude.add(byAgent);
      continue;
    }
    const byTool = typeof sub.meta?.toolUseId === "string" ? claudeSpawns.get(sub.meta.toolUseId) : void 0;
    if (byTool) {
      addSpent(byTool.row, sub.spent);
      matchedClaude.add(byTool);
      continue;
    }
    unresolvedClaude.push(sub);
  }
  for (const sub of unresolvedClaude.toSorted((a, b) => (a.firstTime ?? Infinity) - (b.firstTime ?? Infinity))) {
    if (sub.firstTime === void 0) continue;
    const role = typeof sub.meta?.agentType === "string" ? name(sub.meta.agentType) : void 0;
    const enclosing = [...claudeSpawns.values()].filter((s) => !matchedClaude.has(s) && s.session === sub.session && s.file !== sub.file && s.to !== void 0 && (role === void 0 || s.row.name === role) && s.from <= sub.firstTime && sub.firstTime <= s.to);
    if (enclosing.length === 1) {
      addSpent(enclosing[0].row, sub.spent);
      matchedClaude.add(enclosing[0]);
    }
  }
  const now = Date.now();
  for (const { row, from: from2, to } of watches.values()) (row.ci_waits ??= []).push([new Date(from2).toISOString(), new Date(Math.max(from2, to ?? now)).toISOString()]);
  const [codex, ...codexJobs] = codexSessions();
  const codexFiles = scanned("codex") ? [...entries(codex, true).map((e) => join(codex, e)), ...codexJobs.flatMap((root) => files(root).map((e) => join(root, e)))] : [];
  const codexSpawns = [];
  const codexSubagents = [];
  for (const file of codexFiles) {
    if (!file.endsWith(".jsonl") || !recent(file)) continue;
    let count;
    let sessionId = "";
    let isSubagent = false;
    let parentRole;
    let subFirstTime;
    const subSpent = zero();
    let pendingTools = [];
    let window;
    let effort = "";
    let codexFolder = "other";
    let skills = [];
    let pendingSkills = [];
    for await (const line of records(file)) {
      const p = line?.payload;
      if (line?.type === "session_meta" && !count) {
        if (skip("codex", p?.cwd)) break;
        const folder = typeof p?.cwd === "string" && p.cwd ? folderOf(p.cwd) : "other";
        codexFolder = folder;
        const spawn = p?.source?.subagent?.thread_spawn;
        const parent = spawn?.parent_thread_id;
        isSubagent = parent !== void 0;
        parentRole = typeof spawn?.agent_role === "string" ? name(spawn.agent_role) : void 0;
        const metaTime = typeof line.timestamp === "string" ? Date.parse(line.timestamp) : NaN;
        if (isSubagent && Number.isFinite(metaTime)) subFirstTime = metaTime;
        sessionId = name(parent ?? p?.id);
        read.push([folder, sessionId]);
        note(sessionId, p?.cwd);
        count = counter("codex", folder, sessionId, isSubagent, isSubagent ? parentRole : void 0);
        window = measured?.transcript("codex", folder, sessionId, isSubagent ? parentRole ?? "subagent" : file.startsWith(codex + sep) ? "session" : "worker");
        continue;
      }
      if (line?.type === "compacted") window?.compaction();
      if (line?.type === "turn_context" && typeof p?.effort === "string") effort = p.effort;
      const time = timeOf(line?.timestamp);
      if (line?.type === "token_usage_record" && !time) window?.skip();
      if (!count || !p || !time) continue;
      if (isSubagent && subFirstTime === void 0) subFirstTime = Date.parse(time);
      const day = time.slice(0, 10);
      if (line?.type === "token_usage_record") {
        const turnTools = pendingTools;
        pendingTools = [];
        const loaded = pendingSkills.at(-1);
        pendingSkills = [];
        const model = typeof p.model === "string" && NAME.test(p.model) ? p.model : void 0;
        const id = typeof p.response_id === "string" ? p.response_id : void 0;
        if (p.usage && model && id && messages.has(id)) window?.skip();
        if (p.usage && model && !(id && messages.has(id))) {
          if (id) messages.add(id);
          const readTokens = Number(p.usage["cached_input_tokens"]) || 0;
          const write = Number(p.usage["cache_write_input_tokens"]) || 0;
          const spent = { input_tokens: Math.max(0, (Number(p.usage["input_tokens"]) || 0) - readTokens - write), output_tokens: Number(p.usage["output_tokens"]) || 0, cache_creation_input_tokens: write, cache_read_input_tokens: readTokens };
          count.spend(day, model, spent);
          window?.call(Date.parse(time), Number(p.usage["input_tokens"]) || 0, spent.input_tokens + spent.cache_creation_input_tokens, effort ? `${model} ${effort}` : model);
          if (isSubagent) addSpent(subSpent, spent);
          const active = skills.at(-1)?.row;
          if (active) addSpent(active, spent);
          if (turnTools.length) splitSpent(turnTools, spent);
        }
        if (loaded !== void 0) skills.push(loaded);
      } else if (line?.type === "response_item" && (p.type === "function_call" || p.type === "custom_tool_call")) {
        const call = typeof p.call_id === "string" && p.call_id ? p.call_id : void 0;
        if (call && calls.has(call)) continue;
        const tool = name(p.name);
        if (call) toolNames.set(call, tool);
        const input = String(p.input ?? p.arguments ?? "");
        const toolRow = count.call(time, tool, input);
        pendingTools.push(toolRow);
        const rows = [toolRow];
        if (tool === "spawn_agent") {
          const role = name(parsed(p.arguments)?.agent_type);
          const subRow = count.bump(time, "subagent", role);
          rows.push(subRow);
          codexSpawns.push({ session: sessionId, role, row: subRow, from: Date.parse(time) });
        }
        for (const skill of new Set([...input.matchAll(/([^\s/'"`]+)\/SKILL\.md\b/g)].map((m) => m[1]))) {
          const skillRow = count.bump(time, "skill", name(skill));
          rows.push(skillRow);
          pendingSkills.push({ call, row: skillRow });
        }
        if (call) calls.set(call, rows);
      } else if (line?.type === "response_item" && p.type === "message" && p.role === "user") {
        const id = typeof p.id === "string" ? p.id : void 0;
        if (id && messages.has(id)) continue;
        if (id) messages.add(id);
        pendingTools = [];
        let loaded;
        for (const part of Array.isArray(p.content) ? p.content : []) {
          const skill = typeof part?.text === "string" ? /^<skill>\s*<name>([^<]+)<\/name>/.exec(part.text)?.[1] : void 0;
          if (skill) loaded = count.bump(time, "skill", name(skill));
        }
        skills = loaded ? [{ call: void 0, row: loaded }] : [];
        pendingSkills = [];
      } else if (line?.type === "response_item" && (p.type === "custom_tool_call_output" || p.type === "function_call_output")) {
        const tool = typeof p.call_id === "string" ? toolNames.get(p.call_id) : void 0;
        if (tool !== void 0) measured?.result("codex", codexFolder, sessionId, tool, resultChars(p.output), p.call_id);
        const first = Array.isArray(p.output) ? p.output[0] : void 0;
        const text = first?.text;
        if (typeof text !== "string" || !text.startsWith("Script failed")) continue;
        if (typeof p.call_id === "string") {
          pendingSkills = pendingSkills.filter((s) => s.call !== p.call_id);
          skills = skills.filter((s) => s.call !== p.call_id);
        }
        for (const row of calls.get(p.call_id) ?? []) row.errors++;
        if (calls.has(p.call_id)) calls.set(p.call_id, []);
      }
    }
    if (isSubagent && parentRole && hasTokens(subSpent)) codexSubagents.push({ session: sessionId, role: parentRole, firstTime: subFirstTime, spent: subSpent });
  }
  const matchedCodex = /* @__PURE__ */ new Set();
  for (const sub of codexSubagents.toSorted((a, b) => (a.firstTime ?? Infinity) - (b.firstTime ?? Infinity))) {
    if (sub.firstTime === void 0) continue;
    const eligible = codexSpawns.filter((s) => !matchedCodex.has(s) && s.session === sub.session && s.role === sub.role && s.from <= sub.firstTime);
    if (!eligible.length) continue;
    const latestFrom = Math.max(...eligible.map((s) => s.from));
    const chosen = eligible.find((s) => s.from === latestFrom);
    addSpent(chosen.row, sub.spent);
    matchedCodex.add(chosen);
  }
  const [agHome, ...agJobs] = antigravityFolders();
  const conversations = !scanned("antigravity") ? [] : [
    ...entries(join(agHome, "brain"), false).map((id) => ({ root: agHome, id, job: false })),
    ...agJobs.flatMap((root) => {
      const worktree = readObject(join(root, "..", "..", "..", "job.json"))?.worktree;
      return files(root).sort().flatMap((path) => {
        const [top, id, ...rest] = path.split(sep);
        return top === "brain" && id && rest.join("/") === ".system_generated/logs/transcript_full.jsonl" ? [{ root, id, job: true, worktree }] : [];
      });
    })
  ];
  const Sqlite = conversations.some((c) => !c.job) ? await sqlite() : void 0;
  const agTokens = /* @__PURE__ */ new Map();
  const agSubLinks = [];
  const agWindows = /* @__PURE__ */ new Map();
  for (const { root, id, job, worktree } of conversations) {
    const file = join(root, "brain", id, ".system_generated", "logs", "transcript_full.jsonl");
    if (!recent(file)) continue;
    const folder = job ? typeof worktree === "string" ? worktree : void 0 : Sqlite && workspace(Sqlite, join(root, "conversations", `${id}.db`));
    if (skip("antigravity", folder)) continue;
    const session = name(id);
    const project = folder === void 0 ? "other" : folderOf(folder);
    read.push([project, session]);
    note(session, folder);
    const count = counter("antigravity", project, session);
    const window = measured?.transcript("antigravity", project, session, job ? "worker" : "session");
    agWindows.set(`${root}\0${id}`, window);
    let model;
    let activeSkill;
    const convSpent = zero();
    let open = [];
    for await (const step of records(file)) {
      const time = timeOf(step?.created_at);
      if (!time && step?.type === "PLANNER_RESPONSE") window?.skip();
      if (step?.type === "USER_INPUT") activeSkill = void 0;
      let spent;
      if (step?.type === "PLANNER_RESPONSE" || step?.type === "CHECKPOINT") {
        if (typeof step.model === "string" && NAME.test(step.model)) model = step.model;
        if (time && model && step.input_tokens !== void 0) {
          spent = { input_tokens: Number(step.input_tokens) || 0, output_tokens: Number(step.output_tokens) || 0, cache_creation_input_tokens: 0, cache_read_input_tokens: Number(step.cache_read_tokens) || 0 };
          count.spend(time.slice(0, 10), model, spent);
          if (step.type === "PLANNER_RESPONSE") window?.call(Date.parse(time), spent.input_tokens + spent.cache_read_input_tokens, 0, model);
          else window?.compaction();
          addSpent(convSpent, spent);
          if (step.type === "PLANNER_RESPONSE" && activeSkill) addSpent(activeSkill, spent);
        }
      }
      if (step?.type === "PLANNER_RESPONSE") {
        const toolRows = [];
        open = (Array.isArray(step.tool_calls) ? step.tool_calls : []).map((call) => {
          if (!time) return { rows: [] };
          const tool = name(call?.name);
          const path = call?.args?.Path;
          const toolRow = count.call(time, tool, JSON.stringify(call?.args ?? null));
          toolRows.push(toolRow);
          const rows = [toolRow];
          let subRow;
          let skillRow;
          if (tool === "invoke_subagent") {
            subRow = count.bump(time, "subagent", name(call?.args?.TypeName));
            rows.push(subRow);
          }
          if (tool === "read_file" && typeof path === "string" && basename(path) === "SKILL.md") {
            skillRow = count.bump(time, "skill", name(basename(dirname(path))));
            rows.push(skillRow);
          }
          return { tool, rows, subagent: subRow, skill: skillRow };
        });
        if (spent && toolRows.length) splitSpent(toolRows, spent);
      } else if (step?.type === "GENERIC") {
        const item = open.shift();
        if (item?.tool !== void 0) measured?.result("antigravity", project, session, item.tool, resultChars(step.content));
        if (item) {
          if (step.status === "ERROR") for (const row of item.rows) row.errors++;
          else if (item.skill) activeSkill = item.skill;
          if (item.subagent && typeof step.content === "string") {
            const child = /"conversationId"\s*:\s*"([\w.:@-]{1,100})"/.exec(step.content)?.[1];
            if (child) agSubLinks.push({ child: `${root}\0${child}`, row: item.subagent });
          }
        }
      }
    }
    if (hasTokens(convSpent)) agTokens.set(`${root}\0${id}`, { project, session, spent: convSpent });
  }
  const recorded = await sessionRepos();
  const repoOfFolder = /* @__PURE__ */ new Map();
  const repoOf = (session) => {
    if (recorded.has(session)) return recorded.get(session);
    for (const cwd of (cwds.get(session) ?? []).toReversed()) {
      if (!repoOfFolder.has(cwd)) repoOfFolder.set(cwd, usageRepo(cwd));
      const repo = repoOfFolder.get(cwd);
      if (repo !== void 0) return repo;
    }
    return null;
  };
  const shown = (text) => values["hash-projects"] ? createHash("sha256").update(text).digest("hex").slice(0, 12) : text;
  const kept = (folder, repo) => !filter || [folder, repo].some((n) => n !== null && (n.toLowerCase().includes(filter) || shown(n) === values.project));
  for (const { child, row } of agSubLinks) {
    agWindows.get(child)?.role(row.name);
    const found = agTokens.get(child);
    if (found && kept(found.project, repoOf(found.session))) addSpent(row, found.spent);
  }
  const sorted = (map) => [...map].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).flatMap(([, { agent, project, ...row }]) => {
    const repo = repoOf(row.session);
    return kept(project, repo) ? [{ agent, project: shown(project), repo: repo === null ? null : shown(repo), ...row }] : [];
  });
  const marked = (row) => ({ ...row, reviewer: below(cwds.get(row.session)?.[0]) });
  const usageRows = sorted(usage).map(marked);
  const tokenRows = sorted(tokens).map(marked);
  const callsMap = /* @__PURE__ */ new Map();
  for (const r of usageRows) {
    const key = [r.agent, r.repo ?? "", r.repo === null ? "0" : "1", r.kind, r.name].join("\0");
    let entry = callsMap.get(key);
    if (!entry) {
      entry = { row: { agent: r.agent, repo: r.repo, kind: r.kind, name: r.name, count: 0, errors: 0, sessions: 0, last_used: r.last_used, ...zero() }, seen: /* @__PURE__ */ new Set() };
      callsMap.set(key, entry);
    }
    entry.row.count += r.count;
    entry.row.errors += r.errors;
    entry.seen.add(`${r.agent}\0${r.project}\0${r.session}`);
    entry.row.sessions = entry.seen.size;
    if (r.last_used > entry.row.last_used) entry.row.last_used = r.last_used;
    addSpent(entry.row, r);
  }
  const callRows = [...callsMap].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, { row }]) => row);
  const waits = /* @__PURE__ */ new Map();
  for (const row of usage.values()) for (const [a, b] of row.ci_waits ?? []) (waits.get(row.session) ?? waits.set(row.session, []).get(row.session)).push([Date.parse(a), Date.parse(b)]);
  const contextRows = measured?.rows((project, session) => {
    const repo = repoOf(session);
    return kept(project, repo) ? { project: shown(project), repo: repo === null ? null : shown(repo) } : null;
  }, (t) => (t.role === "session" || t.role === "worker") && below(cwds.get(t.session)?.[0]) ? "reviewer" : t.role, (session) => waits.get(session) ?? []);
  const report = {
    schema_version: SCHEMA_VERSION,
    since: values.since === "all" ? null : new Date(from).toISOString(),
    files: read.filter(([folder, session]) => kept(folder, repoOf(session))).length,
    sessions: new Set([...usageRows, ...tokenRows].map((row) => `${row.agent}\0${row.project}\0${row.session}`)).size,
    skipped_lines: skipped,
    usage: usageRows,
    calls: callRows,
    tokens: tokenRows,
    ...contextRows
  };
  check(report);
  console.log(values.json ? JSON.stringify(report, null, 2) : markdown(report));
}
async function sessionRepos() {
  const repos = /* @__PURE__ */ new Map();
  for await (const text of lines(join(stateFolder(), "sessions.jsonl"))) {
    const line = parsed(text);
    if (typeof line?.session === "string" && NAME.test(line.session) && typeof line.repo === "string" && USAGE_REPO.test(line.repo)) repos.set(line.session, line.repo.toLowerCase());
  }
  return repos;
}
function check(value) {
  if (Array.isArray(value)) value.forEach(check);
  else if (value && typeof value === "object") for (const [key, inner] of Object.entries(value)) {
    if (!ALLOWED.has(key)) throw new Error(`scan: the output key ${key} is not on the allowlist`);
    check(inner);
  }
}
function markdown(report) {
  const scope = report.since ? `since ${report.since}` : "all time";
  if (!report.usage.length) return `No tool, skill or subagent use in Claude Code, Codex or Antigravity transcripts (${scope}).`;
  const totals = /* @__PURE__ */ new Map();
  for (const row of report.usage) {
    const key = `${row.agent}\0${row.kind}\0${row.name}`;
    const total = totals.get(key) ?? { agent: row.agent, kind: row.kind, name: row.name, count: 0, errors: 0 };
    total.count += row.count;
    total.errors += row.errors;
    totals.set(key, total);
  }
  const lines2 = [`Agent usage (${scope}): ${report.sessions} sessions, ${report.files} transcript files, ${report.skipped_lines} unreadable lines skipped.`, "", "| Kind | Name | Agent | Uses | Errors |", "| --- | --- | --- | --- | --- |"];
  for (const kind of ["tool", "skill", "subagent"]) {
    const top = [...totals.values()].filter((t) => t.kind === kind).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.agent < b.agent ? -1 : 1)).slice(0, 10);
    for (const t of top) lines2.push(`| ${kind} | ${t.name} | ${AGENT_NAMES[t.agent]} | ${t.count} | ${t.errors} |`);
  }
  if (report.startup && report.cache_rewrites && report.tool_results) lines2.push(...contextMarkdown({ startup: report.startup, cache_rewrites: report.cache_rewrites, tool_results: report.tool_results }, (agent) => AGENT_NAMES[agent]));
  return lines2.join("\n");
}
const args = process.argv.slice(2);
try {
  if (args.includes("--help")) console.log(HELP);
  else {
    const { features, monitor, error } = hookSettings();
    if (error !== void 0) throw new Refused(`the config could not be resolved: ${error.split("\n")[0]}`);
    if (!monitor.scripts) throw new Refused("monitor.scripts is off: turn it on with cedarloom config set monitor.scripts true");
    await scan(args, features.scores, monitor.context);
  }
} catch (error) {
  if (!(error instanceof Refused) && !(error instanceof TypeError && "code" in error)) throw error;
  console.error(`scan: ${error.message}`);
  process.exitCode = 1;
}
