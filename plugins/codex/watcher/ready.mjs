import { RISKS } from "../core/flow.mjs";
import { UNKNOWN_EDITOR } from "../providers/tracker/contract.mjs";
import { DEVCONTAINER_SCRIPT as SCRIPT } from "../providers/sandbox/registry.mjs";
import { byAgent } from "../core/thread.mjs";
import { ready, startsAfter } from "../skills/workflow/scripts/text.mjs";
import { SHARED, sourceOf } from "../shared/order.mjs";
import { fnmatch } from "./watch.mjs";
const PRIORITIES = [["cl:p1", "CedarLoom priority 1: starts before cl:p2"], ["cl:p2", "CedarLoom priority 2, as an unlabelled issue: starts before cl:p3"], ["cl:p3", "CedarLoom priority 3: starts after unlabelled ready issues"]];
const priority = (labels) => labels.map((l) => l.name.toLowerCase()).filter((n) => /^cl:p\d{1,9}$/.test(n)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))[0] ?? null;
const tier = (issue) => Number(priority(issue.labels)?.slice(4) ?? 2);
function labelRisk(own, labels, prefix, owner) {
  const start = `${prefix.toLowerCase()}:`;
  const found = labels.map((l) => l.toLowerCase()).filter((l) => l.startsWith(start)).map((l) => RISKS.indexOf(l.slice(start.length))).filter((i) => i >= 0);
  if (!found.length) return own;
  const top = Math.max(...found);
  return top >= RISKS.indexOf(own) || owner(`${start}${RISKS[top]}`) ? RISKS[top] : own;
}
const paths = (body) => [...new Set(body.split(/[^\w./@+-]+/).map((t) => t.replace(/^.*?\/(?:blob|tree)\/[^/]+\//, "").replace(/^\.?\/+/, "").replace(/[./]+$/, "")).filter((t) => /\/|\.\w+$/.test(t)))];
function filesOf(tracked) {
  const all = new Set(tracked), folders = new Set(tracked.flatMap((f) => f.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))));
  const byName = /* @__PURE__ */ new Map();
  for (const f of tracked) {
    const n = f.slice(f.lastIndexOf("/") + 1);
    byName.set(n, [...byName.get(n) ?? [], f]);
  }
  const one = (t) => {
    const name = t.slice(t.lastIndexOf("/") + 1);
    if (all.has(t)) return [t];
    const ends = (byName.get(name) ?? []).filter((f) => f.endsWith(`/${t}`));
    if (ends.length) return ends.length === 1 ? ends : [];
    const dir = t.slice(0, t.lastIndexOf("/"));
    if (!t.includes("/") || folders.has(dir)) return t.includes("/") ? [t] : [];
    const deeper = [...folders].filter((d) => d.endsWith(`/${dir}`));
    return deeper.length === 1 ? [`${deeper[0]}/${name}`] : [];
  };
  return (named) => [...new Set(named.flatMap(one))];
}
const inAreas = (paths2, areas) => [...new Set(paths2.flatMap((p) => {
  const hit = areas.filter((a) => a.paths.some((g) => fnmatch(g).test(p))).map((a) => a.name);
  return hit.length ? hit : [SHARED];
}))];
function pick(issues, { trusted, room, waits, now, pull, labels: names, areas = [], areaRoom = [] }) {
  const picked = [], skipped = [];
  const left = new Map(areaRoom.map((a) => [a.area, { ...a }]));
  const taken = { queue: 0, label: 0 };
  const queued = (i) => i.queued ?? Number.MAX_SAFE_INTEGER;
  const after = (body) => {
    const { times, pulls } = startsAfter(body);
    const holding = [...times.filter((t) => t.at > now).map((t) => t.item), ...pulls.flatMap((ref) => {
      const state = pull(ref);
      return state === "merged" ? [] : [state === "open" ? `${ref} merges` : state === "closed" ? `${ref}, closed without merging` : `${ref}, which the watcher cannot read (${state.unread})`];
    })];
    return holding.length ? `starts after ${holding.join(" and ")}` : null;
  };
  for (const issue of [...issues].sort((a, b) => queued(a) - queued(b) || tier(a) - tier(b) || a.number - b.number)) {
    const labels = issue.labels.map((l) => l.name.toLowerCase());
    const mineAreas = inAreas(issue.files, areas).flatMap((a) => left.get(a) ?? []);
    const full = mineAreas.find((a) => a.room < 1);
    const untrusted = issue.queued !== void 0 ? null : issue.labeler === null ? "no label event names who marked it ready" : !trusted(issue.labeler) ? `marked ready by ${issue.labeler}, who has no write access` : null;
    const session = labels.includes(names.session.toLowerCase()), owner = labels.includes(names.needsHuman.toLowerCase()), parked = labels.includes(names.deferred.toLowerCase());
    const problems = session || owner || parked || untrusted ? [] : ready(issue.body);
    const reason = session ? `a worker holds it (${names.session})` : owner ? `it waits for the owner (${names.needsHuman})` : parked ? `it is on hold (${names.deferred})` : untrusted ?? (problems.length ? `its body fails the ready check: ${problems.join("; ")}` : issue.blockers.length ? `blocked by ${issue.blockers.join(", ")}` : (issue.stacked ? null : after(issue.body)) ?? (full ? `it waits for room under ${full.by}` : taken[sourceOf(issue)] >= room ? `it waits for ${waits}` : null));
    if (reason) skipped.push({ number: issue.number, reason, ...problems.length ? { problems } : {} });
    else {
      picked.push(issue.number);
      taken[sourceOf(issue)] += 1;
      for (const a of mineAreas) Object.assign(a, { room: a.room - 1, by: `${a.by}, with #${issue.number} picked` });
    }
  }
  return { picked, skipped };
}
const slugOf = (text) => text.normalize("NFKD").replace(new RegExp("\\p{M}", "gu"), "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const branchStem = (tracker, number) => tracker === null ? `${number}` : `${slugOf(tracker)}-${number}`;
function branchOf(stem, title, labels) {
  const slug = slugOf(title).slice(0, 50).replace(/-+$/, "");
  return `${labels.some((l) => l.toLowerCase() === "bug") ? "fix" : "feat"}/${stem}-${slug || "issue"}`;
}
const outsideTrust = (trust) => {
  const alone = (account) => trust({ ...account, association: "NONE" });
  return (post) => alone(post) && (post.editors ?? [UNKNOWN_EDITOR]).every(alone);
};
function thread(issue, comments, trusted) {
  const kept = comments.filter(trusted).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const entry = (kind, i) => ({ kind, author: i.author, at: i.at, url: i.url, agent: byAgent(i.body), text: i.body });
  return { thread: [entry("body", issue), ...kept.map((c) => entry("comment", c))], left: comments.length - kept.length };
}
function threadText(issue, comments, trusted) {
  const { thread: entries, left } = thread(issue, comments, trusted);
  const quoted = entries.map((e) => [`${e.agent ? "Agent text" : e.kind === "body" ? "Issue body" : "Comment"}, ${e.author ?? "(deleted)"}, ${e.at}, ${e.url}`, "", ...e.text.split(/\r?\n/).map((l) => l ? `> ${l}` : ">")].join("\n"));
  return [...quoted, `Comments left out: ${left}`].join("\n\n");
}
const workerRules = (template) => template.slice(template.indexOf("\n## Rules\n") + 1).replaceAll("{devcontainer.mjs}", SCRIPT).trimEnd();
function workerBrief({ repo, number, outside, title, labels, base, issue, comments, trusted, template, kept, facts, reviewAfter }) {
  if (!trusted(issue)) return null;
  const branch = kept ?? branchOf(branchStem(outside?.tracker ?? null, number), title, labels);
  const ref = outside?.ref ?? `${repo}#${number}`;
  const values = {
    issue: ref,
    title,
    branch,
    base,
    closing: outside ? `that names \`${ref}\` in its title, without a closing line: the watcher closes \`${ref}\` once it merges` : `with the repository provider's closing line for \`${ref}\` (a done check, also in a template)`,
    "sibling issues, earlier attempts, the owner's answer; or none": "none",
    "devcontainer.mjs": SCRIPT,
    thread: threadText(issue, comments, trusted),
    "config facts": facts,
    review: reviewAfter ? ` At the issue's risk class, ${reviewAfter}, skip its review and fix steps (3 and 4, in the critical flow its review and fix rounds) and open the pull request after the gate: the watcher's review follow-up reviews it once its checks are green. A class you find higher runs them.` : ""
  };
  return { branch, text: template.replace(/^(# [^\n]*\n\n)[^\n]*\n\n/, "$1").replace(/\{([^{}\n]+)\}/g, (m, k) => values[k] ?? m) };
}
export {
  PRIORITIES,
  branchOf,
  branchStem,
  filesOf,
  inAreas,
  labelRisk,
  outsideTrust,
  paths,
  pick,
  priority,
  threadText,
  tier,
  workerBrief,
  workerRules
};
