import { program } from "../../core/git.mjs";
import { boundedReset, converse, iso, isObject, lastJson, nextClock, percent, reading, text, TEXT_PREFIX, unknown } from "./usage.mjs";
const flags = ({ mode, model, effort }) => [...mode === void 0 ? [] : ["--permission-mode", mode], ...model === void 0 ? [] : ["--model", model], ...effort === void 0 ? [] : ["--effort", effort]];
function parseClaudeUsage(answer) {
  const limits = isObject(answer) && answer["rate_limits_available"] === true ? answer["rate_limits"] : void 0;
  if (!isObject(limits)) throw new Error("claude has no plan rate limits for the signed-in account");
  const window = (w, key) => {
    if (w === void 0 || w === null) return null;
    if (!isObject(w) || !percent(w[key])) throw new Error("claude sent a window without a percentage");
    return { pct: w[key], resetsAt: iso(w["resets_at"], "claude") };
  };
  const models = {};
  for (const l of Array.isArray(limits["limits"]) ? limits["limits"] : []) {
    if (!isObject(l) || l["kind"] !== "weekly_scoped" || !isObject(l["scope"]) || !isObject(l["scope"]["model"])) continue;
    const model = l["scope"]["model"]["display_name"];
    if (typeof model !== "string" || !model) throw new Error("claude sent a model window without a name");
    models[model.toLowerCase()] = { five: null, seven: window(l, "percent") };
  }
  const five = window(limits["five_hour"], "utilization"), seven = window(limits["seven_day"], "utilization");
  return { agent: "claude", id: "signed-in", active: true, disabled: false, status: five && seven ? "ok" : "no_data", age: 0, five, seven, models };
}
const USAGE_ARGS = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--setting-sources", "user", "--strict-mcp-config", "--settings", '{"disableAllHooks":true}'];
const claudeUsage = (file) => converse(file, USAGE_ARGS, process.env, "claude", { type: "control_request", request_id: "usage", request: { subtype: "get_usage", skip_behaviors: true } }, (message) => {
  const response = message["type"] === "control_response" && isObject(message["response"]) && message["response"]["request_id"] === "usage" ? message["response"] : void 0;
  if (!response) return void 0;
  if (response["subtype"] !== "success") throw new Error("claude refused the usage read");
  return response["response"] ?? null;
});
async function readUsage() {
  const file = program("claude");
  return file ? reading("claude", "claude get_usage", async () => [parseClaudeUsage(await claudeUsage(file))]) : unknown("claude", "claude get_usage", "claude is not on PATH");
}
const LIMIT = /You['’]ve\s+hit\s+your\s+(?:(?:session|weekly|usage|opus|sonnet|haiku|fable)\s+)?limit\b/i;
const ANCHORED_LIMIT = new RegExp(`^${LIMIT.source}`, "i");
const TEXT_LIMIT = new RegExp(`${TEXT_PREFIX}${LIMIT.source}`, "gi");
const RESETS = /\bresets\s+(?:(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s+)?(\d{1,2})(?::(\d{2}))?\s?(am|pm)\b(?:\s*\(([^)]+)\))?/i;
function limitMessage(said, at, anchored) {
  let index = -1;
  if (anchored) {
    if (!ANCHORED_LIMIT.test(said)) return null;
    index = 0;
  } else {
    for (const hit of said.matchAll(TEXT_LIMIT)) index = hit.index;
    if (index < 0) return null;
  }
  const m = RESETS.exec(said.slice(index));
  const local = !m?.[5] || m[5] === Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parsed = m && local ? nextClock(at, Number(m[2]), Number(m[3] ?? 0), m[4], m[1]) : null;
  return { resetsAt: boundedReset(parsed, at) };
}
const claude = {
  program: "claude",
  token: { key: "claudeToken", env: "CLAUDE_CODE_OAUTH_TOKEN" },
  flags,
  args: (w, how, text2, extra = []) => [...how === "print" ? ["-p", "--output-format", "json"] : [], ...flags(w), ...extra, text2],
  // Read-only by its tools: it reads, greps and globs, and starts no MCP server, whose tools --tools does not cover.
  reviewRun: (model, effort) => ["claude", "-p", "--output-format", "json", "--strict-mcp-config", "--tools", "Read,Grep,Glob", ...flags({ agent: "claude", model, ...effort === void 0 ? {} : { effort } })],
  // The text of its last result object that is no error.
  reviewAnswer: (output) => {
    const r = lastJson(output, (v) => v["type"] === "result");
    return r?.["is_error"] !== true && typeof r?.["result"] === "string" ? r["result"] : null;
  },
  prompt: (text2) => text2,
  // The last result object, with is_error; only this error record counts, never the model's own text.
  limitOf: (output, at) => {
    const r = lastJson(output, (v) => v["type"] === "result");
    return limitMessage(r?.["is_error"] === true ? text(r["result"]) : "", at, true);
  },
  limitInText: (output, at) => limitMessage(output, at, false),
  readUsage,
  // A branch's hooks refuse a Codex worker only.
  refuseBranchHooks: () => {
  }
};
export {
  claude,
  parseClaudeUsage
};
