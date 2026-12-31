import {
  KEEPS_TEXT,
  bodyChange,
  logBodyEdit,
  logReady,
  logRemoval,
  readyDecision
} from "./F5RLP2P7.mjs";
import "./KBRXLZ5B.mjs";
import {
  hosted,
  runner,
  writers
} from "./Y3IIYQ6Y.mjs";
import {
  OUTSIDE_LINE,
  agentPost,
  byAgent,
  fromOutside
} from "./AADOYIYQ.mjs";
import "./U2JT7N2M.mjs";
import {
  guardOn,
  hookSettings,
  lockFile,
  originRepo,
  resolveConfig
} from "./O2DR5CKH.mjs";
import {
  sameRepo
} from "./4MRRK6OZ.mjs";
import "./3WGFYQCQ.mjs";
import "./VWTQFB77.mjs";
import {
  ownerLabels,
  quickCategory
} from "./KUIA3UM6.mjs";
import {
  fold,
  held,
  holding,
  onlyHeld,
  ownerOnlyLabel,
  passedBy,
  passingFor,
  readyClass,
  riskLabel,
  ruleHolds
} from "./N5BPJCPL.mjs";
import {
  REPO_NAME
} from "./UZPAP6V3.mjs";
import {
  printableJson
} from "./XJBSLQNR.mjs";
import "./752B7RBQ.mjs";
import "./ZYOAPLXK.mjs";
import "./GWAHV7Q7.mjs";
import "./PKOLFQXU.mjs";

// node_modules/@cedarloom/providers/src/tracker/issue.mjs
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";

// node_modules/@cedarloom/shared/src/claim.mjs
var OWNER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
var CLAIM = /^CedarLoom claim by `([^`\n]+)` at (\S+)\.$/m;
var claimComment = (owner, at) => agentPost(`CedarLoom claim by \`${owner}\` at ${at.toISOString()}.`);
var releaseComment = (owner) => agentPost(`CedarLoom released the claim of \`${owner}\`.`);
function claimAuthors(providers, writes) {
  if (providers.issues === "github") return (p) => ["OWNER", "MEMBER", "COLLABORATOR"].includes(p.association);
  return providers.issues === providers.repository ? (p) => writes(p.author ?? void 0) : null;
}
function claimOf(posts, labelled, counts) {
  for (const p of posts.toReversed()) {
    if (Date.parse(p.at) < Date.parse(labelled)) return null;
    const owner = byAgent(p.body) ? CLAIM.exec(p.body)?.[1] : void 0;
    if (owner !== void 0 && counts(p)) return { owner, at: p.at };
  }
  return null;
}

