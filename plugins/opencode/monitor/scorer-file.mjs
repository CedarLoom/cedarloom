import { FRONT_MATTER, readFrontMatter } from "../core/front-matter.mjs";
const error = (rule, file, line, message) => ({ rule, file, line, message });
const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const fieldText = (fm, key) => {
  const value = fm.data[key];
  return typeof value === "string" ? value.replace(/\n+$/, "") : void 0;
};
const frontMatterFindings = (file, fm, keys, rule, kind) => Object.keys(fm.data).filter((key) => !keys.includes(key)).map((key) => error(rule, file, fm.lines[key] ?? null, `${key} is no ${kind} front matter key`));
const SCORER_KEYS = ["name", "description", "workers", "stages", "scopeMode", "output", "labels", "passingScore", "samplingRate", "model", "runner", "secrets", "mcpServers"];
const LABEL_KEYS = ["value", "score", "description"];
const decimal = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : void 0;
const scalarText = (value) => typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : void 0;
function scorerOf(file, text) {
  const fm = readFrontMatter(text);
  if ("error" in fm) return { findings: [error("front-matter", file, fm.line, fm.error)] };
  const bad = (key, message) => error("scorer-value", file, fm.lines[key] ?? null, message);
  const out = frontMatterFindings(file, fm, [...SCORER_KEYS, ...Object.keys(fm.data).filter((k) => k.startsWith("x-"))], "scorer-key", "scorer");
  const name = fieldText(fm, "name")?.trim();
  if (!name) out.push(bad("name", "name missing"));
  if (fm.data["description"] != null && fieldText(fm, "description") === void 0) out.push(bad("description", "description must be a string"));
  const targets = ["workers", "stages", "scopeMode"].filter((k) => k in fm.data);
  if (targets.length !== 1) out.push(bad(targets[1] ?? "name", "name exactly one of workers, stages and scopeMode"));
  if ("scopeMode" in fm.data && fieldText(fm, "scopeMode") !== "task") out.push(bad("scopeMode", "scopeMode must be task"));
  const passingScore = decimal(fm.data["passingScore"]);
  if (passingScore === void 0 || passingScore > 1) out.push(bad("passingScore", "passingScore must be a number from 0 to 1"));
  const samplingRate = "samplingRate" in fm.data ? decimal(fm.data["samplingRate"]) : 100;
  if (samplingRate === void 0 || samplingRate > 100) out.push(bad("samplingRate", "samplingRate must be a number from 0 to 100"));
  const raw = fm.data["labels"];
  const labels = (Array.isArray(raw) && raw.every(isRecord) ? raw : []).map((l) => ({ value: scalarText(l["value"])?.trim() ?? "", score: decimal(l["score"]), description: scalarText(l["description"]) ?? "", keys: Object.keys(l), raw: Object.entries(l) }));
  if (labels.length < 2) out.push(bad("labels", "labels must be a list of at least 2 maps of value, score and description"));
  for (const l of labels) {
    const unknown = l.keys.filter((k) => !LABEL_KEYS.includes(k) && !k.startsWith("x-"));
    if (unknown.length) out.push(bad("labels", `${unknown.join(", ")} is no label key`));
    if (l.raw.some(([k, v]) => (LABEL_KEYS.includes(k) || k.startsWith("x-")) && typeof v === "object" && v !== null)) out.push(bad("labels", `label ${l.value}: a value is not a scalar`));
    if (!l.value) out.push(bad("labels", "a label has no value"));
    if (l.score === void 0 || l.score > 1) out.push(bad("labels", `label ${l.value}: score must be a number from 0 to 1`));
  }
  if (new Set(labels.map((l) => l.value)).size !== labels.length) out.push(bad("labels", "label values must differ"));
  if (passingScore !== void 0 && labels.length >= 2 && !(labels.some((l) => (l.score ?? -1) >= passingScore) && labels.some((l) => (l.score ?? 2) < passingScore)))
    out.push(bad("labels", "labels need one score at or above passingScore and one below it"));
  const rubric = text.replace(/\r\n/g, "\n").replace(FRONT_MATTER, "").trim();
  if (!rubric) out.push(error("scorer-value", file, null, "the rubric, the text after the front matter, is empty"));
  if (out.length) return { findings: out };
  const description = fieldText(fm, "description") ?? "";
  const scorer = { name, description, labels: labels.map(({ value, score, description: d }) => ({ value, score, description: d })), passingScore, samplingRate, rubric };
  return { scorer, findings: out };
}
export {
  scorerOf
};
