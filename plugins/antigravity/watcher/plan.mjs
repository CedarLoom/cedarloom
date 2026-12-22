import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { agentPost, byAgent } from "../core/thread.mjs";
import { ownImages } from "../core/images.mjs";
import { escaped } from "../core/policy.mjs";
import { trusts, writers } from "../core/precheck.mjs";
import { resolveConfig } from "../core/config.mjs";
import { hosted, REPO_NAME, standalone } from "../core/registry.mjs";
import { ready } from "../skills/workflow/scripts/text.mjs";
import { message } from "./common.mjs";
import { PLAN_TITLE } from "./watch.mjs";
const PREFIX = PLAN_TITLE;
const SOURCES = ["fromBacklog", "fromMaintain", "fromImprove"];
const MAX_BODY = 6e4;
const MAX_TITLE = 200;
const MAX_FIELD = 500;
const MAX_ITEM_BODY = 6e3;
const FILED_WITH = 6e4;
const DATA = /^<!-- cl-plan-item (\{.*\}) -->$/;
const TICK = /^- \[([ xX])\] (\d+)\. /;
const ANSWER = /^[ \t]*accept[ \t]+(all|\d+(?:[ \t]*,[ \t]*\d+)*)[ \t]*$/gim;
const LOCAL_PATH = /(?:^|[^\w.-])(?:~\/|\$\{?HOME\b|\/(?:Users|home|root|private|var|tmp|mnt|opt|media|Volumes)\/|[A-Za-z]:\\|\\Users\\)/;
const MENTION = /(?:^|[^\w`@./-])@[A-Za-z0-9][A-Za-z0-9-]*/;
const prose = (text) => text.replace(/^(`{3,}|~{3,})[^]*?^\1/gm, " ").replace(/`[^`\n]*`/g, " ");
const names = (text, slug) => new RegExp(`(?<![\\w-])${slug.replace(/[^\w-]/g, "\\$&")}(?![\\w-])`, "i").test(text);
function publicProblem(text, hidden) {
  if (LOCAL_PATH.test(text)) return "names a local path";
  if (MENTION.test(prose(text))) return "mentions a login";
  const named = hidden.find((h) => names(text, h));
  return named ? `names ${named}` : null;
}
const line = (s) => s.replace(/\s+/g, " ").trim();
const data = (item) => `<!-- cl-plan-item ${JSON.stringify(item).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)} -->`;
const lf = (text) => text.replace(/\r\n?|\u2028|\u2029/g, "\n");
function checkItem(item, at) {
  for (const field of ["key", "title", "why", "impact", "evidence"]) {
    if (typeof item[field] !== "string" || !line(item[field]) || line(item[field]).length > (field === "title" ? MAX_TITLE : MAX_FIELD)) throw new Error(`${at}: ${field} must be one line of 1 to ${field === "title" ? MAX_TITLE : MAX_FIELD} characters`);
  }
  if (typeof item.removal !== "boolean") throw new Error(`${at}: removal must be true or false`);
  if (typeof item.body !== "string" || !item.body.trim() || item.body.length > MAX_ITEM_BODY) throw new Error(`${at}: body must be the issue body, 1 to ${MAX_ITEM_BODY} characters`);
  return { key: line(item.key), title: line(item.title), why: line(item.why), impact: line(item.impact), evidence: line(item.evidence), removal: item.removal, body: lf(item.body).trim() };
}
function parse(body) {
  const lines = lf(body).split("\n");
  const ticks = lines.flatMap((l) => {
    const m = TICK.exec(l);
    return m ? [{ n: Number(m[2]), ticked: m[1] !== " " }] : [];
  });
  const list = [];
  let broken = 0;
  for (const l of lines) {
    const m = DATA.exec(l);
    if (m) try {
      list.push(JSON.parse(m[1]));
    } catch {
      broken++;
    }
  }
  const numbers = (ns) => [...ns].sort((a, b) => a - b).join(",");
  const problem = broken ? `${broken} item data lines do not parse` : numbers(ticks.map((t) => t.n)) !== numbers(list.map((i) => i.n)) ? `its checkbox items ${numbers(ticks.map((t) => t.n))} differ from its data items ${numbers(list.map((i) => i.n))}` : null;
  return { list: list.map((i) => ({ ...i, ticked: ticks.some((t) => t.n === i.n && t.ticked) })), problem };
}
const items = (body) => parse(body).list;
const sameItems = (a, b) => a.length === b.length && a.every((x, k) => x.n === b[k].n && x.key === b[k].key && Boolean(x.ticked) === Boolean(b[k].ticked) && (x.issue ?? null) === (b[k].issue ?? null));
function whole(repo, n, body) {
  const { list, problem } = parse(body);
  if (problem) throw new Error(`${repo}#${n}: ${problem}; restore the plan's body from its history on GitHub`);
  return list;
}
function planBody(list, labels) {
  const head = [
    `Proposals of automated runs. Nothing changed yet, and nothing is filed for an item until you accept it.`,
    "",
    `To accept: tick the items you accept, or comment \`accept 1,3\` or \`accept all\`; then add the label \`${labels.planAccepted}\`. The watcher (or \`node watcher/plan.mjs accept\`) then files each accepted item as its own issue and closes this plan as completed; the other items are dropped and not proposed again. To drop them all, close this issue.`,
    "",
    `An item marked removal closes issues or drops Done when items: its issue still needs your \`${labels.removalOk}\` on each issue it removes.`
  ];
  const shown = list.map((i) => [
    `- [${i.ticked ? "x" : " "}] ${i.n}. **${i.title}**${i.removal ? " (removal)" : ""}${i.issue ? ` (filed as #${i.issue})` : ""}`,
    `  - Why: ${i.why}`,
    `  - Impact: ${i.impact}`,
    `  - Evidence: ${i.evidence}`,
    "",
    "  <details><summary>The issue it becomes</summary>",
    "",
    ...i.body.split("\n").map((l) => l ? `  ${l}` : ""),
    "",
    "  </details>",
    "",
    data({ key: i.key, title: i.title, why: i.why, impact: i.impact, evidence: i.evidence, removal: i.removal, body: i.body, n: i.n, at: i.at, ...i.issue ? { issue: i.issue } : {} })
  ].join("\n"));
  return agentPost([...head, "", ...shown].join("\n"));
}
const configOf = (repo) => resolveConfig({ project: null, repo });
const hostsOf = (repo, gh) => hosted(configOf(repo).providers, gh);
const plans = (repo, source, gh, state = "all") => hostsOf(repo, gh).issues.list(repo, { state, label: configOf(repo).labels[source], limit: 1e3 }).filter((p) => p.title.startsWith(PREFIX));
const isOpen = (p) => p.state.toLowerCase() === "open";
const hasAccepted = (p, labels) => p.labels.some((l) => l.name.toLowerCase() === labels.planAccepted.toLowerCase());
function filePlan({ repo, kind, source, list, gh, now, apply }) {
  const tracker = hostsOf(repo, gh).issues;
  const { labels } = configOf(repo);
  const found = plans(repo, source, gh);
  const issueOpen = (n) => {
    try {
      return tracker.view(repo, n).state.toLowerCase() === "open";
    } catch (e) {
      if (/Could not resolve to an issue/i.test(String(e.stderr ?? e.message))) return false;
      throw e;
    }
  };
  const known = /* @__PURE__ */ new Set();
  const filed = /* @__PURE__ */ new Map();
  for (const p of found) for (const i of items(p.body)) {
    if (isOpen(p) || !i.issue) known.add(i.key);
    else if (!filed.has(i.key)) filed.set(i.key, i.issue);
  }
  const skipped = [];
  const fresh = list.filter((i) => {
    const issue = filed.get(i.key);
    const why = known.has(i.key) ? "an open plan holds it, or a closed one dropped it" : issue && issueOpen(issue) ? `it was accepted as #${issue}, which is open` : null;
    if (why) {
      skipped.push({ title: i.title, why });
      return false;
    }
    known.add(i.key);
    return true;
  });
  const open = found.find((p) => isOpen(p) && !hasAccepted(p, labels));
  const kept = open ? whole(repo, open.number, open.body) : [];
  const at = now.toISOString(), date = at.slice(0, 10);
  let next = Math.max(0, ...kept.map((i) => i.n)) + 1;
  const added = [];
  for (const i of fresh) {
    if (planBody([...kept, ...added, { ...i, n: next, at }], labels).length > MAX_BODY) {
      skipped.push({ title: i.title, why: "the plan is full: it waits for the next plan" });
      continue;
    }
    added.push({ ...i, n: next++, at });
  }
  if (!added.length) return { plan: open?.url ?? null, added: [], skipped };
  const body = planBody([...kept, ...added], labels);
  const numbers = added.map((i) => i.n).join(", ");
  if (!apply) return { dryRun: true, plan: open?.url ?? `a new issue titled ${PREFIX}${kind} ${date}`, added: added.map((i) => ({ n: i.n, title: i.title })), skipped, body };
  if (open) {
    const now2 = tracker.view(repo, open.number);
    const latest = parse(now2.body);
    if (now2.state.toLowerCase() !== "open" || hasAccepted(now2, labels) || latest.problem || !sameItems(latest.list, parse(open.body).list)) throw new Error(`${repo}#${open.number} changed while the run filed its items: nothing was added, the next run adds them`);
    tracker.edit(repo, open.number, { body });
    tracker.edit(repo, open.number, { addLabels: [labels.needsHuman] });
    tracker.comment(repo, open.number, agentPost(`The ${kind} run of ${date} added items ${numbers}.`));
    return { plan: open.url, added: added.map((i) => ({ n: i.n, title: i.title })), skipped };
  }
  const url = tracker.create(repo, `${PREFIX}${kind} ${date}`, [labels[source], labels.needsHuman], body);
  return { plan: url, added: added.map((i) => ({ n: i.n, title: i.title })), skipped };
}
const issueBody = (repo, plan, i, removalOk, own) => {
  const text = [
    i.body,
    "",
    ...i.removal ? [`Removal: each issue this closes, or whose Done when items it drops, needs the owner's \`${removalOk}\` first.`, ""] : [],
    `From item ${i.n} of the plan ${repo}#${plan}, which ${own ? "CedarLoom accepted under actions.plans" : "the owner accepted"}.`
  ].join("\n");
  return own ? agentPost(text) : text;
};
function acceptPlan({ repo, n, gh, ready: readyOn, trustedAuthors = [], filers = trustedAuthors }) {
  const hosts = hostsOf(repo, gh);
  const { repository, issues: tracker } = hosts;
  const { labels: names2 } = configOf(repo);
  const accepts = names2.planAccepted;
  const plan = tracker.view(repo, n);
  const labels = plan.labels.map((l) => l.name.toLowerCase());
  const sources = SOURCES.map((s) => names2[s]);
  if (plan.state.toLowerCase() !== "open" || !plan.title.startsWith(PREFIX) || !sources.some((s) => labels.includes(s.toLowerCase()))) throw new Error(`${repo}#${n} is no open plan: its title starts with ${JSON.stringify(PREFIX)} and it carries ${sources.join(" or ")}`);
  if (!labels.includes(accepts.toLowerCase())) throw new Error(`${repo}#${n} has no ${accepts} label: the owner accepts a plan by adding it`);
  const writes = writers((login) => repository.permission(repo, login));
  const event = tracker.events(repo, n, false).findLast((e) => e.event === "labeled" && e.label?.toLowerCase() === accepts.toLowerCase());
  const refused = !event?.actor || !(trustedAuthors.includes(event.actor) || writes(event.actor)) ? `${accepts} was added by ${event?.actor ?? "nobody known"}, who has no write access` : Date.parse(event.at) - Date.parse(plan.createdAt) < FILED_WITH ? `${accepts} was added as the plan was filed` : parse(plan.body).problem;
  if (refused) {
    tracker.edit(repo, n, { removeLabels: [accepts] });
    tracker.comment(repo, n, agentPost(`Not run: ${refused}. Fix it, restoring the body from its history if it was edited, and add \`${accepts}\` again.`));
    return { plan: n, refused };
  }
  const { list } = parse(plan.body);
  const trusted = trusts({ trustedAuthors }, writes);
  const comments = tracker.comments(repo, n, false).filter((c) => !byAgent(c.body) && trusted(c));
  const named = new Set(comments.flatMap((c) => [...lf(c.body).matchAll(ANSWER)].flatMap((m) => {
    const known = list.filter((i) => Date.parse(i.at) <= Date.parse(c.at)).map((i) => i.n);
    return m[1].toLowerCase() === "all" ? known : m[1].split(",").map((s) => Number(s.trim())).filter((k) => known.includes(k));
  })));
  const accepted = list.filter((i) => i.ticked || named.has(i.n));
  return fileItems({ repo, n, hosts, names: names2, list, accepted, readyOn, trusted: trusts({ trustedAuthors: filers }, writes) });
}
const filedLine = (repo, n, i) => `From item ${i.n} of the plan ${repo}#${n},`;
function fileItems({ repo, n, hosts, names: names2, list, accepted, readyOn, trusted, own = false, lead = "" }) {
  const { repository, issues: tracker } = hosts;
  const mine = new Set(list);
  let recent;
  const posts = /* @__PURE__ */ new Map();
  const trustedPost = (number) => {
    if (!posts.has(number)) posts.set(number, trusted(tracker.read(repo, number, false)));
    return posts.get(number);
  };
  const earlier = (i) => {
    recent ??= tracker.list(repo, { state: "all", limit: 100 });
    const line2 = filedLine(repo, n, i);
    return recent.find((found) => found.title === i.title && lf(found.body).split("\n").some((l) => l.startsWith(line2)) && trustedPost(found.number))?.number;
  };
  const record = () => {
    if (own) {
      const now = tracker.read(repo, n, true);
      const latest = parse(now.body);
      if (now.state.toLowerCase() !== "open" || hasAccepted(now, names2) || latest.problem || ![now, ...now.editors].every(trusted)) throw new Error(`${repo}#${n} changed while it was accepted: ${latest.problem ?? "it is no longer open, was accepted by its owner or was edited by an account that is not trusted"}`);
      for (const x of latest.list) if (!list.some((i) => i.key === x.key)) list.push(x);
    }
    tracker.edit(repo, n, { body: planBody(list, names2) });
  };
  for (const i of accepted) {
    if (i.issue) continue;
    const found = earlier(i);
    if (found !== void 0) i.issue = found;
    else {
      const body = issueBody(repo, n, i, names2.removalOk, own);
      const label = readyOn && !body.includes("<!--") && !ready(body).length ? names2.ready : names2.plan;
      const url = tracker.create(repo, i.title, [label], ownImages(body).text);
      const created = repository.parseWebUrl(url);
      if (created?.kind !== "issue") throw new Error(`gh issue create printed no issue: ${escaped(url)}`);
      i.issue = created.number;
    }
    record();
  }
  if (own) {
    record();
    const late = list.filter((i) => !mine.has(i));
    if (late.length) return { plan: n, filed: accepted.map((i) => ({ n: i.n, issue: i.issue })), dropped: [], pending: late.map((i) => i.n) };
  }
  const dropped = list.filter((i) => !accepted.includes(i));
  const said = [
    ...lead ? [lead] : [],
    accepted.length ? `Filed: ${accepted.map((i) => `item ${i.n} as #${i.issue}`).join(", ")}.` : "No item was accepted: nothing was filed.",
    ...dropped.length ? [`Dropped: items ${dropped.map((i) => i.n).join(", ")}.`] : []
  ].join(" ");
  tracker.close(repo, n, { reason: "completed", comment: agentPost(said) });
  return { plan: n, filed: accepted.map((i) => ({ n: i.n, issue: i.issue })), dropped: dropped.map((i) => i.n) };
}
const KINDS = { fromBacklog: "backlog", fromMaintain: "maintain" };
const kindOf = (labels, names2) => {
  const sources = SOURCES.filter((s) => labels.some((l) => l.name.toLowerCase() === names2[s].toLowerCase()));
  return sources.length === 1 ? KINDS[sources[0]] ?? null : null;
};
const ownPlans = (repo, gh, inScope) => {
  const { labels } = configOf(repo);
  return Object.keys(KINDS).flatMap((source) => plans(repo, source, gh, "open").filter((p) => !hasAccepted(p, labels)).flatMap((p) => {
    const kind = kindOf(p.labels, labels);
    return kind && inScope(kind) ? [{ n: p.number, kind }] : [];
  }));
};
function acceptOwn({ repo, n, gh, trustedAuthors = [] }) {
  const hosts = hostsOf(repo, gh);
  const { labels: names2 } = configOf(repo);
  const plan = hosts.issues.read(repo, n, true);
  const trusted = trusts({ trustedAuthors }, writers((login) => hosts.repository.permission(repo, login)));
  if (plan.state.toLowerCase() !== "open" || !plan.title.startsWith(PREFIX) || hasAccepted(plan, names2) || !kindOf(plan.labels, names2)) return null;
  if (![plan, ...plan.editors].every(trusted)) return null;
  const { list, problem } = parse(plan.body);
  if (problem || !list.length) return null;
  list.forEach((i) => checkItem(i, `${repo}#${n} item ${i.n}`));
  return fileItems({ repo, n, hosts, names: names2, list, accepted: [...list], readyOn: false, trusted, own: true, lead: "CedarLoom accepted this plan itself (actions.plans)." });
}
const acceptedPlans = (repo, gh) => {
  const { labels } = configOf(repo);
  const sources = SOURCES.map((s) => labels[s].toLowerCase());
  return hostsOf(repo, gh).issues.list(repo, { state: "open", label: labels.planAccepted, limit: 100 }).filter((p) => p.title.startsWith(PREFIX) && p.labels.some((l) => sources.includes(l.name.toLowerCase()))).map((p) => p.number);
};
function pollPlans({ repo, gh, ready: readyOn, trustedAuthors, ownTrusted, own, inScope, log, chose }) {
  const handled = /* @__PURE__ */ new Set();
  for (const n of acceptedPlans(repo, gh)) {
    handled.add(n);
    try {
      const r = acceptPlan({ repo, n, gh, ready: readyOn, trustedAuthors, filers: ownTrusted });
      if ("refused" in r) {
        log(`${repo}#${n}: plan not run, told on the plan: ${r.refused}`, "warn");
        continue;
      }
      log(`${repo}#${n}: plan accepted: ${r.filed.length ? `filed ${r.filed.map((f) => `item ${f.n} as #${f.issue}`).join(", ")}` : "no item accepted"}${r.dropped.length ? `; dropped ${r.dropped.join(", ")}` : ""}`);
    } catch (e) {
      log(`${repo}#${n}: plan not run: ${message(e)}`, "error");
    }
  }
  if (!own) return;
  for (const { n, kind } of ownPlans(repo, gh, inScope)) {
    if (handled.has(n)) continue;
    try {
      const r = acceptOwn({ repo, n, gh, trustedAuthors: ownTrusted });
      if (!r) continue;
      log(`${repo}#${n}: plan accepted by actions.plans: filed ${r.filed.map((f) => `item ${f.n} as #${f.issue}`).join(", ")}${"pending" in r ? `; items ${r.pending.join(", ")} were added meanwhile and wait for the next poll` : ""}`);
      chose(n, kind);
    } catch (e) {
      log(`${repo}#${n}: plan not accepted: ${message(e)}`, "error");
    }
  }
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
  const usage = "usage: node watcher/plan.mjs accept <owner/repo> <number> [--ready]";
  try {
    const { values, positionals: [command, repo, number] } = parseArgs({ allowPositionals: true, options: { ready: { type: "boolean" } } });
    if (command !== "accept" || !repo || !REPO_NAME.test(repo) || !/^[1-9]\d*$/.test(number ?? "")) {
      console.error(usage);
      process.exit(2);
    }
    const result = acceptPlan({ repo, n: Number(number), gh: standalone(), ready: values.ready === true, trustedAuthors: configOf(repo).trustedAuthors });
    console.log(JSON.stringify(result, null, 2));
    if ("refused" in result) process.exitCode = 1;
  } catch (e) {
    console.error(`plan: ${e.message.split("\n")[0]}`);
    process.exitCode = 1;
  }
}
export {
  acceptOwn,
  acceptPlan,
  checkItem,
  filePlan,
  items,
  names,
  ownPlans,
  planBody,
  plans,
  pollPlans,
  publicProblem
};
