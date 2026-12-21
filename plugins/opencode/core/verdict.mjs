import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { devNull } from "node:os";
import { GATE_FIELDS } from "./flow.mjs";
const VERDICTS = ".cedarloom/verdicts.jsonl";
const VERDICT_VALUES = ["pass", "fail", "needs-human", "void"];
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const HASH = /^[0-9a-f]{64}$/;
const REVIEWER = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;
const KEYS = /* @__PURE__ */ new Set(["at", "reviewer", "round", "verdict", "reason", "headSha", "treeSha", "baseSha", "ruleHash", "findings", "raised"]);
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const isFindings = (f) => typeof f === "object" && f !== null && !Array.isArray(f) && Object.keys(f).length === 3 && ["blocking", "important", "minor"].every((k) => count(f[k]));
const total = (f) => f.blocking + f.important + f.minor;
const ruleHashOf = (risk, gate) => createHash("sha256").update(JSON.stringify([risk, ...GATE_FIELDS.map((f) => gate[f])])).digest("hex");
const verdictOf = (findings) => findings === null ? "void" : findings.blocking + findings.important > 0 ? "fail" : "pass";
function parseVerdict(line) {
  let raw;
  try {
    raw = JSON.parse(line);
  } catch {
    return "no JSON";
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "no JSON object";
  const v = raw;
  const unknown = Object.keys(v).find((k) => !KEYS.has(k));
  if (unknown !== void 0) return `unknown key ${unknown.slice(0, 40)}`;
  if (typeof v["at"] !== "string" || !AT.test(v["at"]) || Number.isNaN(Date.parse(v["at"]))) return "at is no ISO time";
  if (typeof v["reviewer"] !== "string" || !REVIEWER.test(v["reviewer"])) return "reviewer is not 1 to 200 characters, not all blank, without control characters";
  if (!count(v["round"]) || v["round"] > 99) return "round is no whole number from 0 to 99";
  if (!VERDICT_VALUES.includes(v["verdict"])) return "verdict is none of pass, fail, needs-human, void";
  for (const k of ["headSha", "treeSha", "baseSha"]) if (typeof v[k] !== "string" || !SHA.test(v[k])) return `${k} is no object id`;
  if (typeof v["ruleHash"] !== "string" || !HASH.test(v["ruleHash"])) return "ruleHash is no sha256";
  const f = v["findings"];
  if (f !== void 0 && !isFindings(f)) return "findings is no count of blocking, important and minor";
  const r = v["raised"];
  if (r !== void 0) {
    if (!isFindings(r)) return "raised is no count of blocking, important and minor";
    if (f === void 0) return "raised without findings";
    if (total(r) < total(f)) return "raised is fewer findings than taken";
  }
  if (v["verdict"] === "needs-human") {
    if (typeof v["reason"] !== "string" || !REVIEWER.test(v["reason"]) || f !== void 0) return "needs-human requires a one-line reason and no counts";
  } else if (v["reason"] !== void 0 || v["verdict"] !== verdictOf(f ?? null)) return `verdict ${String(v["verdict"])} does not match its findings`;
  return v;
}
function freshness(git, reviewed, head, rule) {
  const ids = [reviewed.treeSha, reviewed.baseSha, head.headSha, head.baseSha];
  if (!ids.every((id) => SHA.test(id))) return { result: "review", reason: "an id is no object id" };
  let files, conflicts, raw, own, before, delta;
  try {
    const types = ids.map((id) => git("cat-file", "-t", id).trim()).join(" ");
    if (types !== "tree commit commit commit") return { result: "review", reason: `the reviewed tree, its base, the head and its base are ${types}` };
    const attributes = git("rev-parse", "--path-format=absolute", "--git-path", "info/attributes").trim();
    if (existsSync(attributes) && statSync(attributes).size > 0) return { result: "review", reason: `${attributes} sets attributes, which can shape the merge` };
    const plain = [`--attr-source=${git("hash-object", "-t", "tree", devNull).trim()}`, "-c", `core.attributesFile=${devNull}`];
    const merge = ["-c", "merge.default=text", "-c", "merge.renormalize=false", "-c", "merge.renames=true", "-c", "merge.directoryRenames=conflict"];
    const merged = mergedTree(git, [...plain, ...merge], reviewed.baseSha, reviewed.treeSha, head.baseSha);
    conflicts = merged.conflicts;
    files = git(...plain, ...DIFF, "--name-only", "-z", merged.tree, head.headSha, "--").split("\0").filter(Boolean).sort();
    if (!files.length && !conflicts.length) return { result: "carry" };
    if ([...files, ...conflicts].some((f) => f.includes("\uFFFD"))) return { result: "review", reason: "a changed path is no UTF-8" };
    raw = git(...plain, ...DIFF, "--raw", "-z", "--no-abbrev", merged.tree, head.headSha, "--").split("\0");
    own = numstat(git, plain, head.baseSha, head.headSha);
    before = numstat(git, plain, reviewed.baseSha, reviewed.treeSha);
    delta = numstat(git, plain, merged.tree, head.headSha);
  } catch (e) {
    return { result: "review", reason: `git cannot read the reviewed tree or the head: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}` };
  }
  const kept = conflicts.filter((f) => !files.includes(f));
  if (kept.length) return { result: "review", reason: `the head keeps the merge's own result of the conflicted files ${kept.join(", ")}` };
  if (rule.recheckShare <= 0) return { result: "review", reason: "recheckShare is 0" };
  const sensitive = rule.sensitive(files);
  if (sensitive.length) return { result: "review", reason: `the change moved on sensitive paths ${sensitive.join(", ")}` };
  const special = raw.some((entry, i) => {
    if (i % 2 || entry === "") return false;
    const [from, to] = entry.slice(1).split(" ");
    return [from, to].some((m) => m === "120000" || m === "160000") || from !== "000000" && to !== "000000" && from !== to;
  });
  const opaque = files.filter((f) => [own, before, delta].some((m) => m.get(f) === null));
  if (special || opaque.length) return { result: "review", reason: `the change moved in a link, a submodule, a mode or a binary file${opaque.length ? `: ${opaque.join(", ")}` : ""}` };
  const moved = files.reduce((sum, f) => sum + Math.max(own.get(f) ?? 0, before.get(f) ?? 0, delta.get(f) ?? 0), 0);
  const total2 = [...own].reduce((sum, [f, n]) => sum + (isLockfile(f) ? 0 : n ?? 0), 0);
  if (moved > rule.recheckShare * total2) return { result: "review", reason: `the moved files hold ${moved} of the ${total2} changed lines, more than ${rule.recheckShare} of them` };
  return { result: "recheck", files };
}
const LOCKFILES = /* @__PURE__ */ new Set(["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock", "Cargo.lock", "poetry.lock", "uv.lock", "Gemfile.lock", "composer.lock", "go.sum"]);
const isLockfile = (path) => LOCKFILES.has(path.slice(path.lastIndexOf("/") + 1));
const DIFF = ["-c", "core.quotePath=true", "diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-relative", "--no-color", "--ignore-submodules=none", "--submodule=short", `-O${devNull}`];
function mergedTree(git, plain, base, tip, onto) {
  let out;
  try {
    out = git(...plain, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", `--merge-base=${base}`, tip, onto);
  } catch (e) {
    const { status, stdout } = e;
    if (status !== 1) throw e;
    out = String(stdout ?? "");
  }
  const [tree = "", ...conflicts] = out.split("\0").filter(Boolean);
  if (!SHA.test(tree)) throw new Error(`git merge-tree gave no tree: ${out.slice(0, 200)}`);
  return { tree, conflicts };
}
function numstat(git, plain, base, tip) {
  const fields = git(...plain, ...DIFF, "--numstat", "-z", base, tip, "--").split("\0");
  const found = /* @__PURE__ */ new Map();
  for (let i = 0; i < fields.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(fields[i] ?? "");
    const name = m?.[3];
    if (m && name !== void 0) found.set(name, found.get(name) === null || m[1] === "-" ? null : Number(m[1]) + Number(m[2]));
  }
  return found;
}
function holdsHuman(verdicts) {
  const latest = /* @__PURE__ */ new Map();
  for (const v of verdicts) if (v.verdict !== "void") latest.set(v.reviewer, v.verdict);
  return [...latest.values()].includes("needs-human");
}
function ownerCleared(verdicts, labelled, unlabelled) {
  const [added, removed] = [Date.parse(labelled ?? ""), Date.parse(unlabelled ?? "")];
  return verdicts.map((v) => {
    if (v.verdict !== "needs-human" || !(Date.parse(v.recordedAt) <= added && added < removed)) return v;
    const { reason: _, ...rest } = v;
    return { ...rest, verdict: "pass" };
  });
}
function ownerAnswerOf(events, owners, name, self) {
  const none = { labelled: null, unlabelled: null };
  const lower = (t) => t.toLowerCase();
  const mine = owners.filter((o) => o !== "").map(lower);
  if (self === "" || mine.includes(lower(self))) return none;
  const of = events.filter((e) => lower(e.label) === lower(name));
  const removed = of.filter((e) => e.event === "unlabeled" && e.by !== null && mine.includes(lower(e.by))).at(-1)?.at;
  if (removed === void 0) return none;
  return { labelled: of.filter((e) => e.event === "labeled" && Date.parse(e.at) <= Date.parse(removed)).at(-1)?.at ?? null, unlabelled: removed };
}
function standing(verdicts, head, need, fresh) {
  const latest = /* @__PURE__ */ new Map();
  for (const v of [...verdicts].filter((v2) => v2.verdict !== "void").sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt))) latest.set(v.reviewer, v);
  const asked = /* @__PURE__ */ new Map();
  const of = (v) => {
    if (v.treeSha === head.treeSha && v.baseSha === head.baseSha) return { result: "carry" };
    if (!asked.has(v)) asked.set(v, fresh(v));
    return asked.get(v);
  };
  const human = [...latest.values()].find((v) => v.verdict === "needs-human" && of(v).result === "carry");
  if (human) return { valid: false, failed: false, reason: human.reason ?? "Missing review rule or spec", recheck: null };
  if (need <= 0) return { valid: true };
  const passedSince = (v) => verdicts.some((p) => p.verdict === "pass" && p.treeSha === head.treeSha && p.baseSha === head.baseSha && Date.parse(p.recordedAt) >= Date.parse(v.recordedAt));
  const failed = [...latest.values()].some((v) => v.verdict === "fail" && of(v).result === "carry");
  const valid = [...latest.values()].filter((v) => {
    if (v.verdict !== "pass") return false;
    const f = of(v);
    return f.result === "carry" || f.result === "recheck" && passedSince(v);
  });
  if (!failed && valid.length >= need && ![...latest.values()].some((v) => v.verdict === "fail")) return { valid: true };
  const recheck = [...latest.values()].filter((v) => v.headSha !== void 0).map((v) => ({ v, f: of(v) })).find(({ f }) => f.result === "recheck");
  return { valid: false, failed, recheck: recheck?.f.result === "recheck" && recheck.v.headSha ? { since: recheck.v.headSha, files: recheck.f.files } : null };
}
export {
  REVIEWER,
  VERDICTS,
  VERDICT_VALUES,
  freshness,
  holdsHuman,
  isLockfile,
  ownerAnswerOf,
  ownerCleared,
  parseVerdict,
  ruleHashOf,
  standing,
  total,
  verdictOf
};
