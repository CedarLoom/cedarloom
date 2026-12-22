import { execFileSync } from "node:child_process";
import { program } from "../../core/git.mjs";
import { agyInstall } from "./installs.mjs";
import { blank, boundedReset, call, iso, isObject, json, lastJson, LIST_MS, reading, text, TEXT_PREFIX, unknown } from "./usage.mjs";
const flags = ({ mode, model }) => [...mode === "auto" ? ["--mode", "auto"] : mode === "bypassPermissions" ? ["--dangerously-skip-permissions"] : [], ...model === void 0 ? [] : ["--model", model]];
function parseAgyUsage(usageText, modelsText) {
  const doc = json(usageText, "agy usage");
  const groups = isObject(doc) && isObject(doc["command"]) && isObject(doc["command"]["data"]) ? doc["command"]["data"]["groups"] : void 0;
  if (!isObject(doc) || doc["status"] !== "SUCCESS" || !Array.isArray(groups)) throw new Error("agy usage printed no groups");
  const slugs = modelsText.split("\n").flatMap((line) => {
    const m = /^(\S+)\t(.+)$/.exec(line);
    return m ? [{ slug: m[1].toLowerCase(), name: m[2].trim() }] : [];
  });
  const models = {};
  for (const g of groups) {
    if (!isObject(g) || !Array.isArray(g["buckets"])) throw new Error("agy usage printed a group without buckets");
    const windows = blank();
    for (const b of g["buckets"]) {
      if (!isObject(b) || typeof b["remaining_fraction"] !== "number" || !(b["remaining_fraction"] >= 0 && b["remaining_fraction"] <= 1)) throw new Error("agy usage printed a bucket without a remaining fraction");
      const window = { pct: (1 - b["remaining_fraction"]) * 100, resetsAt: iso(b["reset_time"], "agy usage") };
      if (b["window"] === "5h") windows.five = window;
      else if (b["window"] === "weekly") windows.seven = window;
    }
    const listed = /Models within this group:\s*([^\n]*)/.exec(String(g["description"] ?? ""))?.[1]?.split(",").map((n) => n.trim()) ?? [];
    const group = typeof g["name"] === "string" ? { group: g["name"] } : {};
    for (const { slug, name } of slugs) if (listed.includes(name) || listed.includes(name.replace(/\s*\([^)]*\)$/, ""))) models[slug] = { ...windows, ...group };
  }
  if (!Object.keys(models).length) throw new Error("agy usage matched no model of agy models");
  return { agent: "antigravity", id: "signed-in", active: true, disabled: false, status: "ok", age: 0, five: null, seven: null, models };
}
async function readUsage() {
  const agy = program("agy");
  return agy ? reading("antigravity", "agy usage", async () => {
    const [usage, models] = await Promise.all([call(agy, ["usage", "--json"]), call(agy, ["models"])]);
    return [parseAgyUsage(usage, models)];
  }) : unknown("antigravity", "agy usage", "agy not on PATH");
}
const REVIEW_PROMPT = "Read the file review.txt in the current folder in full with your file read tool, not a shell command. It holds a review brief and then the diff to review, which is all this run gets: it denies every other tool, and a denied tool ends it with no review. So read no other file and run no command, even where the brief asks for one, and name in the review what you could not check. Do what the brief asks and reply with the review as text: write no plan or other file.";
const LIMIT = /TerminalQuotaError|(?:You\s+have\s+)?exhausted\s+your\s+capacity|(?:Individual\s+)?quota\s+reached/i;
const TEXT_LIMIT = new RegExp(`${TEXT_PREFIX}(?:RESOURCE_EXHAUSTED:\\s*)?(?:${LIMIT.source})`, "gi");
const RESETS = /\breset(?:s)?\s+(?:after|in)\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i;
function limitMessage(said, at, fromText) {
  let hit;
  let prevEnd = 0;
  for (const m2 of said.matchAll(fromText ? TEXT_LIMIT : new RegExp(LIMIT.source, "gi"))) {
    if (hit) prevEnd = hit.index + hit[0].length;
    hit = m2;
  }
  if (!hit) return null;
  if (!/TerminalQuotaError|quota\s+reached/i.test(hit[0])) {
    const matchStart = said[hit.index] === "\n" ? hit.index + 1 : hit.index;
    const blank2 = said.lastIndexOf("\n\n", matchStart);
    const blockStart = Math.max(prevEnd, blank2 < 0 ? 0 : blank2 + 2);
    const lineEnd = said.indexOf("\n", hit.index + hit[0].length);
    if (/RetryableQuotaError/i.test(said.slice(blockStart, lineEnd < 0 ? void 0 : lineEnd))) return null;
  }
  const m = RESETS.exec(said.slice(hit.index));
  const wait = m && (m[1] || m[2] || m[3]) ? ((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 1e3 : null;
  return { resetsAt: wait === null ? null : boundedReset(at + wait, at) };
}
const antigravity = {
  program: "agy",
  token: { key: "antigravityToken", env: "GEMINI_API_KEY", experimental: true },
  models: async (file) => {
    const out = execFileSync(file, ["models"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: LIST_MS, killSignal: "SIGKILL", windowsHide: true });
    return out.split("\n").flatMap((line) => /^(\S+)\t/.exec(line)?.[1] ?? []);
  },
  flags,
  // agy's -p takes the prompt as its value.
  args: (w, how, text2) => [...how === "print" ? ["--output-format", "json"] : [], ...flags(w), how === "print" ? "-p" : "-i", text2],
  prompt: (text2) => text2,
  // agy takes its prompt as an argument, never from stdin, so the reviewer reads review.txt itself. Plan mode is read-only: it denies a
  // command or a file write even where the user's settings allow it.
  reviewRun: (model, effort) => ["agy", "--output-format", "json", "--mode", "plan", "--model", model, ...effort === void 0 ? [] : ["--effort", effort], "-p", REVIEW_PROMPT],
  // The response of its last object that has one.
  reviewAnswer: (output) => {
    const r = lastJson(output, (v) => typeof v["response"] === "string");
    return typeof r?.["response"] === "string" ? r["response"] : null;
  },
  // Its last JSON object's error names a model it does not offer now: agy's list of models changes by itself, so the next candidate runs.
  unoffered: (output) => /is not recognized as a known model/.test(text(lastJson(output, () => true)?.["error"])),
  // The error of its last JSON object; only this error record counts, never the model's own text.
  limitOf: (output, at) => {
    const last = lastJson(output, () => true)?.["error"];
    const e = typeof last === "object" && last !== null ? last : typeof last === "string" ? { message: last } : void 0;
    if (!e || e["type"] === "RetryableQuotaError") return null;
    return limitMessage(`${text(e["type"])}
${text(e["message"])}`, at, false);
  },
  limitInText: (output, at) => limitMessage(output, at, true),
  readUsage,
  // A branch's hooks refuse a Codex worker only.
  refuseBranchHooks: () => {
  },
  refuseHooksOff: () => {
    const install = agyInstall(process.env);
    if (!install?.enabled) throw new Error(`an Antigravity worker would run without the CedarLoom hooks, the guard among them: ${install ? "turn the plugin on with agy plugin enable cedarloom" : "agy plugin list --json names no cedarloom plugin: install it with cedarloom setup"}`);
  }
};
export {
  antigravity,
  parseAgyUsage
};
