const GRADES = ["low", "medium", "high"];
const highest = (grades) => GRADES[Math.max(0, ...grades.map((g) => GRADES.indexOf(g)))] ?? "high";
const MERGE_RISK = "Merge risk";
const RATED = { low: "low", medium: "medium", high: "high" };
const LINES = [
  ["Alignment", RATED, "the risk it misses what was asked"],
  ["Impact", RATED, "how much breaks if it is wrong"],
  ["Verification", RATED, "the risk its checks missed a fault"],
  ["Door", { "two-way": "low", "one-way": "high" }, "whether a revert undoes it"],
  ["Error detection", RATED, "the risk a fault goes unnoticed"]
];
const MERGE_RISK_FORM = `five lines, in this order, each \`<label>: <rating> - <one line why>\` and each rating a risk, so low is safe: ${LINES.map(([label, ratings, rates]) => `${label}: ${Object.keys(ratings).join(" | ")} (${rates})`).join(", ")}`;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HEADING = /^#{1,6}[ \t]+(.*?)[ \t#]*$/;
function riskSection(body) {
  let text = body.replace(/\r\n?/g, "\n");
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  }
  const lines = text.split("\n");
  let fence = null;
  let inside = false;
  let found = false;
  let section = [];
  for (const line of lines) {
    const [, mark, rest = ""] = FENCE.exec(line) ?? [];
    if (fence === null && mark !== void 0 && !(mark[0] === "`" && rest.includes("`"))) {
      fence = mark;
      continue;
    }
    if (fence !== null) {
      if (mark !== void 0 && mark[0] === fence[0] && mark.length >= fence.length && /^[ \t]*$/.test(rest)) fence = null;
      continue;
    }
    const heading = HEADING.exec(line)?.[1];
    if (heading !== void 0) {
      inside = heading.trim().toLowerCase() === MERGE_RISK.toLowerCase();
      if (inside) {
        found = true;
        section = [];
      }
      continue;
    }
    if (inside && line.trim()) section.push(line.trim().replace(/^(?:[-*+]|\d+[.)])[ \t]+/, ""));
  }
  return found ? section : null;
}
function mergeRisk(body) {
  const section = riskSection(body);
  if (section === null) return { problem: `no ## ${MERGE_RISK} section` };
  if (section.length !== LINES.length) return { problem: `${MERGE_RISK}: ${section.length} lines, not ${LINES.length}` };
  const grades = [];
  for (const [i, [label, ratings]] of LINES.entries()) {
    const [, rating = "", why = ""] = new RegExp(`^${label}:[ \\t]*(\\S+)[ \\t]+-[ \\t]+(.*)$`).exec(section[i] ?? "") ?? [];
    const grade2 = Object.hasOwn(ratings, rating) ? ratings[rating] : void 0;
    if (!grade2 || !why.trim()) return { problem: `${MERGE_RISK} line ${i + 1}: "${section[i]}" is not \`${label}: ${Object.keys(ratings).join(" | ")} - <one line why>\`` };
    grades.push(grade2);
  }
  return { grade: highest(grades), lines: section };
}
const RISK = /\bRisk\W{0,6}(routine|elevated|critical)\b/gi;
const CLASS = { routine: "low", elevated: "medium", critical: "high" };
const issueGrade = (body) => {
  const found = [...body.matchAll(RISK)].map((m) => CLASS[(m[1] ?? "").toLowerCase()] ?? "high");
  return found.length ? highest(found) : null;
};
const REVERT_RATES = { medium: 0.1, high: 0.25 };
const REVERT_MIN = 5;
const builder = (t) => t.jobs.findLast((j) => j.kind === "build" || j.kind === "fix");
function revertRate(tasks, agent) {
  const merged = tasks.filter((t) => t.outcome === "merged" && builder(t)?.agent === agent);
  return { agent, reverted: merged.filter((t) => t.reverted !== null).length, merged: merged.length };
}
const revertGrade = (r) => {
  if (r.merged < REVERT_MIN) return null;
  const rate = r.reverted / r.merged;
  return rate >= REVERT_RATES.high ? "high" : rate >= REVERT_RATES.medium ? "medium" : "low";
};
function grade(i) {
  const risk = i.body === null ? { problem: "not counted on a pull request the watcher's login did not open" } : mergeRisk(i.body);
  const parts = [
    "problem" in risk ? ["high", `merge risk lines: ${risk.problem}`] : [risk.grade, `merge risk lines ${risk.grade}`],
    ...i.issues.map(({ ref, body }) => {
      if (body === null) return ["high", `${ref} cannot be read`];
      const g = issueGrade(body);
      return g === null ? ["low", `${ref} names no Risk class`] : [g, `${ref} Risk ${Object.keys(CLASS).find((k) => CLASS[k] === g)}`];
    }),
    ...i.critical ? [["high", "its build ran as critical work"]] : [],
    ...i.revert && "unread" in i.revert ? [["high", `revert rate of ${i.revert.agent} not read from tasks.jsonl`]] : [],
    ...i.revert && !("unread" in i.revert) ? [[revertGrade(i.revert) ?? "low", `revert rate of ${i.revert.agent} ${i.revert.reverted} of ${i.revert.merged} merged${i.revert.merged < REVERT_MIN ? `, below ${REVERT_MIN} not counted` : ""}`]] : []
  ];
  return { grade: highest(parts.map(([g]) => g)), reasons: parts.filter(([g]) => g !== "low").map(([, why]) => why), lines: "problem" in risk ? [] : risk.lines };
}
const GRADE_HIGH = "CedarLoom merge grade high at";
const gradeComment = (head, g, needsHuman) => [
  `${GRADE_HIGH} ${head}: ${g.reasons.join("; ")}. It gets \`${needsHuman}\` and does not merge by itself: merge it yourself once you have checked it.`,
  ...g.lines.length ? ["", `${MERGE_RISK}:`, "", ...g.lines.map((l) => `- ${l}`)] : []
].join("\n");
const MERGE_HOURS = "09:00-18:00";
const HOURS = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;
function inHours(window, now) {
  const [, h1, m1, h2, m2] = HOURS.exec(window) ?? [];
  const from = Number(h1) * 60 + Number(m1), to = Number(h2) * 60 + Number(m2), at = now.getHours() * 60 + now.getMinutes();
  return from < to ? at >= from && at < to : at >= from || at < to;
}
export {
  GRADE_HIGH,
  HOURS,
  MERGE_HOURS,
  MERGE_RISK,
  MERGE_RISK_FORM,
  builder,
  grade,
  gradeComment,
  inHours,
  mergeRisk,
  revertRate,
  riskSection
};
