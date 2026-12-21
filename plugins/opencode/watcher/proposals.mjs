import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveConfig } from "../core/config.mjs";
import { help } from "../core/help.mjs";
import { ownImages } from "../core/images.mjs";
import { DISMISS_TYPES, dismissalReturns } from "../core/journal.mjs";
import { withLock } from "../core/lock.mjs";
import { hosted, REPO_NAME, standalone } from "../core/registry.mjs";
import { stateFolder } from "../core/state.mjs";
import { escaped, printableJson } from "../core/policy.mjs";
const ORIGINS = ["backlog", "kaizen"];
const STATUSES = ["open", "filed", "dismissed"];
const MAX_TITLE = 200;
const MAX_FIELD = 500;
const MAX_BODY = 6e3;
const MAX_REASON = 500;
const PROPOSAL_ID = /^[a-f0-9]{12}$/;
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;
const LOCK_WAIT_MS = 5e3;
class ProposalBadInput extends Error {
}
class ProposalRefused extends Error {
}
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const line = (s) => s.replace(/\s+/g, " ").trim();
const lf = (text) => text.replace(/\r\n?|\u2028|\u2029/g, "\n");
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const firstLine = (e) => {
  const x = e;
  return String(x.stderr || x.message || e).trim().split("\n")[0] ?? "";
};
const proposalsFile = (env = process.env) => join(stateFolder(env), "watcher", "proposals.jsonl");
function fingerprintOf(origin, repo, key) {
  return createHash("sha256").update(JSON.stringify([origin, repo.toLowerCase(), line(key)])).digest("hex");
}
const proposalIdOf = (fingerprint) => fingerprint.slice(0, 12);
function checkProposal(item, at) {
  for (const field of ["key", "title", "why", "impact", "evidence"]) {
    const max = field === "title" ? MAX_TITLE : MAX_FIELD;
    if (typeof item[field] !== "string" || !line(item[field]) || line(item[field]).length > max) {
      throw new ProposalBadInput(`${at}: ${field} must be one line of 1 to ${max} characters`);
    }
  }
  if (typeof item.removal !== "boolean") throw new ProposalBadInput(`${at}: removal must be true or false`);
  if (typeof item.body !== "string" || !item.body.trim() || item.body.length > MAX_BODY) {
    throw new ProposalBadInput(`${at}: body must be the issue body, 1 to ${MAX_BODY} characters`);
  }
  let issues;
  if (item.issues !== void 0) {
    if (!Array.isArray(item.issues) || item.issues.length === 0 || !item.issues.every((n) => Number.isSafeInteger(n) && n >= 1) || new Set(item.issues).size !== item.issues.length) {
      throw new ProposalBadInput(`${at}: issues must be a list of distinct issue numbers`);
    }
    issues = [...item.issues].sort((a, b) => a - b);
  }
  return {
    key: line(item.key),
    ...issues ? { issues } : {},
    title: line(item.title),
    why: line(item.why),
    impact: line(item.impact),
    evidence: line(item.evidence),
    removal: item.removal,
    body: lf(item.body).trim()
  };
}
function readText(file) {
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}
function appendEvents(file, events) {
  if (!events.length) return;
  const payload = `${events.map((e) => JSON.stringify(e)).join("\n")}
`;
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | NOFOLLOW, 384);
  try {
    writeFileSync(fd, payload);
  } finally {
    closeSync(fd);
  }
}
function readProposalEvents(file = proposalsFile()) {
  const text = readText(file);
  if (text === null) return [];
  const events = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]?.trim() ?? "";
    if (!raw) continue;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      throw new Error(`${file}:${i + 1}: invalid JSON (${firstLine(e)})`);
    }
    if (!isObject(parsed) || typeof parsed["event"] !== "string" || typeof parsed["id"] !== "string" || typeof parsed["fingerprint"] !== "string" || typeof parsed["at"] !== "string") {
      throw new Error(`${file}:${i + 1}: not a proposal event`);
    }
    const kind = parsed["event"];
    if (kind === "proposal.created") {
      const origin = parsed["origin"];
      const issues = parsed["issues"];
      const validIssues = issues === void 0 || Array.isArray(issues) && issues.every((n) => Number.isSafeInteger(n) && n >= 1);
      if (typeof origin !== "string" || !ORIGINS.includes(origin) || typeof parsed["repo"] !== "string" || !REPO_NAME.test(parsed["repo"]) || typeof parsed["key"] !== "string" || !parsed["key"] || typeof parsed["title"] !== "string" || typeof parsed["why"] !== "string" || typeof parsed["impact"] !== "string" || typeof parsed["evidence"] !== "string" || typeof parsed["removal"] !== "boolean" || typeof parsed["body"] !== "string" || !validIssues || parsed["recurrenceOf"] !== void 0 && (typeof parsed["recurrenceOf"] !== "string" || !PROPOSAL_ID.test(parsed["recurrenceOf"]))) {
        throw new Error(`${file}:${i + 1}: invalid proposal.created event`);
      }
      events.push(parsed);
    } else if (kind === "proposal.dismissed") {
      if (parsed["reason"] !== void 0 && typeof parsed["reason"] !== "string" || parsed["type"] !== void 0 && !DISMISS_TYPES.includes(parsed["type"])) {
        throw new Error(`${file}:${i + 1}: invalid proposal.dismissed event`);
      }
      events.push(parsed);
    } else if (kind === "proposal.undismissed") {
      if (parsed["reason"] !== void 0 && typeof parsed["reason"] !== "string") {
        throw new Error(`${file}:${i + 1}: invalid proposal.undismissed event`);
      }
      events.push(parsed);
    } else if (kind === "proposal.filed") {
      const issue = parsed["issue"];
      if (typeof parsed["repo"] !== "string" || !REPO_NAME.test(parsed["repo"]) || typeof parsed["url"] !== "string" || !parsed["url"] || issue !== null && (!Number.isSafeInteger(issue) || issue < 1)) {
        throw new Error(`${file}:${i + 1}: invalid proposal.filed event`);
      }
      events.push(parsed);
    } else if (kind === "proposal.linked") {
      const issue = parsed["issue"];
      const url = parsed["url"];
      if (typeof parsed["repo"] !== "string" || !REPO_NAME.test(parsed["repo"]) || !Number.isSafeInteger(issue) || issue < 1 || url !== void 0 && (typeof url !== "string" || !url)) {
        throw new Error(`${file}:${i + 1}: invalid proposal.linked event`);
      }
      events.push(parsed);
    } else {
      throw new Error(`${file}:${i + 1}: unknown proposal event ${kind}`);
    }
  }
  return events;
}
const recurrenceIdOf = (fingerprint, dismissed) => createHash("sha256").update(`${fingerprint}\0${dismissed}`).digest("hex").slice(0, 12);
function foldProposalEvents(events) {
  const byFingerprint = /* @__PURE__ */ new Map();
  const replaced = [];
  const dismissedOnly = /* @__PURE__ */ new Map();
  for (const e of events) {
    if (e.event === "proposal.created") {
      const before = byFingerprint.get(e.fingerprint) ?? dismissedOnly.get(e.fingerprint);
      const dismissed = before && ("status" in before ? before.status === "dismissed" && dismissalReturns(before.dismissType) : dismissalReturns(before.type));
      if (before && !(dismissed && e.recurrenceOf === before.id)) continue;
      dismissedOnly.delete(e.fingerprint);
      if (before && "status" in before) replaced.push(before);
      byFingerprint.set(e.fingerprint, {
        id: e.id,
        fingerprint: e.fingerprint,
        origin: e.origin,
        repo: e.repo,
        key: e.key,
        ...e.issues ? { issues: e.issues } : {},
        title: e.title,
        why: e.why,
        impact: e.impact,
        evidence: e.evidence,
        removal: e.removal,
        body: e.body,
        ...e.recurrenceOf !== void 0 ? { recurrenceOf: e.recurrenceOf } : {},
        status: "open",
        createdAt: e.at,
        updatedAt: e.at
      });
    } else if (e.event === "proposal.dismissed") {
      const existing = byFingerprint.get(e.fingerprint);
      if (existing) {
        existing.status = "dismissed";
        existing.dismissedAt = e.at;
        existing.updatedAt = e.at;
        existing.dismissType = e.type ?? "wontfix";
        if (e.reason !== void 0) existing.dismissReason = e.reason;
      } else {
        dismissedOnly.set(e.fingerprint, { id: e.id, type: e.type });
      }
    } else if (e.event === "proposal.undismissed") {
      dismissedOnly.delete(e.fingerprint);
      const existing = byFingerprint.get(e.fingerprint);
      if (existing && existing.status === "dismissed") {
        existing.status = "open";
        delete existing.dismissedAt;
        delete existing.dismissType;
        delete existing.dismissReason;
        existing.updatedAt = e.at;
      }
    } else if (e.event === "proposal.filed") {
      const existing = byFingerprint.get(e.fingerprint);
      if (existing) {
        existing.status = "filed";
        existing.filedAt = e.at;
        existing.updatedAt = e.at;
        existing.issue = e.issue;
        existing.url = e.url;
      }
    } else if (e.event === "proposal.linked") {
      const existing = byFingerprint.get(e.fingerprint);
      if (existing) {
        existing.issue = e.issue;
        if (e.url !== void 0) existing.url = e.url;
        existing.updatedAt = e.at;
      }
    }
  }
  const suppressed = /* @__PURE__ */ new Map();
  const recurring = /* @__PURE__ */ new Map();
  for (const [fp, d] of dismissedOnly) {
    if (dismissalReturns(d.type)) recurring.set(fp, d.id);
    else suppressed.set(fp, "suppressed (dismissed)");
  }
  for (const p of byFingerprint.values()) {
    if (p.status === "dismissed" && dismissalReturns(p.dismissType)) recurring.set(p.fingerprint, p.id);
    else if (p.status === "dismissed") suppressed.set(p.fingerprint, "suppressed (dismissed)");
    else if (p.status === "filed") suppressed.set(p.fingerprint, p.issue !== null && p.issue !== void 0 ? `already filed as #${p.issue}` : "already filed");
    else suppressed.set(p.fingerprint, "already proposed");
  }
  return { proposals: [...replaced, ...byFingerprint.values()], suppressed, recurring };
}
const foldProposals = (events) => foldProposalEvents(events).proposals;
function recordProposals({
  origin,
  repo,
  items,
  now = /* @__PURE__ */ new Date(),
  dryRun = false,
  file = proposalsFile()
}) {
  if (!REPO_NAME.test(repo)) throw new ProposalBadInput(`not a repository as owner/repo: ${repo}`);
  const checked = items.map((item, i) => checkProposal(item, `proposal ${i + 1}`));
  const at = now.toISOString();
  const plan = () => {
    const { suppressed, recurring } = foldProposalEvents(readProposalEvents(file));
    const added = [];
    const skipped = [];
    const toAppend = [];
    for (const item of checked) {
      const fingerprint = fingerprintOf(origin, repo, item.key);
      const recurrenceOf = recurring.get(fingerprint);
      const id = recurrenceOf === void 0 ? proposalIdOf(fingerprint) : recurrenceIdOf(fingerprint, recurrenceOf);
      const why = suppressed.get(fingerprint);
      if (why) {
        skipped.push({ id, fingerprint, title: item.title, why });
        continue;
      }
      suppressed.set(fingerprint, "already proposed");
      recurring.delete(fingerprint);
      toAppend.push({
        event: "proposal.created",
        id,
        fingerprint,
        origin,
        repo,
        key: item.key,
        ...item.issues ? { issues: item.issues } : {},
        title: item.title,
        why: item.why,
        impact: item.impact,
        evidence: item.evidence,
        removal: item.removal,
        body: item.body,
        ...recurrenceOf !== void 0 ? { recurrenceOf } : {},
        at
      });
      added.push({ id, fingerprint, title: item.title, ...recurrenceOf !== void 0 ? { recurrenceOf } : {} });
    }
    if (!dryRun) appendEvents(file, toAppend);
    return { ...dryRun ? { dryRun: true } : {}, file, added, skipped };
  };
  if (dryRun) return plan();
  mkdirSync(dirname(file), { recursive: true, mode: 448 });
  return withLock(`${file}.lock`, plan, LOCK_WAIT_MS);
}
function listProposals({
  status = "open",
  repo,
  origin,
  file = proposalsFile()
} = {}) {
  return foldProposals(readProposalEvents(file)).filter((p) => (status === "all" || p.status === status) && (repo === void 0 || same(p.repo, repo)) && (origin === void 0 || p.origin === origin));
}
function dismissProposal({
  id,
  type = "wontfix",
  reason,
  now = /* @__PURE__ */ new Date(),
  file = proposalsFile()
}) {
  if (!PROPOSAL_ID.test(id)) throw new ProposalBadInput(`not a proposal id: ${id}`);
  const cleanedReason = reason === void 0 ? void 0 : line(reason);
  if (cleanedReason !== void 0 && (!cleanedReason || cleanedReason.length > MAX_REASON)) {
    throw new ProposalBadInput(`reason must be one line of 1 to ${MAX_REASON} characters`);
  }
  mkdirSync(dirname(file), { recursive: true, mode: 448 });
  return withLock(`${file}.lock`, () => {
    const p = foldProposals(readProposalEvents(file)).find((item) => item.id === id);
    if (!p) throw new ProposalRefused(`proposal ${id} not found`);
    if (p.status === "dismissed") throw new ProposalRefused(`proposal ${id} is already dismissed`);
    if (p.status === "filed") throw new ProposalRefused(`proposal ${id} is already filed${p.url ? `: ${p.url}` : ""}`);
    const at = now.toISOString();
    appendEvents(file, [{ event: "proposal.dismissed", id: p.id, fingerprint: p.fingerprint, type, ...cleanedReason !== void 0 ? { reason: cleanedReason } : {}, at }]);
    return { id: p.id, fingerprint: p.fingerprint, status: "dismissed", type, ...cleanedReason !== void 0 ? { reason: cleanedReason } : {}, at };
  }, LOCK_WAIT_MS);
}
function restoreProposal({ id, now = /* @__PURE__ */ new Date(), file = proposalsFile() }) {
  if (!PROPOSAL_ID.test(id)) throw new ProposalBadInput(`not a proposal id: ${id}`);
  mkdirSync(dirname(file), { recursive: true, mode: 448 });
  return withLock(`${file}.lock`, () => {
    const proposals = foldProposals(readProposalEvents(file));
    const p = proposals.find((item) => item.id === id);
    if (!p) throw new ProposalRefused(`proposal ${id} not found`);
    if (p.status !== "dismissed") throw new ProposalRefused(`proposal ${id} is ${p.status}, not dismissed`);
    const next = proposals.find((item) => item.recurrenceOf === id);
    if (next) throw new ProposalRefused(`proposal ${id} was replaced by ${next.id}`);
    const at = now.toISOString();
    appendEvents(file, [{ event: "proposal.undismissed", id: p.id, fingerprint: p.fingerprint, at }]);
    return { id: p.id, fingerprint: p.fingerprint, status: "open", at };
  }, LOCK_WAIT_MS);
}
function parseIssueNumber(provider, url) {
  let match = null;
  if (provider === "gitlab" || provider === "gitea" || provider === "forgejo" || provider === "github") {
    match = /\/issues\/([1-9]\d*)(?:[/?#]|$)/.exec(url);
  } else if (provider === "azure") {
    match = /\/_workitems\/edit\/([1-9]\d*)(?:[/?#]|$)/.exec(url);
  } else if (provider === "linear" || provider === "jira") {
    match = /\/(?:issue|browse)\/[A-Za-z][A-Za-z0-9_]*-([1-9]\d*)(?:[/?#]|$)/.exec(url);
  }
  const n = match ? Number(match[1]) : Number.NaN;
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}
function fileProposal({
  id,
  gh = standalone(),
  now = /* @__PURE__ */ new Date(),
  file = proposalsFile()
}) {
  if (!PROPOSAL_ID.test(id)) throw new ProposalBadInput(`not a proposal id: ${id}`);
  mkdirSync(dirname(file), { recursive: true, mode: 448 });
  return withLock(`${file}.lock`, () => {
    const p = foldProposals(readProposalEvents(file)).find((item) => item.id === id);
    if (!p) throw new ProposalRefused(`proposal ${id} not found`);
    if (p.status === "filed") throw new ProposalRefused(`proposal ${id} is already filed${p.url ? `: ${p.url}` : ""}`);
    if (p.status === "dismissed") throw new ProposalRefused(`proposal ${id} was dismissed`);
    const body = p.removal ? `${p.body}

Removal: each issue this closes, or whose Done when items it drops, needs the owner's \`cl:removal-ok\` first.` : p.body;
    const providers = resolveConfig({ project: null, repo: p.repo }).providers;
    const { repository, issues } = hosted(providers, gh);
    const url = issues.create(p.repo, p.title, [], ownImages(body).text).trim();
    if (!url) throw new Error("issue provider returned no issue URL");
    const parsed = repository.parseWebUrl(url);
    const issue = parsed?.kind === "issue" ? parsed.number : parseIssueNumber(providers.issues, url);
    const at = now.toISOString();
    appendEvents(file, [{ event: "proposal.filed", id: p.id, fingerprint: p.fingerprint, repo: p.repo, issue, url, at }]);
    return { id: p.id, fingerprint: p.fingerprint, repo: p.repo, issue, url, status: "filed", at };
  }, LOCK_WAIT_MS);
}
function runCli(argv, print) {
  const usage = "usage: node watcher/proposals.mjs list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin backlog|kaizen] [--json] | file <id> [--json] | dismiss <id> [--type wontfix|fixed|wrong] [--reason <text>] [--json] | restore <id> [--json]";
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        status: { type: "string" },
        repo: { type: "string" },
        origin: { type: "string" },
        reason: { type: "string" },
        type: { type: "string" },
        json: { type: "boolean" }
      }
    });
  } catch (e) {
    throw new ProposalBadInput(`${firstLine(e)}; ${usage}`);
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  const json = values.json === true;
  if (command === "list" && rest.length === 0 && values.reason === void 0 && values.type === void 0) {
    const status = values.status ?? "open";
    if (status !== "all" && !STATUSES.includes(status)) {
      throw new ProposalBadInput(`--status must be one of ${STATUSES.join(", ")}, all`);
    }
    if (values.repo !== void 0 && !REPO_NAME.test(values.repo)) {
      throw new ProposalBadInput(`not a repository as owner/repo: ${values.repo}`);
    }
    if (values.origin !== void 0 && !ORIGINS.includes(values.origin)) {
      throw new ProposalBadInput(`--origin must be one of ${ORIGINS.join(", ")}`);
    }
    const proposals = listProposals({
      status,
      ...values.repo !== void 0 ? { repo: values.repo } : {},
      ...values.origin !== void 0 ? { origin: values.origin } : {}
    });
    if (json) {
      print(printableJson({ proposals }, 2));
      return 0;
    }
    if (!proposals.length) {
      print("no proposals");
      return 0;
    }
    for (const p of proposals) {
      const ref = `${p.status === "filed" && p.issue ? ` (#${p.issue})` : ""}${p.recurrenceOf ? ` (recurs after ${p.recurrenceOf})` : ""}`;
      print(`${p.id}  ${p.status}  ${p.origin}  ${escaped(p.repo)}  ${escaped(p.title)}${ref}`);
    }
    return 0;
  }
  if (command === "file" && rest.length === 1 && values.status === void 0 && values.repo === void 0 && values.origin === void 0 && values.reason === void 0 && values.type === void 0) {
    const result = fileProposal({ id: rest[0] ?? "" });
    if (json) print(printableJson(result, 2));
    else print(`${result.id} filed: ${result.issue !== null ? `${result.repo}#${result.issue} ` : ""}${escaped(result.url)}`);
    return 0;
  }
  if (command === "dismiss" && rest.length === 1 && values.status === void 0 && values.repo === void 0 && values.origin === void 0) {
    if (values.type !== void 0 && !DISMISS_TYPES.includes(values.type)) throw new ProposalBadInput(`--type must be one of ${DISMISS_TYPES.join(", ")}`);
    const result = dismissProposal({ id: rest[0] ?? "", ...values.type !== void 0 ? { type: values.type } : {}, ...values.reason !== void 0 ? { reason: values.reason } : {} });
    if (json) print(printableJson(result, 2));
    else print(`${result.id} dismissed as ${result.type}`);
    return 0;
  }
  if (command === "restore" && rest.length === 1 && Object.keys(values).every((key) => key === "json")) {
    const result = restoreProposal({ id: rest[0] ?? "" });
    if (json) print(printableJson(result, 2));
    else print(`${result.id} restored to open`);
    return 0;
  }
  throw new ProposalBadInput(usage);
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = runCli(process.argv.slice(2), console.log);
  } catch (e) {
    console.error(escaped(firstLine(e)));
    process.exitCode = e instanceof ProposalBadInput ? 2 : 1;
  }
}
export {
  ORIGINS,
  ProposalBadInput,
  ProposalRefused,
  STATUSES,
  checkProposal,
  dismissProposal,
  fileProposal,
  fingerprintOf,
  foldProposalEvents,
  foldProposals,
  listProposals,
  proposalIdOf,
  proposalsFile,
  readProposalEvents,
  recordProposals,
  restoreProposal
};