// node_modules/@cedarloom/providers/src/tracker/issue.mjs
var ownUrl = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/providers/src/tracker/issue.mjs";
var REPO_SEGMENT = /^(?!\.\.?$)[A-Za-z0-9_][A-Za-z0-9._-]*$/;
var HASH_REF = /^([^#]+)#([1-9]\d{0,9})$/;
var KEY_REF = /^([A-Za-z][A-Za-z0-9_]*)-([1-9]\d{0,9})$/;
var BARE_NUMBER = /^[1-9]\d{0,9}$/;
var INVALID_LABEL_CHAR = /[,;\p{Cc}\p{Cf}]/u;
var BadInput = class extends Error {
};
var Refused = class extends BadInput {
};
var escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
var firstLine = (error) => {
  const e = error;
  return String(e.stderr || e.message || error).trim().split("\n")[0] ?? "";
};
var printable = (value) => printableJson(value, 2);
var safeLine = (text) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
var safeText = (text) => text.replace(/\r\n?|[\p{Zl}\p{Zp}]/gu, "\n").replace(new RegExp("[^\\P{Cc}\\n\\t]|\\p{Cf}", "gu"), "");
function formatRef(repo, number, keyForm = false) {
  return keyForm ? `${repo}-${number}` : `${repo}#${number}`;
}
function parseRef(raw) {
  const hash = HASH_REF.exec(raw);
  if (hash) {
    const repo = hash[1] ?? "";
    const number = Number(hash[2]);
    const segments = repo.split("/");
    if (!repo || /\.git$/i.test(repo) || !segments.every((s) => REPO_SEGMENT.test(s))) {
      throw new BadInput(`not an issue reference: ${safeLine(raw)}`);
    }
    return { repo, number, keyForm: false };
  }
  const key = KEY_REF.exec(raw);
  if (key) {
    return { repo: key[1] ?? "", number: Number(key[2]), keyForm: true };
  }
  throw new BadInput(`not an issue reference (<repo>#<n> or <KEY>-<n>): ${safeLine(raw)}`);
}
function parseBlockerRef(raw, defaultRepo, defaultKeyForm) {
  if (BARE_NUMBER.test(raw)) return { repo: defaultRepo, number: Number(raw), keyForm: defaultKeyForm };
  return parseRef(raw);
}
function parseIssueFile(text, source) {
  const [first = "", ...rest] = text.replace(/\r\n?/g, "\n").split("\n");
  const title = first.replace(/^#+\s/, "").trim();
  if (!title) throw new BadInput(`${source}: its first line, the title, is empty`);
  const body = rest.join("\n").replace(/^\s*\n/, "").trimEnd();
  return { title, body };
}
function numberFromUrl(url, repo) {
  const trimmed = url.trim();
  if (BARE_NUMBER.test(trimmed)) return Number(trimmed);
  const keyMatch = new RegExp(`(?:^|/(?:issue|browse)/)${escapeRegex(repo)}-([1-9]\\d*)(?:/|$|\\?|#)`, "i").exec(trimmed);
  if (keyMatch) return Number(keyMatch[1]);
  const pathMatch = /(?:\/issues\/|\/_workitems\/edit\/)([1-9]\d*)(?:\/|$|\?|#)/.exec(trimmed);
  if (pathMatch) return Number(pathMatch[1]);
  const tailMatch = /\/([1-9]\d*)\/?(?:[?#]|$)/.exec(trimmed);
  return tailMatch ? Number(tailMatch[1]) : null;
}
var ownerOnly = (owners) => (name) => held("cedarloom-owner-label") && (owners === null || ownerOnlyLabel(owners, name));
var riskOnly = (owners) => (name) => held("cedarloom-owner-label") && (owners === null || riskLabel(owners, name));
function checkLabels(labels, isOwners, verb = "set") {
  return labels.map((label) => {
    const trimmed = label.trim();
    if (!trimmed || INVALID_LABEL_CHAR.test(trimmed)) throw new BadInput(`invalid label name: ${safeLine(label)}`);
    if (isOwners?.(fold(trimmed))) {
      throw new BadInput(`owner-only label cannot be ${verb} here: ${trimmed} [cedarloom-owner-label]`);
    }
    return trimmed;
  });
}
function defaultProvider(cwd, env) {
  return (repo) => {
    const cfg = resolveConfig({ project: cwd, skipProject: true, ...REPO_NAME.test(repo) ? { repo } : {}, env });
    const name = cfg.providers.issues;
    const { issues, repository } = hosted(cfg.providers, name === "github" ? { issues: runner() } : void 0);
    return { name, issues, session: cfg.labels.session, claims: claimAuthors(cfg.providers, writers((login) => repository.permission(repo, login))) };
  };
}
function readGuardPolicy(cwd, env, lock = lockFile()) {
  const settings = hookSettings(cwd, env, lock);
  holding((id) => ["refuse", "ask"].includes(ruleHolds(settings.rules, id).answer));
  const edited = (repo, number, change) => logBodyEdit(repo, String(number), change, env);
  if (settings.error) return { guard: true, passes: () => false, owners: null, edited };
  return { guard: guardOn(settings.features.guard, lock), passes: settings.passes, ready: settings.ready, owners: settings.owners, removed: (repo, number, command) => logRemoval(repo, String(number ?? "new"), command, env), edited };
}
function readInputFile(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    if (!fstatSync(fd).isFile()) throw new Error("not a regular file");
    return readFileSync(fd, "utf8");
  } catch (error) {
    throw new BadInput(`${path}: cannot be read (${firstLine(error)})`);
  } finally {
    if (fd !== void 0) closeSync(fd);
  }
}
var NOT_READY = "refused by guard: the ready label needs autonomy.actions.ready to pass it for this issue in the user config [cedarloom-ready]";
function checkReady(labels, at, issues, policy, command) {
  const { owners } = policy;
  if (!policy.guard || !held("cedarloom-ready") || !labels.length) return [];
  if (owners === null) throw new Refused(NOT_READY);
  if (!labels.some((l) => owners.ready.includes(fold(l)))) return [];
  const existing = at.number === null ? [] : issues.view(at.repo, at.number).labels.map((l) => l.name);
  const { refused, passes } = readyDecision([{ repo: at.repo.toLowerCase(), n: at.number === null ? null : String(at.number), labels: existing, added: labels }], command, (has, added) => readyClass(owners, has, added), policy.ready ?? (() => ({ answer: "ask", level: "none" })));
  if (refused) throw new Refused(NOT_READY);
  return passes;
}
var load = createRequire(ownUrl);
var gitlabGuard = () => load("@cedarloom/tracker-gitlab/guard");
function checkGitLabBody(body, policy) {
  if (!policy.guard) return;
  const blocked = passingFor((id) => {
    const action = passedBy(id);
    return action !== void 0 && action !== "removals" && policy.passes(action);
  }, () => quickCategory(body, policy.passes("removals")));
  if (blocked) throw new Refused(`refused by guard: ${gitlabGuard().TEXTS[blocked].description} [${blocked}]`);
}
function checkNewBody(name, repo, number, body, policy, command) {
  if (name !== "gitlab") return;
  checkGitLabBody(body, policy);
  if (policy.guard && policy.passes("removals") && held("gitlab-removal") && onlyHeld("gitlab-removal", () => quickCategory(body, false))) policy.removed?.(repo, number, command);
}
function checkSentText(name, repo, number, body, command) {
  const policy = readGuardPolicy(process.cwd(), process.env);
  ownerLabels(policy.owners);
  checkNewBody(name, repo, number, body, policy, command);
}
function checkBodyEdit(name, issues, target, body, policy) {
  if (!policy.guard) return;
  if (name === "gitlab") checkGitLabBody(body, policy);
  const allowed = policy.passes("removals"), keeps = KEEPS_TEXT.has(name);
  if (!keeps && !allowed && held(`${name}-body`)) throw new Refused(`refused by guard: ${name} issue body edits require autonomy.actions.removals to pass them in the user config [${name}-body]`);
  const was = issues.view(target.repo, target.number).body;
  if (held("outside-line") && fromOutside(was) && !fromOutside(body)) throw new Refused(`refused by guard: the new text leaves out the line ${OUTSIDE_LINE}, which marks another service's text: only the owner removes it, on the page of the issue [outside-line]`);
  if (keeps) policy.edited?.(target.repo, target.number, bodyChange(was, body));
  else if (allowed) policy.removed?.(target.repo, target.number, "cedarloom issue edit --body");
}
function viewCommand(rest, getProvider, print) {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { json: { type: "boolean" } } });
  } catch (error) {
    throw new BadInput(`${firstLine(error)}; usage: issue view <ref> [--json]`);
  }
  if (parsed.positionals.length !== 1) throw new BadInput("usage: issue view <ref> [--json]");
  const target = parseRef(parsed.positionals[0]);
  const { name, issues } = getProvider(target.repo);
  const issue = issues.view(target.repo, target.number);
  const comments = issues.comments(target.repo, target.number, false);
  const blockers = issues.blockers(target.repo, target.number, false);
  const ref = formatRef(target.repo, target.number, target.keyForm);
  const payload = {
    provider: name,
    repo: target.repo,
    number: target.number,
    ref,
    state: issue.state,
    stateReason: issue.stateReason,
    title: issue.title,
    body: issue.body,
    labels: issue.labels.map((l) => l.name),
    milestone: issue.milestone,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
    comments,
    blockers
  };
  if (parsed.values.json) {
    print(printable(payload));
    return 0;
  }
  const lines = [
    `${ref}: ${safeLine(issue.title)}`,
    `state: ${safeLine(issue.state)}${issue.stateReason ? ` (${safeLine(issue.stateReason)})` : ""}`,
    `labels: ${payload.labels.length ? payload.labels.map(safeLine).join(", ") : "none"}`,
    ...issue.milestone ? [`milestone: ${safeLine(issue.milestone)}`] : [],
    ...blockers.length ? [`blockers: ${blockers.map((b) => `${formatRef(safeLine(b.repo), b.number, target.keyForm)} (${safeLine(b.state)})`).join(", ")}`] : [],
    "",
    safeText(issue.body),
    ...comments.flatMap((c, i) => ["", `--- comment ${i + 1} by ${safeLine(c.author ?? "unknown")} (${safeLine(c.at)}) ---`, safeText(c.body)])
  ];
  print(lines.join("\n"));
  return 0;
}
function editCommand(rest, getProvider, policy, print, env) {
  const usage = "usage: issue edit <ref> [--title <text>] [--body <text> | --body-file <file>] [--add-label <name>]... [--remove-label <name>]... [--milestone <name> | --clear-milestone] [--json]";
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      strict: true,
      options: {
        title: { type: "string" },
        body: { type: "string" },
        "body-file": { type: "string" },
        "add-label": { type: "string", multiple: true },
        "remove-label": { type: "string", multiple: true },
        milestone: { type: "string" },
        "clear-milestone": { type: "boolean" },
        json: { type: "boolean" }
      }
    });
  } catch (error) {
    throw new BadInput(`${firstLine(error)}; ${usage}`);
  }
  if (parsed.positionals.length !== 1) throw new BadInput(usage);
  const { values } = parsed;
  if (values.body !== void 0 && values["body-file"] !== void 0) throw new BadInput("use either --body or --body-file, not both");
  if (values.milestone !== void 0 && values["clear-milestone"]) throw new BadInput("use either --milestone or --clear-milestone, not both");
  if (values.title !== void 0 && !values.title.trim()) throw new BadInput("--title cannot be empty");
  if (values.milestone !== void 0 && !values.milestone.trim()) throw new BadInput("--milestone cannot be empty; use --clear-milestone to remove it");
  const target = parseRef(parsed.positionals[0]);
  const addLabels = checkLabels(values["add-label"] ?? [], ownerOnly(policy.owners));
  const removeLabels = checkLabels(values["remove-label"] ?? [], riskOnly(policy.owners), "removed");
  const body = values["body-file"] !== void 0 ? readInputFile(values["body-file"]) : values.body;
  const change = {};
  if (values.title !== void 0) change.title = values.title;
  if (body !== void 0) change.body = body;
  if (addLabels.length) change.addLabels = addLabels;
  if (removeLabels.length) change.removeLabels = removeLabels;
  if (values["clear-milestone"]) change.milestone = null;
  else if (values.milestone !== void 0) change.milestone = values.milestone;
  if (!Object.keys(change).length) throw new BadInput(`edit requires at least one change; ${usage}`);
  const { name, issues } = getProvider(target.repo);
  const readied = checkReady(addLabels, target, issues, policy, "cedarloom issue edit --add-label");
  if (body !== void 0) checkBodyEdit(name, issues, target, body, policy);
  for (const pass of readied) logReady(pass, env);
  issues.edit(target.repo, target.number, change);
  const ref = formatRef(target.repo, target.number, target.keyForm);
  if (values.json) {
    print(printable({ provider: name, repo: target.repo, number: target.number, ref, updated: Object.keys(change) }));
  } else {
    print(`${ref}: updated (${Object.keys(change).join(", ")})`);
  }
  return 0;
}
function splitCommand(rest, getProvider, policy, print, env) {
  const usage = "usage: issue split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json]";
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      strict: true,
      options: {
        chain: { type: "boolean" },
        "block-parent": { type: "boolean" },
        label: { type: "string", multiple: true },
        json: { type: "boolean" }
      }
    });
  } catch (error) {
    throw new BadInput(`${firstLine(error)}; ${usage}`);
  }
  if (parsed.positionals.length < 2) throw new BadInput(usage);
  const [rawParent, ...files] = parsed.positionals;
  const parent = parseRef(rawParent);
  const parentRef = formatRef(parent.repo, parent.number, parent.keyForm);
  const labels = checkLabels(parsed.values.label ?? [], ownerOnly(policy.owners));
  const drafts = files.map((file) => parseIssueFile(readInputFile(file), file));
  const { name, issues } = getProvider(parent.repo);
  const readied = checkReady(labels, { repo: parent.repo, number: null }, issues, policy, "cedarloom issue split --label");
  for (const draft of drafts) checkNewBody(name, parent.repo, parent.number, draft.body, policy, "cedarloom issue split");
  const parentId = issues.id(parent.repo, parent.number).trim();
  if (!parentId) throw new Error(`no issue id for ${parentRef}`);
  for (const pass of readied) logReady(pass, env);
  const created = [];
  for (const draft of drafts) {
    const url = issues.create(parent.repo, draft.title, labels, draft.body);
    const number = numberFromUrl(url, parent.repo);
    created.push({
      repo: parent.repo,
      number,
      ref: number === null ? null : formatRef(parent.repo, number, parent.keyForm),
      title: draft.title,
      url
    });
  }
  const blockedBy = [];
  const childIds = /* @__PURE__ */ new Map();
  const resolveId = (num, url) => {
    if (num === null) throw new Error(`could not determine issue number from created URL: ${safeLine(url)}`);
    const cached = childIds.get(num);
    if (cached !== void 0) return { num, id: cached };
    const id = issues.id(parent.repo, num).trim();
    if (!id) throw new Error(`no issue id for ${formatRef(parent.repo, num, parent.keyForm)}`);
    childIds.set(num, id);
    return { num, id };
  };
  try {
    if (parsed.values.chain && created.length > 1) {
      for (let i = 1; i < created.length; i++) {
        const prev = created[i - 1];
        const curr = created[i];
        const { num: prevNum, id: prevId } = resolveId(prev.number, prev.url);
        if (curr.number === null) throw new Error(`could not determine issue number from created URL: ${safeLine(curr.url)}`);
        issues.addBlocker(parent.repo, curr.number, prevId);
        blockedBy.push({ repo: parent.repo, number: curr.number, blocker: formatRef(parent.repo, prevNum, parent.keyForm) });
      }
    }
    if (parsed.values["block-parent"]) {
      for (const child of created) {
        const { num: childNum, id: childId } = resolveId(child.number, child.url);
        issues.addBlocker(parent.repo, parent.number, childId);
        blockedBy.push({ repo: parent.repo, number: parent.number, blocker: formatRef(parent.repo, childNum, parent.keyForm) });
      }
    }
  } catch (error) {
    const summary = created.map((c) => c.ref ?? safeLine(c.url)).join(", ");
    throw new Error(`${firstLine(error)} (created: ${summary})`);
  }
  if (parsed.values.json) {
    print(printable({
      provider: name,
      parent: { repo: parent.repo, number: parent.number, ref: parentRef },
      created,
      blockedBy
    }));
  } else {
    for (const item of created) print(item.ref ? `${item.ref} ${safeLine(item.url)}` : safeLine(item.url));
  }
  return 0;
}
function blockCommand(rest, getProvider, print) {
  const usage = "usage: issue block <ref> <blocker> [--remove] [--json]";
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      strict: true,
      options: {
        remove: { type: "boolean" },
        json: { type: "boolean" }
      }
    });
  } catch (error) {
    throw new BadInput(`${firstLine(error)}; ${usage}`);
  }
  if (parsed.positionals.length !== 2) throw new BadInput(usage);
  const target = parseRef(parsed.positionals[0]);
  const blocker = parseBlockerRef(parsed.positionals[1], target.repo, target.keyForm);
  if (sameRepo(target.repo, blocker.repo) && target.number === blocker.number) {
    throw new BadInput("an issue cannot block itself");
  }
  const { name, issues } = getProvider(target.repo);
  const blockerId = issues.id(blocker.repo, blocker.number).trim();
  const blockerRef = formatRef(blocker.repo, blocker.number, blocker.keyForm);
  if (!blockerId) throw new Error(`no issue id for ${blockerRef}`);
  const removed = parsed.values.remove === true;
  if (removed) issues.removeBlocker(target.repo, target.number, blockerId);
  else issues.addBlocker(target.repo, target.number, blockerId);
  const targetRef = formatRef(target.repo, target.number, target.keyForm);
  if (parsed.values.json) {
    print(printable({
      provider: name,
      repo: target.repo,
      number: target.number,
      ref: targetRef,
      blocker: { repo: blocker.repo, number: blocker.number, ref: blockerRef, id: blockerId },
      removed
    }));
  } else {
    print(`${targetRef}: ${removed ? "unblocked from" : "blocked by"} ${blockerRef}`);
  }
  return 0;
}
var NO_CLAIMS = (name) => `claim needs an issue provider that tells who may write to the repository, not ${name}`;
var sameLabel = (a, b) => a.toLowerCase() === b.toLowerCase();
function claimed(issues, repo, n, session, counts) {
  const labelled = issues.events(repo, n, false).filter((e) => e.event === "labeled" && e.label !== null && sameLabel(e.label, session)).at(-1)?.at;
  return labelled === void 0 ? null : claimOf(issues.comments(repo, n, false), labelled, counts);
}
function claimCommand(rest, getProvider, print, now, here) {
  const release = rest[0] === "release";
  const usage = "usage: claim <ref> --owner <name> [--json] | claim release --owner <name> [--repo <repo>] [--json]";
  let parsed;
  try {
    parsed = parseArgs({ args: release ? rest.slice(1) : rest, allowPositionals: true, strict: true, options: { owner: { type: "string" }, json: { type: "boolean" }, ...release ? { repo: { type: "string" } } : {} } });
  } catch (error) {
    throw new BadInput(`${firstLine(error)}; ${usage}`);
  }
  const { owner, repo: named, json } = parsed.values;
  if (named !== void 0) parseRef(`${named}#1`);
  if (owner === void 0 || !OWNER.test(owner)) throw new BadInput(`--owner needs a name of letters, digits, . _ - (at most 64); ${usage}`);
  if (parsed.positionals.length !== (release ? 0 : 1)) throw new BadInput(usage);
  if (release) {
    const repo = named ?? here();
    if (!repo) throw new BadInput("no repository here: pass --repo");
    const { name: name2, issues: issues2, session: session2, claims: claims2 } = getProvider(repo);
    if (!claims2) throw new Refused(NO_CLAIMS(name2));
    const released = [];
    for (const { number } of issues2.list(repo, { state: "open", label: session2, limit: 100 })) {
      if (claimed(issues2, repo, number, session2, claims2)?.owner !== owner) continue;
      issues2.removeLabel(repo, number, session2);
      issues2.comment(repo, number, releaseComment(owner));
      released.push(formatRef(repo, number, !repo.includes("/")));
    }
    if (json) print(printable({ provider: name2, owner, released }));
    else print(released.length ? released.map((r) => `${r}: released`).join("\n") : `no claim of ${owner} in ${repo}`);
    return 0;
  }
  const target = parseRef(parsed.positionals[0]);
  const ref = formatRef(target.repo, target.number, target.keyForm);
  const { name, issues, session, claims } = getProvider(target.repo);
  if (!claims) throw new Refused(NO_CLAIMS(name));
  const issue = issues.view(target.repo, target.number);
  if (issue.state !== "OPEN") throw new Refused(`${ref} is not open`);
  const held2 = issue.labels.some((l) => sameLabel(l.name, session));
  const last = held2 ? claimed(issues, target.repo, target.number, session, claims) : null;
  if (held2 && last?.owner !== owner) throw new Refused(`${ref} is claimed by ${last ? safeLine(last.owner) : "the watcher or a session without an owner"}`);
  if (!held2) issues.addLabel(target.repo, target.number, session);
  const at = now();
  issues.comment(target.repo, target.number, claimComment(owner, at));
  if (json) print(printable({ provider: name, repo: target.repo, number: target.number, ref, owner, at: at.toISOString() }));
  else print(`${ref}: claimed by ${owner} at ${at.toISOString()}`);
  return 0;
}
function runIssue(argv, deps = {}) {
  const [command, ...rest] = argv;
  const cwd = deps.cwd ?? process.cwd();
  const env = deps.env ?? process.env;
  const getProvider = deps.provider ?? defaultProvider(cwd, env);
  const policy = deps.guardPolicy ?? readGuardPolicy(cwd, env, deps.lock);
  ownerLabels(policy.owners);
  const print = deps.print ?? console.log;
  switch (command) {
    case "view":
      return viewCommand(rest, getProvider, print);
    case "edit":
      return editCommand(rest, getProvider, policy, print, env);
    case "split":
      return splitCommand(rest, getProvider, policy, print, env);
    case "block":
      return blockCommand(rest, getProvider, print);
    case "claim":
      return claimCommand(rest, getProvider, print, deps.now ?? (() => /* @__PURE__ */ new Date()), () => originRepo(cwd));
    default:
      throw new BadInput("usage: issue view <ref> [--json] | edit <ref> [options] | split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json] | block <ref> <blocker> [--remove] [--json] | claim <ref> --owner <name> [--json] | claim release --owner <name> [--repo <repo>] [--json]");
  }
}
if (false) {
  const argv = process.argv.slice(2);
  const wantsHelp = argv[0] === "--help" || argv[0] === "-h" || argv[1] === "--help" || argv[1] === "-h";
  if (!help(ownUrl, wantsHelp ? ["--help"] : argv)) {
    try {
      process.exitCode = runIssue(argv);
    } catch (error) {
      report(error, error instanceof BadInput && !(error instanceof Refused));
      console.error(safeLine(firstLine(error)));
      process.exitCode = error instanceof BadInput ? 2 : 1;
    }
  }
}
export {
  BadInput,
  checkSentText,
  numberFromUrl,
  parseBlockerRef,
  parseIssueFile,
  parseRef,
  runIssue
};
