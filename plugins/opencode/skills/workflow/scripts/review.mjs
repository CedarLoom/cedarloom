import { execFileSync, spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gitProgram, program } from "@cedarloom/shared/git";
import { agent as providerOf } from "@cedarloom/hosts/agent/contract";
import { AGENTS, DEFAULT_AGENT, HOSTS } from "@cedarloom/hosts/registry";
import { RISKS } from "@cedarloom/shared/ranks";
import {} from "@cedarloom/config/flow";
import { appendTo, fileList, gitOut, keptOut, runStep, writePoint } from "@cedarloom/flow/point-step";
import { openRoutes, readAccounts } from "@cedarloom/config/provider-reads";
import { accountsMap, commandLabel, defaultModel, described, gitEnv, GRADES, listedModels, pickReviewer, Refused, resolveConfig, rowsOn, SANDBOXED_REVIEW, withEffort } from "@cedarloom/config/config";
import { help } from "@cedarloom/shared/help";
import { REVIEWER, ruleHashOf, total, verdictOf, VERDICTS } from "@cedarloom/config/verdict";
const USAGE = "usage: node review.mjs before <base> <brief file> --risk routine|elevated|critical [--round <n>] [--blocking-fixed] [--rejected]\n       node review.mjs run <base> <brief file> --risk routine|elevated|critical [--round <n>] [--blocking-fixed] [--rejected] [--agent claude|codex|antigravity|opencode|copilot] [--skip <agent>|<candidate>]...\n       node review.mjs verdict <base> --risk routine|elevated|critical --reviewer <name> [--round <n>] (--findings <blocking>,<important>,<minor> [--raised <blocking>,<important>,<minor>] [--surface <path>]... | --needs-human <reason> | --void)\n       node review.mjs findings <base> <reviews file> --risk routine|elevated|critical [--round <n>]";
const RAISES = ["Important", "Blocking"];
const SPEC_BYTES = 65536;
function verdict(base, risk, reviewer, round, findings2, raised, reason, surface) {
  const git = gitProgram();
  if (!git) throw new Refused("git not found on PATH");
  const top = gitOut(git, ["rev-parse", "--show-toplevel"]);
  const config = resolveConfig({ project: top });
  const gate = config.flow.gates[risk];
  const headSha = gitOut(git, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const baseSha = gitOut(git, ["merge-base", base, headSha]);
  if (surface.length && config.reviewSpecs && verdictOf(findings2) !== "fail") {
    const links = linkedSpecs(git, config.reviewSpecs, baseSha, surface);
    const missing = surface.find((path) => !links.get(path)?.length);
    if (missing !== void 0) reason = `No spec for new public surface in ${shown(missing).slice(0, 150)}`;
  }
  const line = { at: (/* @__PURE__ */ new Date()).toISOString(), reviewer, round, verdict: reason ? "needs-human" : verdictOf(findings2), ...reason ? { reason } : {}, headSha, treeSha: gitOut(git, ["rev-parse", "--verify", `${headSha}^{tree}`]), baseSha, ruleHash: ruleHashOf(risk, gate), ...!reason && findings2 ? { findings: findings2 } : {}, ...!reason && raised ? { raised } : {} };
  keptOut(git, top, VERDICTS, VERDICTS);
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
function reviewersOf(config, risk) {
  const reviewers = config.models.levels?.review?.[risk] ?? config.models.review;
  if (!reviewers.length) throw new Refused(`models.review names no reviewer of ${risk} work: no review ran`);
  return reviewers;
}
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
  const key = `flow.gates.${risk}`;
  if (gate.review === 0) return `a ${risk} change gets no review (${key}.review is 0)`;
  if (round > gate.fixRounds) return `fix round ${round} is past the ${gate.fixRounds} a ${risk} change allows (${key}.fixRounds): the findings left go to the owner`;
  if (round > 0 && gate.recheck === "never") return `a ${risk} change gets no recheck (${key}.recheck is never)`;
  if (round > 0 && gate.recheck === "blocking" && !owed) return `a ${risk} change gets a recheck only after a fix round that fixed a Blocking finding or rejected a finding (${key}.recheck is blocking); --blocking-fixed or --rejected says it did`;
  return null;
}
const gradeRows = (r, agent, grades, routes) => "candidates" in r && r.grade !== void 0 ? rowsOn(grades, agent, r.grade, routes).map((c) => r.effort ? withEffort(c, r.effort.low) : c) : [];
function plan(r, agent, grades, skip, read, routes) {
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
  if (c?.run && c.agent !== agent) return { name: described(c), command: c.run[0], args: c.run.slice(1), stdin: true, agent: c.agent };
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
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { agent: { type: "string", default: DEFAULT_AGENT }, risk: { type: "string" }, round: { type: "string", default: "0" }, "blocking-fixed": { type: "boolean", default: false }, rejected: { type: "boolean", default: false }, skip: { type: "string", multiple: true, default: [] }, reviewer: { type: "string" }, findings: { type: "string" }, raised: { type: "string" }, "needs-human": { type: "string" }, surface: { type: "string", multiple: true, default: [] }, void: { type: "boolean", default: false } } });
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
    const countsOf = (text2) => {
      const m = /^(\d{1,4}),(\d{1,4}),(\d{1,4})$/.exec(text2 ?? "");
      return m ? { blocking: Number(m[1]), important: Number(m[2]), minor: Number(m[3]) } : null;
    };
    const reason = values["needs-human"];
    if (reason !== void 0 && (!REVIEWER.test(reason) || values.void)) throw new Refused(USAGE);
    if (values.surface.length && !values.findings) throw new Refused(USAGE);
    const counts = countsOf(values.findings);
    const raised = countsOf(values.raised);
    const reviewer = values.reviewer ?? "";
    if (positionals.length !== 2 || !base || base.startsWith("-") || !RISKS.includes(values.risk) || !/^\d{1,2}$/.test(values.round) || !REVIEWER.test(reviewer) || (values.void || reason !== void 0 ? values.findings !== void 0 || values.raised !== void 0 : !counts) || values.raised !== void 0 && !raised) throw new Refused(USAGE);
    if (counts && raised && total(raised) < total(counts)) throw new Refused(`--raised ${values.raised} is fewer findings than --findings ${values.findings} took`);
    verdict(base, values.risk, reviewer, Number(values.round), counts, raised, reason, values.surface);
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
      return plan(r, agent, config.grades, [...values.skip, ...unoffered], read, routed);
    } catch (e) {
      if (!(e instanceof Refused) || !unoffered.length) throw e;
      plan(r, agent, config.grades, values.skip, read, routed);
      console.log(`== ${"candidates" in r ? r.candidates.map(described).join(" or ") : commandLabel(r)}: no candidate left past the skipped ones: this reviewer runs no review`);
      return null;
    }
  });
  const folder = mkdtempSync(join(tmpdir(), "cedarloom-review-"));
  writeFileSync(join(folder, "review.txt"), `${text.trimEnd()}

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
          p = plan(r, agent, config.grades, skip, read, routed);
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
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  main().then((code) => {
    process.exitCode = code;
  }, (error) => {
    const code = error.code;
    if (!(error instanceof Refused) && code !== "ERR_PARSE_ARGS_UNKNOWN_OPTION" && code !== "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") throw error;
    console.error(error.message);
    process.exitCode = 2;
  });
}
