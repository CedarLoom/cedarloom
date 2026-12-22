import { BATCH_LABEL, RISKS } from "../core/flow.mjs";
import { inAreas } from "./ready.mjs";
import { SHARED } from "../shared/order.mjs";
const keysOf = (i, areas) => {
  if (i.group) return { kind: "hand", keys: [i.group] };
  const named = i.labels.map((l) => l.toLowerCase()).filter((l) => l.startsWith(`${BATCH_LABEL}:`)).sort()[0];
  if (named) return { kind: "label", keys: [named] };
  if (i.milestone) return { kind: "milestone", keys: [i.milestone] };
  const areaOf = (f) => inAreas([f], areas).find((a) => a !== SHARED) ?? (f.split("/").slice(0, -1).slice(0, 2).join("/") || ".");
  return { kind: "area", keys: [.../* @__PURE__ */ new Set([...i.files.map(areaOf), ...i.labels.map((l) => l.toLowerCase()).filter((l) => /^area[:/]/.test(l))])] };
};
function groupBatches(issues, batch, solo, areas = []) {
  const groups = [], placed = /* @__PURE__ */ new Map();
  const batchable = new Set(issues.filter((i) => i.risk !== "critical" && !solo.has(i.number)).map((i) => i.number));
  const blockersOf = (i) => i.blockers.map((b) => /^#\d+$/.test(b) ? Number(b.slice(1)) : null);
  let rest = issues.filter((i) => batchable.has(i.number) && blockersOf(i).every((n) => n !== null && batchable.has(n)));
  for (let progress = true; progress && rest.length; ) {
    progress = false;
    for (const i of rest.filter((r) => blockersOf(r).every((n) => placed.has(n)))) {
      const { kind, keys } = keysOf(i, areas), blockers = blockersOf(i);
      const fits = (g) => g.kind === kind && keys.some((k) => g.keys.has(k)) && (kind === "hand" || g.members.length < batch.issues && (/* @__PURE__ */ new Set([...g.files, ...i.files])).size <= batch.softFiles) && blockers.every((n) => placed.get(n) === g);
      const group = groups.find(fits) ?? (blockers.length || !keys.length ? void 0 : { kind, keys: /* @__PURE__ */ new Set(), members: [], files: /* @__PURE__ */ new Set() });
      rest = rest.filter((r) => r !== i);
      progress = true;
      if (!group) continue;
      if (!groups.includes(group)) groups.push(group);
      group.members.push(i);
      for (const k of keys) group.keys.add(k);
      for (const f of i.files) group.files.add(f);
      placed.set(i.number, group);
    }
  }
  return groups.filter((g) => g.members.length > 1).map((g) => {
    const risk = RISKS[Math.max(...g.members.map((m) => RISKS.indexOf(m.risk)))];
    return { issues: g.members.map((m) => m.number), risk, flow: batch.flow[risk], by: why(g), files: [...g.files].sort() };
  });
}
const why = (g) => `${g.kind} ${[...g.keys].join(", ")}`;
const sizeOfAll = (sizes) => sizes.every((s) => s === "S") ? "S" : sizes.every((s) => s === "S" || s === "M") ? "M" : null;
export {
  groupBatches,
  sizeOfAll
};
