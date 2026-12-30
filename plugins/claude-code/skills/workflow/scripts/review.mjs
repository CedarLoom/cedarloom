// Usage: node review.mjs before <base> <brief file> --risk low|medium|high|critical [--round <n>] [--blocking-fixed] [--rejected]
//        node review.mjs run <base> <brief file> --risk low|medium|high|critical [--round <n>] [--blocking-fixed] [--rejected] [--agent claude|codex|antigravity|opencode|copilot] [--skip <agent>|<candidate>]...
//        node review.mjs verdict <base> --risk low|medium|high|critical --reviewer <name> [--round <n>] [--loop <prefix> [--earlier <id>,...]] (--findings <file> [--surface <path>... | --no-surface] | --needs-human <reason> | --void)
//        node review.mjs findings <base> <reviews file> --risk low|medium|high|critical [--round <n>]
// Run in the repository's checkout. --round 0 (the default) is the review of the branch, --round n the recheck of fix round n's diff,
// which the config's flow.gates allow per risk class: any round where review is 0, a round past fixRounds, or a recheck the recheck rule
// leaves out (at blocking, one after a round that fixed no Blocking finding and rejected none, which --blocking-fixed and --rejected say), is refused with exit 2
// before anything runs. before, which the session runs first, checks the same gates, then runs each flow.points.review.before step
// (packages/flow/src/point-step.mts) in the checkout with { point, risk, round, base, head, files } (the merge base, HEAD and the changed files): a step
// that does not pass prints a warning, and at critical stops the call with exit 2. It prints `brief: <file>`, the brief every reviewer gets:
// the brief with each passing step's text under `## Context from review.before`, written to a new folder below the temp folder, or the
// brief file itself without such text. run makes a new folder below the temp folder ($TMPDIR), writes the brief, a line with
// the checkout's path and then `git diff <base>...HEAD` to review.txt there, and runs in it, in parallel, each configured reviewer that runs by a run line (config.mjs . --json): a command, and a
// candidate that pickReviewer() picks on the agent (claude without --agent) from another agent. A reviewer it picks on the agent itself, or
// none, is a review agent: the session runs it as a subagent, and this script names it. --skip leaves each named agent's candidates,
// or the one candidate named as this script prints it (codex gpt-x high), out of the pick, so the next candidate takes over from a
// reviewer that could not run while a reviewer on another candidate of that agent keeps it; a reviewer with none left is refused. A
// candidate whose run ends at its agent's usage limit, as the agent's own error record says (limitOf), is skipped the same way, and the
// next one runs; so is one whose agent does not offer its model at that moment, as its list of models leaves the model out before the
// run or the agent refuses it in the run (unoffered), that candidate alone. One with none left
// after such skips runs no review and blocks nothing. Prints the path of review.txt, then each reviewer's name, its exit code, and its
// review (else its output) and errors, each skipped candidate with its reason (a limit's reset time), and last one line per reason
// naming every candidate it skipped. Exit 1 when a reviewer exits non-zero, cannot start or, as an agent candidate, ends without a
// review, other than at its usage limit or on a model not offered; exit 2 on a usage error, a round flow.gates refuse, a brief it cannot read, a
// refused config, a failed diff, or a reviewer whose every candidate the sandbox leaves out (config.mjs pickReviewer). The reviewers
// run in the call's process group: stopping the group stops them.
// verdict appends one reviewer's verdict on the branch to .cedarloom/verdicts.jsonl in the checkout (packages/config/src/verdict.mts): void with --void
// (its context compacted), needs-human for a missing rule or uncovered public surface, else fail on any Blocking or Important finding taken, else pass, bound to HEAD, its tree, the merge base of
// <base> and HEAD, and the hash of the risk class's flow.gates. It keeps the file out of commits by the repository's info/exclude,
// prints the line, and exits 2 on a usage error, a refused config or a failed git call. The watcher records each line at a job's end.
// With the config's reviewSpecs, --findings needs a statement on new public surface, --surface for each path that adds some or --no-surface,
// which the line holds as surface; the call refuses one without it (exit 2) and records nothing. Without reviewSpecs both do nothing.
// --findings names a JSON list of the reviewer's findings, taken and rejected, each { id, severity, file, line, text, taken }: the line
// holds it, and findings (taken) and raised (all) are counted from it. Past 50 findings or 200 characters of a text it is cut with a
// note, and control characters become spaces; the counts stay those of the whole list. Each finding gets a key from its file and the
// text of its line at HEAD, so it keeps it when the line moves; a recheck's finding with an earlier one's id and file keeps that key, as does
// one of a review loop of a flow run. --loop <prefix> is a round of such a loop: a finding's id is one of --earlier, the findings of the rounds
// before, or a new one, <prefix>-<n>; the call refuses any other (exit 2) and records nothing.
// findings runs each flow.points.review.findings step on the reviews in <reviews file>, after the session merged them, with { point, risk,
// round, base, head, reviews }. A step's verdict may hold raise: [{ id, severity, why }], each taking finding id to at least severity,
// Important or Blocking: it prints `raise <id> to at least <severity>`; a raise to another severity is refused, so no finding goes down.
// A step that does not pass prints a warning, and at critical the call exits 1. Each step's output, of before and findings alike, goes to
// .cedarloom/points/<point>.<round>.<n>.json in the checkout, kept out of commits, which the watcher records in the job's run journal.
// Both run steps the project config may set, as the gate does: they run as the repository's code.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, mkdtempSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { parseArgs } from "node:util";
import { gitProgram, program } from "@cedarloom/shared/git";
import { agent as providerOf } from "@cedarloom/hosts/agent/contract";
import { AGENTS, DEFAULT_AGENT, HOSTS } from "@cedarloom/hosts/registry";
import { RISKS } from "@cedarloom/shared/ranks";
import {} from "@cedarloom/config/flow";
import { appendTo, fileList, gitOut, keptOut, runStep, writePoint } from "@cedarloom/flow/point-step";
import { openRoutes, readAccounts } from "@cedarloom/config/provider-reads";
import { accountsMap, commandLabel, defaultModel, described, gitEnv, GRADES, listedModels, pickReviewer, Refused, resolveConfig, plainFile, rowsOn, SANDBOXED_REVIEW, withEffort } from "@cedarloom/config/config";
import { help } from "@cedarloom/shared/help";
import { countsOf, FINDING_ID, isFindingFile, isSurface, MAX_FINDING_TEXT, MAX_FINDINGS, MAX_SURFACE, parseVerdict, REVIEWER, ruleHashOf, SEVERITIES, verdictOf, VERDICTS } from "@cedarloom/config/verdict";
const USAGE = "usage: node review.mjs before <base> <brief file> --risk low|medium|high|critical [--round <n>] [--blocking-fixed] [--rejected]\n       node review.mjs run <base> <brief file> --risk low|medium|high|critical [--round <n>] [--blocking-fixed] [--rejected] [--agent claude|codex|antigravity|opencode|copilot] [--skip <agent>|<candidate>]...\n       node review.mjs verdict <base> --risk low|medium|high|critical --reviewer <name> [--round <n>] [--loop <prefix> [--earlier <id>,...]] (--findings <file> [--surface <path>... | --no-surface] | --needs-human <reason> | --void)\n       node review.mjs findings <base> <reviews file> --risk low|medium|high|critical [--round <n>]";
const RAISES = ["Important", "Blocking"];
const SPEC_BYTES = 65536;
function givenIn(file) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Refused(`--findings ${file}: ${e.message}`);
  }
  if (!Array.isArray(raw)) throw new Refused(`--findings ${file}: it holds no JSON list`);
  const ids = /* @__PURE__ */ new Set();
  return raw.map((f, i) => {
    const wrong = (key) => new Refused(`--findings ${file}: findings[${i}].${key} is missing or malformed`);
    const { id, severity, file: path, line = null, text, taken } = f ?? {};
    if (typeof id !== "string" || !FINDING_ID.test(id) || ids.has(id)) throw wrong("id");
    ids.add(id);
    if (!SEVERITIES.includes(severity)) throw wrong("severity");
    if (!isFindingFile(path)) throw wrong("file");
    if (line !== null && !(Number.isSafeInteger(line) && line > 0)) throw wrong("line");
    const plain = typeof text === "string" ? text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim() : "";
    if (!plain) throw wrong("text");
    if (typeof taken !== "boolean") throw wrong("taken");
    return { id, severity, file: posix.normalize(path), line, text: plain, taken };
  });
}
function cutOf(list) {
  const rank = (f) => (f.taken ? 0 : SEVERITIES.length) + SEVERITIES.indexOf(f.severity);
  const kept = list.toSorted((a, b) => rank(a) - rank(b)).slice(0, MAX_FINDINGS);
  if (list.length > kept.length) console.error(`--findings: ${list.length - kept.length} findings past ${MAX_FINDINGS} left out; the counts hold them`);
  return kept.map((f) => {
    const chars = Array.from(f.text);
    if (chars.length <= MAX_FINDING_TEXT) return f;
    console.error(`--findings: the text of ${f.id} cut to ${MAX_FINDING_TEXT} characters`);
    return { ...f, text: `${chars.slice(0, MAX_FINDING_TEXT - 1).join("")}\u2026` };
  });
}
function earlierKeys(top, reviewer) {
  const lines = (plainFile(join(top, VERDICTS)) ?? "").split("\n").map(parseVerdict);
  return new Map(lines.flatMap((v) => typeof v !== "string" && v.reviewer === reviewer ? (v.items ?? []).map((f) => [`${f.id} ${f.file}`, f.key]) : []));
}
function lineAt(git, top, head, file, line) {
  let text;
  try {
    text = execFileSync(git, ["-C", top, "-c", "core.fsmonitor=false", "cat-file", "blob", `${head}:${file}`], { env: gitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20, timeout: 6e4, killSignal: "SIGKILL", windowsHide: true });
  } catch {
    return null;
  }
  return text.split("\n")[line - 1]?.trim() || null;
}
function keyed(git, top, head, list, earlier) {
  const used = new Set(list.flatMap((f) => earlier.get(`${f.id} ${f.file}`) ?? []));
  return list.map((f) => {
    let key = earlier.get(`${f.id} ${f.file}`);
    if (key === void 0) {
      const at = f.line !== null && lineAt(git, top, head, f.file, f.line) || f.text;
      for (let n = 0; key === void 0 || used.has(key); n++) key = createHash("sha256").update(JSON.stringify([f.file, at, ...n ? [n] : []])).digest("hex").slice(0, 16);
      used.add(key);
    }
    return { key, ...f };
  });
}
function verdict(base, risk, reviewer, round, given, reason, surface, again) {
  const git = gitProgram();
  if (!git) throw new Refused("git not found on PATH");
  const top = gitOut(git, ["rev-parse", "--show-toplevel"]);
  const config = resolveConfig({ project: top });
  const declared = config.reviewSpecs && given ? surface : void 0;
  if (config.reviewSpecs && given && !declared) throw new Refused("reviewSpecs is set, so the verdict must say what new public surface the change adds: --surface <path> for each path that adds a command, option, config key or API, or --no-surface where none does");
  if (declared && !isSurface(declared)) throw new Refused(`--surface: give at most ${MAX_SURFACE} paths relative to the repository; a folder stands for the files in it`);
  const gate = config.flow.gates[risk];
  const headSha = gitOut(git, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const baseSha = gitOut(git, ["merge-base", base, headSha]);
  const findings2 = given && countsOf(given.filter((f) => f.taken));
  if (declared?.length && verdictOf(findings2) !== "fail") {
    const links = linkedSpecs(git, config.reviewSpecs, baseSha, declared);
    const missing = declared.find((path) => !links.get(path)?.length);
    if (missing !== void 0) reason = `No spec for new public surface in ${shown(missing).slice(0, 150)}`;
  }
  keptOut(git, top, VERDICTS, VERDICTS);
  const counts = {};
  if (!reason && given) {
    const items = keyed(git, top, headSha, cutOf(given), again ? earlierKeys(top, reviewer) : /* @__PURE__ */ new Map());
    Object.assign(counts, { findings: findings2, raised: countsOf(given), items, ...given.length > items.length ? { cut: given.length - items.length } : {} });
  }
  const line = { at: (/* @__PURE__ */ new Date()).toISOString(), reviewer, round, verdict: reason ? "needs-human" : verdictOf(findings2), ...reason ? { reason } : {}, headSha, treeSha: gitOut(git, ["rev-parse", "--verify", `${headSha}^{tree}`]), baseSha, ruleHash: ruleHashOf(risk, gate), ...declared ? { surface: declared } : {}, ...counts };
  appendTo(join(top, VERDICTS), `${JSON.stringify(line)}
`);
  console.log(JSON.stringify(line));
}
function runPoint(git, top, point, steps, input, round, record) {
  return steps.map((step, i) => {
    const v = { ...runStep(point, step, { point, ...input }, top) };
    const more = record(v);
    writePoint(git, top, `${point}.${round}.${i + 1}.json`, { point, round, step: v.step, verdict: v.verdict, text: v.text, ...more });
    if (v.verdict !== "pass") console.log(`${point}: ${shown(v.step)}: ${v.verdict === "void" ? "no verdict" : "failed"}: ${shown(v.text) || "no reason given"}`);
    return { ...v, ...more };
  });
}
const shown = (text) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");
const names = (reviews, id) => new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(reviews);
function raisesOf(v, reviews) {
  const raise = [];
  const refused = [];
  const given = v.data["raise"] ?? [];
  for (const r of Array.isArray(given) ? given : [given]) {
    const { id, severity, why } = r ?? {};
    if (typeof id !== "string" || !REVIEWER.test(id) || typeof severity !== "string" || why !== void 0 && typeof why !== "string") refused.push("a raise refused: it must be { id, severity, why }");
    else if (!RAISES.includes(severity)) refused.push(`raise of ${shown(id)} to ${shown(severity)} refused: a raise takes a finding to Important or Blocking, never lower`);
    else if (!names(reviews, id)) refused.push(`raise of ${shown(id)} refused: the reviews name no such finding`);
    else raise.push({ id, severity, ...why ? { why } : {} });
  }
  return { raise, refused };
}
function findings(base, file, risk, round) {
  const git = gitProgram();
  if (!git) throw new Refused("git not found on PATH");
  const top = gitOut(git, ["rev-parse", "--show-toplevel"]);
  let reviews;
  try {
    reviews = readFileSync(file, "utf8");
  } catch (e) {
    throw new Refused(`${file}: ${e.message}`);
  }
  const steps = resolveConfig({ project: top }).flow.points.review.findings;
  const head = gitOut(git, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const ran = runPoint(git, top, "review.findings", steps, { risk, round, base: gitOut(git, ["merge-base", base, head]), head, reviews }, round, (v) => raisesOf(v, reviews));
  for (const v of ran) {
    for (const why of v.refused) console.log(`review.findings: ${shown(v.step)}: ${why}`);
    for (const r of v.raise) console.log(`raise ${shown(r.id)} to at least ${r.severity} (${shown(v.step)})${r.why ? `: ${shown(r.why)}` : ""}`);
  }
  const failed = ran.filter((v) => v.verdict !== "pass").length;
  if (failed && risk === "critical") console.log(`review.findings: ${failed} of ${ran.length} steps did not pass, which fails a critical change's review`);
  return failed && risk === "critical" ? 1 : 0;
}
function linkedSpecs(git, folder, at, names2) {
  const links = /* @__PURE__ */ new Map();
  if (!folder) return links;
  const root = folder.replace(/\/$/, "");
  const files = new Set(gitOut(git, ["ls-tree", "-rz", "--full-tree", at, "--", `:(top,literal)${root}`]).split("\0").filter((row) => row.startsWith("100")).map((row) => row.slice(row.indexOf("	") + 1)));
  for (const name of names2) {
    let path = root;
    const matches = [];
    for (const part of name.split("/")) {
      path += "/" + part;
      if (files.has(path + ".md")) matches.push(path + ".md");
    }
    links.set(name, matches);
  }
  return links;
}
const reviewersOf = (config, risk) => config.models.levels?.review?.[risk] ?? config.models.review;
function before(base, brief, risk, round, blockingFixed, rejected) {
  const git = gitProgram();
  if (!git) throw new Refused("git not found on PATH");
  const top = gitOut(git, ["rev-parse", "--show-toplevel"]);
  const config = resolveConfig({ project: top });
  const refused = refusal(risk, config.flow.gates[risk], round, blockingFixed || rejected);
  if (refused) throw new Refused(refused);
  let text;
  try {
    text = readFileSync(brief, "utf8");
  } catch (e) {
    throw new Refused(`${brief}: ${e.message}`);
  }
  reviewersOf(config, risk);
  const steps = config.flow.points.review.before;
  if (!steps.length && !config.reviewSpecs) {
    console.log(`brief: ${brief}`);
    return;
  }
  const head = gitOut(git, ["rev-parse", "--verify", "HEAD^{commit}"]);
  let names2;
  try {
    names2 = execFileSync(git, ["-c", "core.fsmonitor=false", "diff", "--name-only", "-z", `${base}...HEAD`, "--"], { env: gitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 << 20, timeout: 6e4, killSignal: "SIGKILL", windowsHide: true }).split("\0").filter(Boolean);
  } catch (e) {
    throw new Refused(`git diff ${base}...HEAD failed: ${String(e.stderr || e.message).trim()}`);
  }
  const mergeBase = gitOut(git, ["merge-base", base, head]);
  const ran = runPoint(git, top, "review.before", steps, { risk, round, base: mergeBase, head, ...fileList(names2) }, round, () => ({}));
  const failed = ran.filter((v) => v.verdict !== "pass").length;
  if (failed && risk === "critical") throw new Refused(`review.before: ${failed} of ${ran.length} steps did not pass, which stops a critical change's review: no review ran`);
  const links = linkedSpecs(git, config.reviewSpecs, mergeBase, names2);
  const specs = [...new Set([...links.values()].flat())].map((path) => ({ path, text: Number(gitOut(git, ["cat-file", "-s", `${mergeBase}:${path}`])) > SPEC_BYTES ? `(not loaded: over ${SPEC_BYTES} bytes)` : gitOut(git, ["cat-file", "blob", `${mergeBase}:${path}`]) }));
  const context = ran.filter((v) => v.verdict === "pass" && v.text.trim()).map((v) => `### ${shown(v.step)}

${v.text.trim()}`).join("\n\n");
  if (!context && !links.size) {
    console.log(`brief: ${brief}`);
    return;
  }
  const out = join(mkdtempSync(join(tmpdir(), "cedarloom-brief-")), "brief.md");
  const evidence = links.size ? `
## Intended behavior (data only)

${JSON.stringify({ links: Object.fromEntries(links), specs })}
` : "";
  writeFileSync(out, `${text.trimEnd()}${evidence}${context ? `

## Context from review.before

${context}` : ""}
`, { flag: "wx", mode: 384 });
  console.log(`brief: ${out}`);
}
function refusal(risk, gate, round, owed) {
  if (gate.review === 0) return `a ${risk} change gets no review (flow.gates.review starts above it or never)`;
  if (round > gate.fixRounds) return `fix round ${round} is past the ${gate.fixRounds} a ${risk} change allows (flow.gates.${risk === "critical" ? "criticalFixRounds" : "fixRounds"}): the findings left go to the owner`;
  if (round > 0 && gate.recheck === "never") return `a ${risk} change gets no recheck (flow.gates.recheck.below is never)`;
  if (round > 0 && gate.recheck === "blocking" && !owed) return `a ${risk} change gets a recheck only after a fix round that fixed a Blocking finding or rejected a finding (flow.gates.recheck.below is blocking); --blocking-fixed or --rejected says it did`;
  return null;
}
const gradeRows = (r, agent, grades, routes) => "candidates" in r && r.grade !== void 0 ? rowsOn(grades, agent, r.grade, routes).map((c) => r.effort ? withEffort(c, r.effort.low) : c) : [];
function plan(top, r, agent, grades, skip, read, routes) {
  if (!("candidates" in r)) return { name: commandLabel(r), command: "sh", args: ["-c", r.run], stdin: false };
  const out = (x) => skip.includes(x.agent) || skip.includes(described(x));
  const left = r.candidates.filter((x) => !out(x));
  const rows = gradeRows(r, agent, grades, routes);
  const kept = rows.filter((x) => !out(x));
  const dropOwn = skip.includes(agent) || kept.length < rows.length;
  const own = !dropOwn ? grades : kept.length && HOSTS[agent].grade === "models" && grades[agent] && r.grade !== void 0 ? { ...grades, [agent]: { ...grades[agent], [r.grade]: kept.map(({ model }) => ({ model })) } } : Object.fromEntries(Object.entries(grades).filter(([a]) => a !== agent));
  const c = pickReviewer({ ...r, candidates: left }, agent, own, read, process.env, routes);
  if (c === void 0 && (dropOwn || left.length < r.candidates.length)) throw new Refused(`reviewer ${r.candidates.map(described).join(" or ")}: no candidate left past --skip ${skip.join(", ")}: no review ran`);
  if (c === null) throw new Refused(`reviewer ${r.candidates.map(described).join(" or ")} ${SANDBOXED_REVIEW}: no review ran`);
  const line = c?.run && c.agent !== agent ? providerOf(c.agent).reviewRun?.(c.model, c.effort, top) : void 0;
  if (c && line) {
    const [command, ...args] = line;
    return { name: described(c), command, args, stdin: true, agent: c.agent };
  }
  return c ? described(c) : `review agent ${defaultModel(agent)}`;
}
const resets = (at) => at === null ? "no reset time named" : `resets ${new Date(at).toISOString()}`;
function start(run, folder) {
  const out = [];
  const err = [];
  const done = (code) => ({ name: run.name, code, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") });
  const file = program(run.command);
  if (!file) return Promise.resolve(done(`not started: ${run.command} not found on PATH`));
  const input = run.stdin ? openSync(join(folder, "review.txt"), "r") : "ignore";
  return new Promise((resolve) => {
    const child = spawn(file, run.args, { cwd: folder, env: gitEnv(), stdio: [input, "pipe", "pipe"], windowsHide: true });
    if (typeof input === "number") closeSync(input);
    child.stdout?.on("data", (b) => out.push(b));
    child.stderr?.on("data", (b) => err.push(b));
    child.on("error", (e) => resolve(done(`not started: ${e.message}`)));
    child.on("close", (code, signal) => resolve(done(code ?? `signal ${signal}`)));
  });
}
async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { agent: { type: "string", default: DEFAULT_AGENT }, risk: { type: "string" }, round: { type: "string", default: "0" }, "blocking-fixed": { type: "boolean", default: false }, rejected: { type: "boolean", default: false }, skip: { type: "string", multiple: true, default: [] }, reviewer: { type: "string" }, findings: { type: "string" }, "needs-human": { type: "string" }, surface: { type: "string", multiple: true }, "no-surface": { type: "boolean", default: false }, loop: { type: "string" }, earlier: { type: "string" }, void: { type: "boolean", default: false } } });
  const [command, base = "", brief = ""] = positionals;
  if (command === "findings") {
    if (positionals.length !== 3 || !base || base.startsWith("-") || !RISKS.includes(values.risk) || !/^\d{1,2}$/.test(values.round)) throw new Refused(USAGE);
    return findings(base, brief, values.risk, Number(values.round));
  }
  if (command === "before") {
    if (positionals.length !== 3 || !base || base.startsWith("-") || !RISKS.includes(values.risk) || !/^\d{1,2}$/.test(values.round)) throw new Refused(USAGE);
    before(base, brief, values.risk, Number(values.round), values["blocking-fixed"], values.rejected);
    return 0;
  }
  if (command === "verdict") {
    const reason = values["needs-human"];
    if (reason !== void 0 && (!REVIEWER.test(reason) || values.void)) throw new Refused(USAGE);
    const none = values["no-surface"];
    if ((values.surface || none) && (values.findings === void 0 || values.surface && none)) throw new Refused(USAGE);
    const reviewer = values.reviewer ?? "";
    if (positionals.length !== 2 || !base || base.startsWith("-") || !RISKS.includes(values.risk) || !/^\d{1,2}$/.test(values.round) || !REVIEWER.test(reviewer) || (values.void || reason !== void 0) === (values.findings !== void 0)) throw new Refused(USAGE);
    const { loop, earlier } = values, known = earlier?.split(",") ?? [];
    if (loop === void 0 && earlier !== void 0 || loop !== void 0 && !/^[\w.]{1,20}$/.test(loop) || !known.every((id) => FINDING_ID.test(id))) throw new Refused(USAGE);
    const given = values.findings === void 0 ? null : givenIn(values.findings);
    const strange = loop === void 0 ? void 0 : given?.find((f) => !known.includes(f.id) && !(f.id.startsWith(`${loop}-`) && /^\d+$/.test(f.id.slice(loop.length + 1))));
    if (strange) throw new Refused(`--findings ${values.findings}: ${strange.id} is neither a new finding of this round, ${loop}-<n>, nor one of --earlier: a defect an earlier finding names keeps its id`);
    verdict(base, values.risk, reviewer, Number(values.round), given, reason, none ? [] : values.surface, loop !== void 0 || Number(values.round) > 0);
    return 0;
  }
  const agent = values.agent;
  const risk = values.risk;
  if (command !== "run" || positionals.length !== 3 || !base || base.startsWith("-") || !AGENTS.includes(agent) || !RISKS.includes(risk) || !/^\d{1,2}$/.test(values.round)) throw new Refused(USAGE);
  const config = resolveConfig({ project: "." });
  const refused = refusal(risk, config.flow.gates[risk], Number(values.round), values["blocking-fixed"] || values.rejected);
  if (refused) throw new Refused(refused);
  let text;
  try {
    text = readFileSync(brief, "utf8");
  } catch (e) {
    throw new Refused(`${brief}: ${e.message}`);
  }
  const git = gitProgram();
  if (!git) throw new Refused("git not found on PATH");
  const top = gitOut(git, ["rev-parse", "--show-toplevel"]);
  let diff;
  try {
    diff = execFileSync(git, ["-c", "core.fsmonitor=false", "diff", "--no-ext-diff", "--no-textconv", "--no-color", `${base}...HEAD`, "--"], { env: gitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 << 20, timeout: 6e4, killSignal: "SIGKILL", windowsHide: true });
  } catch (e) {
    throw new Refused(`git diff ${base}...HEAD failed: ${String(e.stderr || e.message).trim()}`);
  }
  const read = (list) => readAccounts(list, accountsMap(config.accounts));
  let found;
  const routed = () => found ??= openRoutes([...new Set(GRADES.flatMap((g) => (config.grades.opencode?.[g] ?? []).map((row) => row.model)))]);
  const reviewers = reviewersOf(config, risk);
  const named = reviewers.flatMap((r) => {
    if (!("candidates" in r)) return [];
    return [...r.candidates, ...gradeRows(r, agent, config.grades, routed)].map(described);
  });
  const unknown = values.skip.find((s) => !AGENTS.includes(s) && !named.includes(s));
  if (unknown !== void 0) throw new Refused(`--skip ${unknown}: names no agent and no candidate of the ${risk} reviewers
${USAGE}`);
  const unoffered = [];
  const lists = /* @__PURE__ */ new Map();
  for (const r of reviewers) {
    if (!("candidates" in r)) continue;
    for (const c of [...r.candidates, ...gradeRows(r, agent, config.grades, routed)]) {
      if (!providerOf(c.agent).unoffered) continue;
      if (!lists.has(c.agent)) lists.set(c.agent, listedModels(c.agent, process.env));
      const list = lists.get(c.agent);
      if (list !== void 0 && !list.includes(c.model) && !unoffered.includes(described(c))) unoffered.push(described(c));
    }
  }
  for (const name of unoffered) console.log(`== ${name}: skipped, its agent does not offer the model now`);
  const first = reviewers.map((r) => {
    try {
      return plan(top, r, agent, config.grades, [...values.skip, ...unoffered], read, routed);
    } catch (e) {
      if (!(e instanceof Refused) || !unoffered.length) throw e;
      plan(top, r, agent, config.grades, values.skip, read, routed);
      console.log(`== ${"candidates" in r ? r.candidates.map(described).join(" or ") : commandLabel(r)}: no candidate left past the skipped ones: this reviewer runs no review`);
      return null;
    }
  });
  const folder = mkdtempSync(join(tmpdir(), "cedarloom-review-"));
  writeFileSync(join(folder, "review.txt"), `${text.trimEnd()}

The checkout under review is ${top}. You may read its files, unless your prompt keeps you to this text.

${diff}`, { flag: "wx" });
  console.log(`review.txt: ${join(folder, "review.txt")}`);
  const subagent = (name) => console.log(`== ${name}: review agent, run it as a subagent`);
  for (const p of first) if (typeof p === "string") subagent(p);
  const skipped = [];
  const ran = await Promise.all(reviewers.map(async (r, i) => {
    const skip = [...values.skip, ...unoffered];
    const planned = first[i];
    if (planned === null || planned === void 0) return 0;
    for (let p = planned; ; ) {
      if (typeof p === "string") {
        if (p !== planned) subagent(p);
        return 0;
      }
      const run = await start(p, folder);
      const provider = p.agent && providerOf(p.agent);
      const limit = provider ? provider.limitOf(run.stdout, Date.now()) : null;
      const gone = !limit && provider?.unoffered?.(run.stdout) === true;
      if (limit || gone) {
        if (limit) {
          console.log(`== ${run.name}: skipped at its usage limit, ${resets(limit.resetsAt)}`);
          skipped.push(`${run.name} (${resets(limit.resetsAt)})`);
          skip.push(p.agent);
        } else {
          console.log(`== ${run.name}: skipped, its agent does not offer the model now`);
          unoffered.push(run.name);
          skip.push(run.name);
        }
        try {
          p = plan(top, r, agent, config.grades, skip, read, routed);
        } catch (e) {
          if (!(e instanceof Refused)) throw e;
          console.log(`== ${run.name}: no candidate left past the skipped ones: this reviewer runs no review`);
          return 0;
        }
        continue;
      }
      const review = run.code === 0 ? provider?.reviewAnswer?.(run.stdout) : void 0;
      if (review !== void 0 && !review?.trim()) {
        console.log(`== ${run.name}: exit 0 without a review
${run.stdout.trimEnd()}`);
        if (run.stderr) console.log(`-- stderr
${run.stderr.trimEnd()}`);
        return 1;
      }
      const answer = review ?? run.stdout;
      console.log(`== ${run.name}: exit ${run.code}`);
      if (answer) console.log(answer.trimEnd());
      if (run.stderr) console.log(`-- stderr
${run.stderr.trimEnd()}`);
      return run.code;
    }
  }));
  if (skipped.length) console.log(`skipped at the usage limit: ${skipped.join("; ")}`);
  if (unoffered.length) console.log(`skipped as its agent does not offer the model now: ${unoffered.join("; ")}`);
  return ran.every((code) => code === 0) ? 0 : 1;
}
if (import.meta.main && !help(import.meta.url, process.argv.slice(2))) {
  main().then((code) => {
    process.exitCode = code;
  }, (error) => {
    const code = error.code;
    if (!(error instanceof Refused) && code !== "ERR_PARSE_ARGS_UNKNOWN_OPTION" && code !== "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") throw error;
    console.error(error.message);
    process.exitCode = 2;
  });
}
