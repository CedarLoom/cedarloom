// Usage: node text.mjs <kind>: prints the most words of the filled text, where the kind has a cap, and the kind's fields, each with what it holds and its limits, as JSON.
// Usage: node text.mjs <kind> <fields file> <out file>: fills the kind's template from the fields (JSON), lints it and writes <out file>
// for --body-file (the question kind writes JSON with both question forms); prints the path. Exit 1 prints one line per problem and writes nothing.
// Usage: node text.mjs pr [<fields file> <out file>], in the checkout's root: with a pull request template of the checkout, else of the
// owner of its GitHub origin, prints where it came from and its sections, or fills each section the fields name by its heading and checks
// the body as check does; without one, the pr kind. Either way the body needs the five merge risk lines (a Merge risk section the
// template lacks is added, as Done when is) or it is refused. The fields file is the fields alone or a flow step's
// pull-request.json, whose `fields` it reads.
// Usage: node text.mjs check <file> [<template file>]: lints a text written to a project's own template, the template's own lines left out; exit 1 on a problem.
// --issue <issue body file> after a pr fill or a check: exit 1 unless the done rows are as many as the issue's Done when items, where it lists any.
// Usage: node text.mjs ready <file> [--red-first]: checks an issue body against the goal rules of a ready spec; exit 1 prints one line per problem.
// --red-first, once the rules pass: runs each done item's check in a detached worktree of origin/HEAD, run in a clone; exit 1 when
// every check passes there (the work is done) or one runs over 60 seconds. It runs the body's commands: only on a body you trust, or in a sandbox.
// Usage: node text.mjs template issue <owner> <out file>: writes the template a new work issue starts from, the checkout's own, else
// the owner's default in <owner>/.github, and prints where it came from; exit 1 prints why there is none.
// A "warning:" line (two sentences that may say one fact twice) changes no exit code.
// Exit 2 on a usage error or a file it cannot read.
import { execFileSync } from "node:child_process";
import { closeSync, constants, fstatSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { resolveProviders } from "@cedarloom/config/config";
import { hookFreeGit, program } from "@cedarloom/shared/git";
import { runGroupLine } from "@cedarloom/shared/process-group";
import { brief, prose, publicProblems, shown, uncommented, words } from "@cedarloom/shared/prose";
import { CHECK, doneItems, ready, statesStatus } from "@cedarloom/shared/issue-text";
import { hosted, hostProgram, links, runner } from "@cedarloom/providers/registry";
import { closingLines, KIND_CHECKS, KINDS } from "./text-kinds.mjs";
import { MERGE_RISK, MERGE_RISK_FORM, mergeRisk } from "@cedarloom/config/grade";
import { ownImages } from "@cedarloom/shared/images";
import { help } from "@cedarloom/shared/help";
import { dashValues } from "@cedarloom/shared/dash-values";
const providersOf = (folder = ".") => resolveProviders({ project: folder, skipProject: true });
const SAME_WORDS = 6;
const SAME_SHARE = 0.8;
const NEGATION = /\b(?:not|no|never|nor|none|nothing|without|cannot)\b|n't\b/i;
const STOP = new Set("a an the and or but if then than so of to in on at by for with from as is are was were be been it its this that these those not no do does did has have had will would can could may must should which who what when where how all any each one".split(" "));
const sentences = (value) => prose(value).split(/\n+|(?<=[.!?])\s+(?=\S)/).map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
const contentWords = (sentence) => new Set(sentence.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_./-]*/gu)?.filter((w) => !STOP.has(w)) ?? []);
const normal = (sentence) => sentence.toLowerCase().replace(/\s+/g, " ").replace(/[\s.,;:!?]+$/, "");
function lint(pieces) {
  const problems = [];
  const warnings = [];
  const seen = [];
  for (const { where, value } of pieces) {
    problems.push(...publicProblems(where, value));
    for (const sentence of sentences(value)) {
      const content = contentWords(sentence);
      if (content.size < SAME_WORDS) continue;
      const same = normal(sentence);
      const negated = NEGATION.test(sentence);
      const copy = seen.find((other) => other.normal === same);
      const twin = copy ?? seen.find((other) => {
        if (other.negated !== negated) return false;
        const shared = [...content].filter((w) => other.content.has(w)).length;
        return shared / (content.size + other.content.size - shared) >= SAME_SHARE;
      });
      if (copy) problems.push(`${where}: says again what ${copy.where} says: ${brief(sentence)}`);
      else if (twin) warnings.push(`${where}: may say again what ${twin.where} says (check the two): ${brief(sentence)}`);
      seen.push({ where, normal: same, content, negated });
    }
  }
  return { problems, warnings };
}
const isText = (value) => typeof value === "string" && value.trim() !== "";
function checkValue(where, field, value, pieces) {
  if (field.keys) {
    const keys = field.keys;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return [`${where}: an object with ${Object.keys(keys).join(", ")}`];
    const item = value;
    return [
      ...Object.keys(item).filter((key) => !Object.hasOwn(keys, key)).map((key) => `${where}.${key}: unknown field`),
      ...Object.entries(keys).flatMap(([key, sub]) => item[key] === void 0 ? sub.optional ? [] : [`${where}.${key}: missing`] : checkValue(`${where}.${key}`, sub, item[key], pieces))
    ];
  }
  if (!isText(value)) return [`${where}: a text`];
  if (field.oneOf && !field.oneOf.includes(value)) return [`${where}: one of ${field.oneOf.join(", ")}`];
  if (field.plain) return [];
  pieces.push({ where, value });
  const count = words(value).length;
  return field.words !== void 0 && count > field.words ? [`${where}: ${count} words, over ${field.words}`] : [];
}
function fill(kind, values, issue, repoLinks = links(providersOf().repository)) {
  const spec = KINDS[kind];
  if (!spec) throw new Error(`unknown kind ${kind}: ${Object.keys(KINDS).join(", ")}`);
  const pieces = [];
  const problems = Object.keys(values).filter((name) => !Object.hasOwn(spec.fields, name)).map((name) => `${name}: unknown field`);
  for (const [name, field] of Object.entries(spec.fields)) {
    const value = values[name];
    if (value === void 0) {
      if (!field.optional) problems.push(`${name}: missing`);
    } else if (field.items) {
      const [least, most] = field.items;
      if (!Array.isArray(value)) problems.push(`${name}: a list`);
      else {
        if (value.length < least || value.length > most) problems.push(`${name}: ${value.length} items, not ${least} to ${most}`);
        const { items: _list, ...each } = field;
        value.forEach((item, i) => problems.push(...checkValue(`${name}[${i}]`, each, item, pieces)));
      }
    } else problems.push(...checkValue(name, field, value, pieces));
  }
  if (!problems.length) problems.push(...KIND_CHECKS[kind]?.(values) ?? [], ...issue === void 0 ? [] : doneCount(values["done"]?.length ?? 0, issue));
  const { problems: found, warnings } = lint(pieces);
  problems.push(...found);
  const text = problems.length ? "" : spec.render(values, repoLinks.closingLine);
  problems.push(...imageProblems(text));
  if (kind === "pr" && text) {
    const meant = closingLines(values, repoLinks.closingLine);
    problems.push(...closingProblems(text, (line) => meant.includes(line)));
  }
  const count = words(text).length;
  if (spec.words !== void 0 && count > spec.words) problems.push(`body: ${count} words, over ${spec.words}`);
  return problems.length ? { text: null, problems, warnings } : { text, problems: [], warnings };
}
const check = (text, template2 = "", issue, repoLinks = links(providersOf().repository), pull = issue !== void 0) => {
  const fixed = new Set(template2.split("\n").map((line) => line.trim()).filter(Boolean));
  const body = uncommented(text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ""));
  const result = lint(body.split(/\n\s*\n/).map((block) => block.split("\n").filter((line) => !/^\s*(\||#{1,6}(\s|$))/.test(line) && !fixed.has(line.trim())).join("\n")).map((value, i) => ({ where: `paragraph ${i + 1}`, value })));
  const empty = /^\s*(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?) #\s*$/im;
  const example = repoLinks.closingLine("owner/repo", 1).replace(/1$/, "number");
  const providerClosed = repoLinks.closingLine("__R__", 0).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace("__R__", "[\\w.-]+/[\\w.-]+").replace("0", "[1-9]\\d*");
  const closed = new RegExp(`^\\s*(?:${providerClosed}|(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?) [\\w.-]+/[\\w.-]+#[1-9]\\d*|none)\\s*$`, "im");
  if (empty.test(template2) && (empty.test(body) || !closed.test(body))) {
    result.problems.push(`closing line: write ${example} for the task's issue, or None when it has none`);
  }
  if (pull || empty.test(template2)) result.problems.push(...closingProblems(body, (line) => fixed.has(line.trim()) || CLOSING_LINE.test(line)));
  result.problems.push(...imageProblems(uncommented(text)));
  if (issue !== void 0) {
    const rows = doneItems(text);
    result.problems.push(...doneCount(rows.length, issue), ...rows.flatMap((row, i) => statesStatus(row) ? [] : [`done row ${i + 1}: write its status, met, not met or not checked, first or after the item and a colon`]));
  }
  return result;
};
const imageProblems = (text) => ownImages(text).found.map((embed) => `an image embed from an outside host: ${embed} (make it a link)`);
const CLOSES = String.raw`(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?(?:[^\S\n]+|[^\S\n]*\n[^\S\n]*)(?:[\w.-]+(?:\/[\w.-]+)+)?#\d+`;
const CLOSING_LINE = new RegExp(String.raw`^\s*(?:(?:[-*+]|\d+[.)])\s+)?${CLOSES}(?:,\s+${CLOSES})*\s*$`, "i");
const closingProblems = (text, meant) => [...prose(text.split("\n").map((line) => meant(line) ? "" : line).join("\n")).matchAll(new RegExp(String.raw`\b${CLOSES}`, "gi"))].map(([found]) => `"${found.replace(/\s+/g, " ")}" closes that issue on the merge, whatever the words around it say: put another word there`);
const doneCount = (rows, issue) => {
  const items = doneItems(issue).length;
  return items === 0 || rows === items ? [] : [`done: ${rows} rows, the issue has ${items} Done when items`];
};
const CHECK_ENV = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ"];
const passes = async (command, cwd, cap) => {
  const env = Object.fromEntries(CHECK_ENV.flatMap((name) => process.env[name] === void 0 ? [] : [[name, process.env[name]]]));
  const { code, timedOut, error } = await runGroupLine(command, { cwd, env: { ...env, GIT_TERMINAL_PROMPT: "0" }, stdio: "ignore", timeoutMs: cap }).ended;
  if (error) throw error;
  return timedOut ? "slow" : code === 0;
};
async function redFirst(body, repo = ".", cap = 6e4) {
  const git = hookFreeGit(repo);
  const run = (...args) => git(...args).trim();
  const branch = run("for-each-ref", "--format=%(symref:short)", "refs/remotes/origin/HEAD");
  if (!branch) throw new Error(`${repo} has no origin/HEAD: run git remote set-head origin --auto in the clone`);
  const commit = run("rev-parse", "--verify", `${branch}^{commit}`);
  const worktrees = join(realpathSync(run("rev-parse", "--path-format=absolute", "--git-common-dir")), "worktrees");
  const folder = mkdtempSync(join(tmpdir(), "cedarloom-red-first-"));
  const tree = join(folder, "tree");
  let admin;
  try {
    run("worktree", "add", "--detach", tree, commit);
    const found = realpathSync(hookFreeGit(tree)("rev-parse", "--absolute-git-dir").trim());
    if (dirname(found) !== worktrees) throw new Error(`the worktree of ${tree} has its git folder at ${found}, outside ${worktrees}`);
    admin = found;
    const checks = doneItems(body).map((item) => CHECK.exec(item)?.[1] ?? "");
    for (const [i, command] of checks.entries()) {
      const passed = await passes(command, tree, cap);
      if (passed === "slow") return [`done[${i}]: its check ran over ${cap / 1e3} seconds and was stopped: too slow for the red-first check`];
      if (!passed) return [];
    }
    return [`done: every check already passes on ${branch} (${commit.slice(0, 12)}): the body describes work already done`];
  } finally {
    rmSync(folder, { recursive: true, force: true });
    if (admin) rmSync(admin, { recursive: true, force: true });
  }
}
const entries = (folder) => {
  try {
    return readdirSync(folder);
  } catch {
    return void 0;
  }
};
const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n)+/;
const readOwn = (folder, place, name) => {
  const dir = join(folder, place);
  if (realpathSync(dir) !== join(realpathSync(folder), place)) throw new Error(`${dir} is a link`);
  const file = join(dir, name);
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file} is no regular file`);
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
};
const notFound = (error) => /HTTP 404/.test(String(error.stderr ?? ""));
function template(kind, owner, folder = ".", cli) {
  const name = kind === "pr" ? "pull_request_template.md" : "work.md";
  const places = kind === "pr" ? [".github", "", "docs"] : [".github/ISSUE_TEMPLATE"];
  const body = (text) => kind === "issue" ? text.replace(FRONT_MATTER, "") : text;
  const fallback = `fill the ${kind === "pr" ? "pr" : "goal or bug"} kind`;
  for (const place of places) {
    const found = entries(join(folder, place))?.find((entry) => entry.toLowerCase() === name);
    if (found) return { text: body(readOwn(folder, place, found)), from: join(place, found) };
  }
  if (kind === "issue" && entries(join(folder, ".github", "ISSUE_TEMPLATE"))?.length) return { text: null, note: `the repository's own issue templates hold no ${name}: ${fallback}` };
  if (owner === void 0) return { text: null, note: `the checkout has no provider origin to name an owner whose default to read: ${fallback}` };
  const providers = providersOf(folder);
  const file = cli === void 0 ? hostProgram("repository", providers.repository) : cli;
  if (!file) return { text: null, note: `the ${providers.repository} CLI is not on PATH, so ${owner}/.github was not read: ${fallback}` };
  const { repository } = hosted(providers, runner({ program: file, env: () => ({ ...process.env, GH_PROMPT_DISABLED: "1" }), timeout: 3e4, maxBuffer: 1 << 20 }));
  const defaults = `${owner}/.github`;
  try {
    for (const place of places) {
      let listed;
      try {
        listed = repository.folderFiles(defaults, place);
      } catch (error) {
        if (notFound(error)) continue;
        throw error;
      }
      const found = listed.find((file2) => file2.toLowerCase() === name);
      if (found === void 0) continue;
      const path = place ? `${place}/${found}` : found;
      return { text: body(repository.rawFile(defaults, path)), from: `${defaults}/${path}` };
    }
    return { text: null, note: `neither the checkout nor ${owner}/.github has a ${kind === "pr" ? "pull request" : "work issue"} template: ${fallback}` };
  } catch (error) {
    const failed = `could not read the templates of ${owner}/.github (${shown(String(error.stderr ?? "")) || shown(error.message)})`;
    return { text: null, note: `${failed}: ${fallback}`, failed };
  }
}
const originOwner = (folder) => {
  const git = program("git");
  if (!git) return void 0;
  try {
    const url = execFileSync(git, ["-C", folder, "remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1e4, killSignal: "SIGKILL", windowsHide: true });
    return links(providersOf(folder).repository).parseRepository(url.trim())?.split("/")[0];
  } catch {
    return void 0;
  }
};
const FENCE = /^\s*(?:```|~~~)/;
const HEADING = /^#{1,6}[ \t]+(.*?)[ \t#]*$/;
const TOP = "(top)";
const ADDED = ["Done when", MERGE_RISK];
const sections = (template2) => {
  const lines = template2.replace(/\r\n?/g, "\n").split("\n");
  const found = [{ heading: TOP, line: -1, end: lines.length }];
  let fence = false;
  lines.forEach((line, i) => {
    if (FENCE.test(line)) fence = !fence;
    const heading = fence ? void 0 : HEADING.exec(line)?.[1];
    if (!heading) return;
    const last = found.at(-1);
    if (last) last.end = i;
    found.push({ heading, line: i, end: lines.length });
  });
  return found.map((section) => ({ ...section, text: lines.slice(section.line + 1, section.end).join("\n").trim() })).filter((section) => section.line >= 0 || section.text !== "");
};
function fillTemplate(template2, values) {
  const key = (name) => name.trim().toLowerCase();
  const parts = sections(template2);
  const has = (name) => parts.some((part) => key(part.heading) === key(name));
  const problems = Object.entries(values).flatMap(([name, value]) => [
    ...has(name) || ADDED.some((added2) => key(added2) === key(name)) ? [] : [`${name}: no section of the template, whose sections are ${parts.map((part) => part.heading).join(", ")}`],
    ...isText(value) ? [] : [`${name}: a text`]
  ]);
  if (problems.length) return { text: null, problems };
  const given = new Map(Object.entries(values).map(([name, value]) => [key(name), value.trim()]));
  const lines = template2.replace(/\r\n?/g, "\n").split("\n");
  const out = parts.flatMap((part) => {
    const value = given.get(key(part.heading));
    if (value === void 0) return lines.slice(Math.max(part.line, 0), part.end);
    return part.line < 0 ? [value, ""] : [lines[part.line] ?? "", "", value, ""];
  });
  const added = ADDED.flatMap((name) => {
    const value = has(name) ? void 0 : given.get(key(name));
    return value === void 0 ? [] : [`## ${name}

${value}`];
  });
  return { text: [out.join("\n").trimEnd(), ...added].filter(Boolean).join("\n\n") + "\n", problems: [] };
}
function pullRequest(values, issue, folder = ".", cli) {
  const repoLinks = links(providersOf(folder).repository);
  const found = template("pr", originOwner(folder), folder, cli);
  if (found.text === null) {
    if (found.failed) throw new Error(found.failed);
    return fill("pr", values, issue, repoLinks);
  }
  const filled = fillTemplate(found.text, values);
  if (filled.text === null) return { text: null, problems: filled.problems, warnings: [], from: found.from };
  const { problems, warnings } = check(filled.text, found.text, issue, repoLinks, true);
  const risk = mergeRisk(filled.text);
  if ("problem" in risk) problems.push(`${risk.problem}; give the ${MERGE_RISK_FORM}`);
  return { text: problems.length ? null : filled.text, problems, warnings, from: found.from };
}
const write = (to, text) => {
  const fd = openSync(to, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 420);
  try {
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
};
if (import.meta.main && !help(import.meta.url, process.argv.slice(2))) {
  try {
    const options = { issue: { type: "string" }, "red-first": { type: "boolean" } };
    const { values, positionals: args } = parseArgs({ args: dashValues(process.argv.slice(2), options), allowPositionals: true, options });
    const [kind, from, to, extra] = args;
    const issueFile = values.issue, red = values["red-first"] ?? false;
    if (issueFile !== void 0 && kind !== "pr" && kind !== "check") throw new Error("usage: --issue <issue body file> goes with a pr fill or check");
    if (red && kind !== "ready") throw new Error("usage: --red-first goes with ready");
    const issue = issueFile === void 0 ? void 0 : readFileSync(issueFile, "utf8");
    if (kind === "template" && from === "issue" && to !== void 0 && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(to) && extra !== void 0 && args.length === 4) {
      const found = template(from, to);
      if (found.text === null) {
        console.error(found.note);
        process.exitCode = 1;
      } else {
        write(extra, found.text);
        console.log(`${extra} (from ${found.from})`);
      }
    } else if (kind === "check" && from !== void 0 && extra === void 0) {
      const { problems, warnings } = check(readFileSync(from, "utf8"), to === void 0 ? "" : readFileSync(to, "utf8"), issue);
      for (const line of [...problems, ...warnings.map((w) => `warning: ${w}`)]) console.error(line);
      process.exitCode = problems.length ? 1 : 0;
    } else if (kind === "ready" && from !== void 0 && to === void 0) {
      const body = readFileSync(from, "utf8");
      const rules = ready(body);
      const problems = rules.length || !red ? rules : await redFirst(body);
      for (const line of problems) console.error(line);
      process.exitCode = problems.length ? 1 : 0;
    } else if (kind === "pr" && from === void 0 && issue === void 0) {
      const found = template("pr", originOwner("."));
      if (found.text === null && found.failed) throw new Error(found.failed);
      const fields = found.text === null ? { words: KINDS["pr"]?.words, fields: KINDS["pr"]?.fields } : { from: found.from, sections: { ...Object.fromEntries(sections(found.text).map((part) => [part.heading, part.text])), ...sections(found.text).some((part) => part.heading.toLowerCase() === MERGE_RISK.toLowerCase()) ? {} : { [MERGE_RISK]: `added: the ${MERGE_RISK_FORM}` } } };
      console.log(JSON.stringify(fields, null, 2));
    } else if (kind === "pr" && from !== void 0 && to !== void 0 && extra === void 0) {
      const values2 = JSON.parse(readFileSync(from, "utf8"));
      if (typeof values2 !== "object" || values2 === null || Array.isArray(values2)) throw new Error(`${from}: no JSON object`);
      const { fields } = values2;
      const result = pullRequest(typeof fields === "object" && fields !== null && !Array.isArray(fields) ? fields : values2, issue);
      for (const line of [...result.problems, ...result.warnings.map((w) => `warning: ${w}`)]) console.error(line);
      if (result.text === null) process.exitCode = 1;
      else {
        write(to, result.text);
        console.log(result.from === void 0 ? to : `${to} (from ${result.from})`);
      }
    } else if (kind !== void 0 && Object.hasOwn(KINDS, kind) && from === void 0 && issue === void 0) {
      console.log(JSON.stringify({ words: KINDS[kind]?.words, fields: KINDS[kind]?.fields }, null, 2));
    } else if (kind !== void 0 && Object.hasOwn(KINDS, kind) && from !== void 0 && to !== void 0 && extra === void 0) {
      const values2 = JSON.parse(readFileSync(from, "utf8"));
      if (typeof values2 !== "object" || values2 === null || Array.isArray(values2)) throw new Error(`${from}: no JSON object`);
      const result = fill(kind, values2, issue);
      for (const line of [...result.problems, ...result.warnings.map((w) => `warning: ${w}`)]) console.error(line);
      if (result.text === null) process.exitCode = 1;
      else {
        write(to, result.text);
        console.log(to);
      }
    } else throw new Error(`usage: node text.mjs <kind> [<fields file> <out file>], check <file> [<template file>], ready <file> [--red-first] or template issue <owner> <out file>; pr finds and fills a pull request template; --issue <issue body file> after a pr fill or check; kinds: ${Object.keys(KINDS).join(", ")}`);
  } catch (error) {
    const { code, path } = error;
    console.error(code === "ENOENT" && path !== void 0 ? `${path}: no such file` : error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
export {
  check,
  fill,
  fillTemplate,
  redFirst,
  template
};
