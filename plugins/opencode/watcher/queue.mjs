import { REPO_NAME } from "../core/registry.mjs";
const ENTRY = new RegExp(`^(${REPO_NAME.source.slice(1, -1)})#([1-9]\\d{0,9})$`);
const KEY_ENTRY = /^([A-Za-z0-9][A-Za-z0-9_-]{0,99})-([1-9]\d{0,9})$/;
function entryOf(entry) {
  const path = ENTRY.exec(entry), key = path ? null : KEY_ENTRY.exec(entry);
  const [, tracker = "", n = ""] = path ?? key ?? [];
  return path || key ? { tracker, n: Number(n), key: key !== null } : null;
}
const refOf = (tracker, n, key) => key ? `${tracker}-${n}` : `${tracker}#${n}`;
function queued(list, edit) {
  const at = list.findIndex((e) => e.toLowerCase() === edit.issue.toLowerCase());
  if (edit.verb === "add" && at >= 0) throw new Error(`${edit.issue} is queued already, at ${at + 1}: cedarloom queue move ${edit.issue} <position>`);
  if (edit.verb !== "add" && at < 0) throw new Error(`${edit.issue} is not queued`);
  const rest = list.filter((_, i) => i !== at);
  if (edit.verb === "remove") return rest;
  const to = Math.min((edit.position ?? rest.length + 1) - 1, rest.length);
  return [...rest.slice(0, to), edit.issue, ...rest.slice(to)];
}
function resolve(entries, read, place, labels) {
  const start = [], held = [], closed = [];
  let top = true;
  for (const entry of entries) {
    const head = top;
    const parsed = entryOf(entry);
    if (!parsed) {
      held.push({ entry, reason: "not an issue as owner/repo#number or KEY-number" });
      continue;
    }
    const at = place(parsed.tracker);
    if (typeof at === "string") {
      held.push({ entry, reason: at });
      continue;
    }
    try {
      const issue = read(entry);
      if (!issue.open) {
        closed.push(entry);
        continue;
      }
      const { session, needsHuman, deferred } = labels(at.repo);
      const has = (l) => issue.labels.some((n) => n.toLowerCase() === l.toLowerCase());
      const label = [session, needsHuman].find(has);
      if (label) {
        held.push({ entry, reason: `it has ${label}` });
        continue;
      }
      if (issue.pulled) {
        held.push({ entry, reason: "an open pull request closes it" });
        continue;
      }
      if (has(deferred)) {
        start.push({ ref: entry, position: start.length });
        continue;
      }
      const leaves = [], seen = /* @__PURE__ */ new Set();
      const visit = (ref, path) => {
        seen.add(ref.toLowerCase());
        const it = ref === entry ? issue : read(ref);
        if (!it.open) return null;
        const parkedAs = ref === entry ? null : labels(place(entryOf(ref).tracker).repo).deferred;
        if (parkedAs !== null && it.labels.some((n) => n.toLowerCase() === parkedAs.toLowerCase())) return `blocker ${ref} has ${parkedAs}`;
        const blockers = it.blockers();
        if (!blockers.length) {
          if (!it.pulled) leaves.push(ref);
          return null;
        }
        for (const b of blockers) {
          const of = entryOf(b);
          if (!of || typeof place(of.tracker) === "string") return `blocker ${b} is outside the watched repositories and trackers`;
          if (path.some((p) => p.toLowerCase() === b.toLowerCase())) return `its blockers form a cycle: ${[...path, b].join(" -> ")}`;
          if (seen.has(b.toLowerCase())) continue;
          const why2 = visit(b, [...path, b]);
          if (why2) return why2;
        }
        return null;
      };
      const why = visit(entry, [entry]);
      if (why) {
        held.push({ entry, reason: why });
        continue;
      }
      let added = false;
      for (const ref of leaves) if (!start.some((s) => s.ref.toLowerCase() === ref.toLowerCase())) {
        start.push({ ref, position: start.length, ...head ? { head: true } : {} });
        added = true;
      }
      if (added) top = false;
    } catch (e) {
      held.push({ entry, reason: e.message });
    }
  }
  return { start, held, closed };
}
export {
  ENTRY,
  entryOf,
  queued,
  refOf,
  resolve
};
