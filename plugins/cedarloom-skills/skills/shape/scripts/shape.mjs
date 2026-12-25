// Plans and refines one or multiple goals using composable checklist templates and renders settled decisions and open
// questions in one uniform bulk text from a format template.
// Usage: node shape.mjs resolve [--templates <a,b>] [--format <file>] [--json]
//        node shape.mjs render <input.json> [--format <file>]
//
// Templates are shipped names or files (--templates), the format a shipped one or a file (--format); both files resolve against
// the working folder. Exit 0 on success, 1 on unexpected failure, 2 on bad input, template or format.

// plugins/cedarloom-skills/skills/shape/scripts/shape.mts
import { readFileSync as readFileSync2, realpathSync as realpathSync2 } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
import { parseArgs } from "node:util";

// packages/shared/src/help.mts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
function help(url, args, more = "") {
  if (args[0] !== "--help") return false;
  const lines = readFileSync(fileURLToPath(url), "utf8").split(/\r?\n/);
  const head = lines.slice(lines[0]?.startsWith("#!") ? 1 : 0);
  const end = head.findIndex((line2) => !line2.startsWith("//"));
  const comment = head.slice(0, end < 0 ? head.length : end).map((line2) => line2.replace(/^\/\/ ?/, ""));
  process.stdout.write(`${[...comment, more].filter(Boolean).join("\n")}
`);
  return true;
}

// plugins/cedarloom-skills/lib/main.mts
import { realpathSync } from "node:fs";
import { fileURLToPath as fileURLToPath2 } from "node:url";
function isMain(url) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath2(url));
  } catch {
    return false;
  }
}

// plugins/cedarloom-skills/skills/shape/scripts/shape.mts
var BadInput = class extends Error {
};
var ASSETS_DIR = fileURLToPath3(new URL("../assets", import.meta.url));
var DEFAULT_FORMAT_PATH = join(ASSETS_DIR, "format.md");
var DEFAULT_TEMPLATES_DIR = join(ASSETS_DIR, "templates");
var CONFIDENCE_LEVELS = /* @__PURE__ */ new Set(["high", "medium", "low"]);
var DEFAULT_TEMPLATES = ["general", "architecture", "tickets"];
var TEMPLATE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
var TOP_KEYS = /* @__PURE__ */ new Set(["summary", "decisions", "questions"]);
var DECISION_KEYS = /* @__PURE__ */ new Set(["id", "topic", "title", "decision", "reason", "pros", "cons", "confidence"]);
var QUESTION_KEYS = /* @__PURE__ */ new Set(["topic", "question", "context", "options", "recommended", "reason", "confidence"]);
var OPTION_KEYS = /* @__PURE__ */ new Set(["text", "pros", "cons"]);
var TOKEN = /\{\{#([a-zA-Z]+)\}\}([\s\S]*?)\{\{\/\1\}\}|\{\{([a-zA-Z]+)\}\}/g;
var QUESTIONS_SECTION = /\{\{#questions\}\}([\s\S]*?)\{\{\/questions\}\}/;
var OPTIONS_SECTION = /\{\{#options\}\}([\s\S]*?)\{\{\/options\}\}/;
var SECTION_BLOCK = /\{\{#([a-zA-Z]+)\}\}[\s\S]*?\{\{\/\1\}\}/g;
var FULL_SECTION_OPEN = /\{\{#(?:questions|decisions)\}\}/;
var REQUIRED_QUESTION_TAGS = [
  "{{n}}",
  "{{question}}",
  "{{#options}}",
  "{{key}}",
  "{{text}}",
  "{{/options}}",
  "{{recommended}}",
  "{{confidence}}"
];
var ITEM_SCHEMA = { text: "" };
var OPTION_SCHEMA = {
  key: "",
  text: "",
  pros: [ITEM_SCHEMA],
  cons: [ITEM_SCHEMA],
  hasPros: [{}],
  hasCons: [{}]
};
var DECISION_SCHEMA = {
  id: "",
  topic: "",
  hasTopic: [{}],
  title: "",
  decision: "",
  reason: "",
  confidence: "",
  pros: [ITEM_SCHEMA],
  cons: [ITEM_SCHEMA],
  hasPros: [{}],
  hasCons: [{}]
};
var QUESTION_SCHEMA = {
  n: "",
  topic: "",
  hasTopic: [{}],
  question: "",
  context: "",
  recommended: "",
  reason: "",
  confidence: "",
  options: [OPTION_SCHEMA],
  hasOptions: [{}]
};
var ROOT_SCHEMA = {
  summary: "",
  decisionCount: "",
  questionCount: "",
  answer: "",
  hasDecisions: [{}],
  hasQuestions: [{}],
  noQuestions: [{}],
  decisions: [DECISION_SCHEMA],
  questions: [QUESTION_SCHEMA]
};
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readTextFile(file, label, optional) {
  try {
    return readFileSync2(file, "utf8");
  } catch (e) {
    const code = e.code;
    if (code === "ENOENT") {
      if (optional) return null;
      throw new BadInput(`${label} not found`);
    }
    if (code === "EISDIR") throw new BadInput(`${label} is a directory, not a file`);
    if (code === "ENOTDIR") throw new BadInput(`${label} path has a non-directory component`);
    if (code === "ELOOP") throw new BadInput(`${label} has a circular symlink`);
    throw e;
  }
}
function line(value, what) {
  if (typeof value !== "string" || !value.trim()) throw new BadInput(`${what} must be a non-empty string`);
  return value.trim().replace(/\s+/g, " ");
}
function pathValue(value, what) {
  if (typeof value !== "string" || !value.trim()) throw new BadInput(`${what} must be a non-empty string`);
  if (/[\r\n]/.test(value)) throw new BadInput(`${what} must not contain line breaks`);
  return value.trim();
}
function parseConfidence(value, what) {
  if (typeof value !== "string" || !CONFIDENCE_LEVELS.has(value)) {
    throw new BadInput(`${what} must be high, medium, or low`);
  }
  return value;
}
function parseStringList(value, what) {
  if (value === void 0) return [];
  if (!Array.isArray(value)) throw new BadInput(`${what} must be an array of strings`);
  return value.map((item, i) => line(item, `${what}[${i}]`));
}
function parseOptionValue(value, what) {
  if (typeof value === "string") {
    return { text: line(value, what), pros: [], cons: [] };
  }
  if (!isRecord(value)) {
    throw new BadInput(`${what} must be a string or an object with text, optional pros and cons`);
  }
  const extra = Object.keys(value).find((k) => !OPTION_KEYS.has(k));
  if (extra) throw new BadInput(`${what}.${extra} is no field; fields: ${[...OPTION_KEYS].join(", ")}`);
  return {
    text: line(value["text"], `${what}.text`),
    pros: parseStringList(value["pros"], `${what}.pros`),
    cons: parseStringList(value["cons"], `${what}.cons`)
  };
}
function parseShapeInput(data) {
  if (!isRecord(data)) throw new BadInput("the input file must hold a JSON object");
  const extraTop = Object.keys(data).find((k) => !TOP_KEYS.has(k));
  if (extraTop) throw new BadInput(`top-level ${extraTop} is no field; fields: ${[...TOP_KEYS].join(", ")}`);
  const summary = line(data["summary"], "summary");
  const rawDecisions = data["decisions"];
  const rawQuestions = data["questions"];
  if (rawDecisions !== void 0 && !Array.isArray(rawDecisions)) {
    throw new BadInput("decisions must be an array");
  }
  if (rawQuestions !== void 0 && !Array.isArray(rawQuestions)) {
    throw new BadInput("questions must be an array");
  }
  const seenIds = /* @__PURE__ */ new Set();
  const decisions = (rawDecisions ?? []).map((item, i) => {
    const at = `decisions[${i}]`;
    if (!isRecord(item)) throw new BadInput(`${at} must be an object`);
    const extra = Object.keys(item).find((k) => !DECISION_KEYS.has(k));
    if (extra) throw new BadInput(`${at}.${extra} is no field; fields: ${[...DECISION_KEYS].join(", ")}`);
    const id = item["id"] === void 0 ? `D${i + 1}` : line(item["id"], `${at}.id`);
    if (!/^\S+$/.test(id)) throw new BadInput(`${at}.id "${id}" must be one word`);
    if (seenIds.has(id)) throw new BadInput(`${at}.id "${id}" duplicates an earlier decision id`);
    seenIds.add(id);
    return {
      id,
      topic: item["topic"] === void 0 ? "" : line(item["topic"], `${at}.topic`),
      title: line(item["title"], `${at}.title`),
      decision: line(item["decision"], `${at}.decision`),
      reason: line(item["reason"], `${at}.reason`),
      pros: parseStringList(item["pros"], `${at}.pros`),
      cons: parseStringList(item["cons"], `${at}.cons`),
      confidence: parseConfidence(item["confidence"], `${at}.confidence`)
    };
  });
  const questions = (rawQuestions ?? []).map((item, i) => {
    const at = `questions[${i}]`;
    if (!isRecord(item)) throw new BadInput(`${at} must be an object`);
    const extra = Object.keys(item).find((k) => !QUESTION_KEYS.has(k));
    if (extra) throw new BadInput(`${at}.${extra} is no field; fields: ${[...QUESTION_KEYS].join(", ")}`);
    const out = {
      topic: item["topic"] === void 0 ? "" : line(item["topic"], `${at}.topic`),
      question: line(item["question"], `${at}.question`),
      context: line(item["context"], `${at}.context`),
      recommended: line(item["recommended"], `${at}.recommended`),
      reason: line(item["reason"], `${at}.reason`),
      confidence: parseConfidence(item["confidence"], `${at}.confidence`)
    };
    if (item["options"] !== void 0) {
      const rawOptions = item["options"];
      if (!isRecord(rawOptions) || Object.keys(rawOptions).length < 2) {
        throw new BadInput(`${at}.options must map at least two keys to their text`);
      }
      const options = /* @__PURE__ */ Object.create(null);
      for (const [key, val] of Object.entries(rawOptions)) {
        if (!/^\S+$/.test(key)) throw new BadInput(`${at}.options key "${key}" must be one word`);
        options[key] = parseOptionValue(val, `${at}.options.${key}`);
      }
      if (!Object.hasOwn(options, out.recommended)) {
        throw new BadInput(`${at}.recommended must be one of its option keys: ${Object.keys(options).join(", ")}`);
      }
      out.options = options;
    }
    return out;
  });
  if (decisions.length === 0 && questions.length === 0) {
    throw new BadInput("input must contain at least one decision or question");
  }
  return { summary, decisions, questions };
}
function fill(text, scopes) {
  const look = (name) => scopes.find((s) => Object.hasOwn(s, name))?.[name];
  const stray = /\{\{[^}]*\}\}/.exec(text.replace(TOKEN, ""));
  if (stray) throw new BadInput(`template: ${stray[0]} is no placeholder or closed section`);
  return text.replace(TOKEN, (_, section, body, name) => {
    const value = look(section ?? name ?? "");
    if (section !== void 0) {
      if (!Array.isArray(value)) throw new BadInput(`template: {{#${section}}} is no section here`);
      return value.map((item) => fill(body ?? "", [item, ...scopes])).join("");
    }
    if (typeof value !== "string") throw new BadInput(`template: {{${name}}} is no placeholder here`);
    return value;
  });
}
function stripComments(text) {
  let out = text;
  for (let last = ""; out !== last; ) {
    last = out;
    out = out.replace(/^[ \t]*<!--(?:(?!-->)[\s\S])*-->[ \t]*(?:\n|$)/gm, "").replace(/<!--[\s\S]*?-->/g, "");
  }
  if (out.includes("<!--")) throw new BadInput("template: a <!-- comment without its -->");
  return out;
}
function cleanTemplate(text) {
  return stripComments(text.replace(/\r\n?/g, "\n")).replace(/^[ \t]*(\{\{[#/][a-zA-Z]+\}\})[ \t]*\n/gm, "$1").replace(/^[ \t]*(\{\{[#/][a-zA-Z]+\}\})[ \t]*$/gm, "$1");
}
function stripNestedSections(body) {
  let out = body;
  for (let last = ""; out !== last; ) {
    last = out;
    out = out.replace(SECTION_BLOCK, "");
  }
  return out;
}
function layout(template) {
  const own = cleanTemplate(template);
  const block = own.trim();
  if (!block) throw new BadInput("template: empty");
  const isFull = FULL_SECTION_OPEN.test(own);
  const text = isFull ? own : cleanTemplate(readFileSync2(DEFAULT_FORMAT_PATH, "utf8")).replace(
    QUESTIONS_SECTION,
    () => `{{#questions}}${block}
{{/questions}}`
  );
  fill(text, [ROOT_SCHEMA]);
  const qMatch = QUESTIONS_SECTION.exec(text);
  const qBody = qMatch?.[1] ?? "";
  const qTopLevel = stripNestedSections(qBody);
  const qWithOptions = qBody.replace(/\{\{#hasOptions\}\}([\s\S]*?)\{\{\/hasOptions\}\}/g, "$1");
  const optMatch = OPTIONS_SECTION.exec(
    qWithOptions.replace(/\{\{#(?!options\}\})([a-zA-Z]+)\}\}[\s\S]*?\{\{\/\1\}\}/g, "")
  );
  const optTopLevel = optMatch ? stripNestedSections(optMatch[1] ?? "") : "";
  const missing = [];
  for (const tag of ["{{n}}", "{{question}}"]) {
    if (!qTopLevel.includes(tag)) missing.push(tag);
  }
  if (!optMatch) {
    missing.push("{{#options}}", "{{key}}", "{{text}}", "{{/options}}");
  } else {
    for (const tag of ["{{key}}", "{{text}}"]) {
      if (!optTopLevel.includes(tag)) missing.push(tag);
    }
  }
  for (const tag of ["{{recommended}}", "{{confidence}}"]) {
    if (!qTopLevel.includes(tag)) missing.push(tag);
  }
  if (missing.length) {
    throw new BadInput(`template: each question must show ${REQUIRED_QUESTION_TAGS.join(" ")}; missing ${missing.join(" ")}`);
  }
  return text;
}
function render(input, template) {
  const answer = input.questions.length ? input.questions.map((q, i) => `${i + 1} ${q.recommended}`).join(", ") : "ok";
  const scope = {
    summary: input.summary,
    decisionCount: String(input.decisions.length),
    questionCount: String(input.questions.length),
    answer,
    hasDecisions: input.decisions.length ? [{}] : [],
    hasQuestions: input.questions.length ? [{}] : [],
    noQuestions: input.questions.length === 0 ? [{}] : [],
    decisions: input.decisions.map((d) => ({
      id: d.id,
      topic: d.topic,
      hasTopic: d.topic ? [{}] : [],
      title: d.title,
      decision: d.decision,
      reason: d.reason,
      confidence: d.confidence,
      pros: d.pros.map((text) => ({ text })),
      cons: d.cons.map((text) => ({ text })),
      hasPros: d.pros.length ? [{}] : [],
      hasCons: d.cons.length ? [{}] : []
    })),
    questions: input.questions.map((q, i) => {
      const options = Object.entries(q.options ?? {}).map(([key, opt]) => ({
        key,
        text: opt.text,
        pros: opt.pros.map((text) => ({ text })),
        cons: opt.cons.map((text) => ({ text })),
        hasPros: opt.pros.length ? [{}] : [],
        hasCons: opt.cons.length ? [{}] : []
      }));
      return {
        n: String(i + 1),
        topic: q.topic,
        hasTopic: q.topic ? [{}] : [],
        question: q.question,
        context: q.context,
        recommended: q.recommended,
        reason: q.reason,
        confidence: q.confidence,
        options,
        hasOptions: options.length ? [{}] : []
      };
    })
  };
  return `${fill(layout(template), [scope]).replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim()}
`;
}
function canonicalTemplateName(spec) {
  if (TEMPLATE_NAME.test(spec)) return spec;
  const base = basename(spec, ".md");
  return base || basename(spec);
}
function resolveOneTemplate(spec, cwd) {
  if (TEMPLATE_NAME.test(spec)) {
    const shippedPath = join(DEFAULT_TEMPLATES_DIR, `${spec}.md`);
    const shippedText = readTextFile(shippedPath, `template ${spec}`, true);
    if (shippedText === null) throw new BadInput(`template "${spec}" not found in the shipped templates`);
    return { name: spec, source: "shipped", path: shippedPath, content: shippedText };
  }
  const abs = resolve(cwd, spec);
  const content = readTextFile(abs, `template ${spec}`, false);
  return { name: canonicalTemplateName(spec), source: "cli", path: abs, content: content ?? "" };
}
function resolveFormatOnly(cliFormat, cwd = process.cwd()) {
  if (cliFormat !== void 0) {
    const abs = resolve(cwd, cliFormat);
    const content = readTextFile(abs, `format ${cliFormat}`, false);
    return { source: "cli", path: abs, content: content ?? "" };
  }
  return { source: "shipped", path: DEFAULT_FORMAT_PATH, content: readFileSync2(DEFAULT_FORMAT_PATH, "utf8") };
}
function resolveConfig(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const specs = options.templates ?? DEFAULT_TEMPLATES;
  if (specs.length === 0) throw new BadInput("--templates must list at least one template");
  const templates = [];
  const seenPaths = /* @__PURE__ */ new Set();
  for (const spec of specs) {
    const item = resolveOneTemplate(pathValue(spec, "--templates entry"), cwd);
    const keyPath = realpathSync2(item.path);
    if (seenPaths.has(keyPath)) continue;
    seenPaths.add(keyPath);
    templates.push(item);
  }
  const format = resolveFormatOnly(options.format, cwd);
  layout(format.content);
  return { format, templates };
}
function formatResolveText(resolved) {
  const lines = [
    `Format: ${resolved.format.source} (${resolved.format.path})`,
    `Templates (${resolved.templates.length}): ${resolved.templates.map((t) => `${t.name} [${t.source}]`).join(", ")}`,
    ""
  ];
  for (const t of resolved.templates) {
    lines.push(`--- template: ${t.name} (${t.source}: ${t.path}) ---`);
    lines.push(t.content.trimEnd());
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}
`;
}
function parseTemplateCsv(raw) {
  const parts = raw.split(",").map((p) => p.trim());
  if (parts.length === 0 || parts.some((p) => !p)) {
    throw new BadInput("--templates must be a comma-separated list of non-empty template names or paths");
  }
  return parts;
}
function runResolve(args) {
  const usage = "usage: node shape.mjs resolve [--templates <a,b>] [--format <file>] [--json]";
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        templates: { type: "string" },
        format: { type: "string" },
        json: { type: "boolean", default: false }
      },
      allowPositionals: true
    });
  } catch (e) {
    if (String(e.code).startsWith("ERR_PARSE_ARGS_")) {
      throw new BadInput(`${e.message}; ${usage}`);
    }
    throw e;
  }
  if (parsed.positionals.length > 0) throw new BadInput(`unexpected argument "${parsed.positionals[0]}"; ${usage}`);
  const opts = {};
  if (parsed.values.templates !== void 0) opts.templates = parseTemplateCsv(parsed.values.templates);
  if (parsed.values.format !== void 0) opts.format = parsed.values.format;
  const resolved = resolveConfig(opts);
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify(resolved, null, 2)}
`);
  } else {
    process.stdout.write(formatResolveText(resolved));
  }
}
function runRender(args) {
  const usage = "usage: node shape.mjs render <input.json> [--format <file>]";
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        format: { type: "string" }
      },
      allowPositionals: true
    });
  } catch (e) {
    if (String(e.code).startsWith("ERR_PARSE_ARGS_")) {
      throw new BadInput(`${e.message}; ${usage}`);
    }
    throw e;
  }
  if (parsed.positionals.length !== 1) throw new BadInput(usage);
  const inputPath = parsed.positionals[0] ?? "";
  const text = readTextFile(resolve(inputPath), `input file ${inputPath}`, false);
  let data;
  try {
    data = JSON.parse(text ?? "");
  } catch (e) {
    if (e instanceof SyntaxError) throw new BadInput(`input file: ${e.message}`);
    throw e;
  }
  const input = parseShapeInput(data);
  const format = resolveFormatOnly(parsed.values.format);
  process.stdout.write(render(input, format.content));
}
function main(args) {
  const usage = "usage: node shape.mjs <resolve|render> [options]";
  const [sub, ...rest] = args;
  if (!sub) throw new BadInput(usage);
  if (sub === "resolve") {
    runResolve(rest);
    return;
  }
  if (sub === "render") {
    runRender(rest);
    return;
  }
  throw new BadInput(`unknown subcommand "${sub}"; ${usage}`);
}
if (isMain(import.meta.url) && !help(import.meta.url, process.argv.slice(2))) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`shape: ${e.message.split("\n")[0]}`);
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
export {
  BadInput,
  layout,
  parseShapeInput,
  render
};
