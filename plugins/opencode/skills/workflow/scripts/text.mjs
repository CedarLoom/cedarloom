import { execFileSync, spawn } from "node:child_process";
import { closeSync, constants, fstatSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveProviders } from "../../../core/config.mjs";
import { hookFreeGit, program } from "../../../core/git.mjs";
import { ATTRIBUTION, EM_DASH, EMOJI, EMOTICON, prose, uncommented, words } from "../../../core/question.mjs";
import { hosted, hostProgram, links, REPO_NAME, runner } from "../../../core/registry.mjs";
import { CHECK, KIND_CHECKS, KINDS, MAX_DONE, MAX_DONE_L, SIZES } from "./text-kinds.mjs";
import { MERGE_RISK, MERGE_RISK_FORM, mergeRisk } from "../../../core/grade.mjs";
import { ownImages } from "../../../core/images.mjs";
import { help } from "../../../core/help.mjs";
const providersOf = (folder = ".") => resolveProviders({ project: folder, skipProject: true });
const SAME_WORDS = 6;
const SAME_SHARE = 0.8;
const NEGATION = /\b(?:not|no|never|nor|none|nothing|without|cannot)\b|n't\b/i;
const STOP = new Set("a an the and or but if then than so of to in on at by for with from as is are was were be been it its this that these those not no do does did has have had will would can could may must should which who what when where how all any each one".split(" "));
const sentences = (value) => prose(value).split(/\n+|(?<=[.!?])\s+(?=\S)/).map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
const contentWords = (sentence) => new Set(sentence.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_./-]*/gu)?.filter((w) => !STOP.has(w)) ?? []);
const brief = (s) => `"${s.split(/\s+/).slice(0, 8).join(" ")}..."`;
const bareNumbers = (value) => [...prose(value).matchAll(/([\w./-]*)(?<!&)#(\d+)\b(?!\]\()/g)].filter(([, before]) => !REPO_NAME.test(before ?? "")).map(([found]) => found);
const normal = (sentence) => sentence.toLowerCase().replace(/\s+/g, " ").replace(/[\s.,;:!?]+$/, "");
function lint(pieces) {
  const problems = [];
  const warnings = [];
  const seen = [];
  for (const { where, value } of pieces) {
    if (ATTRIBUTION.some((pattern) => pattern.test(value))) problems.push(`${where}: AI attribution`);
    const plain = prose(value);
    if (EM_DASH.test(plain)) problems.push(`${where}: an em dash (use a comma, colon, parentheses or two sentences)`);
    if (EMOJI.test(plain) || EMOTICON.test(plain)) problems.push(`${where}: an emoji or emoticon`);
    for (const found of bareNumbers(value)) problems.push(`${where}: ${found} names no repository (write owner/repo#number or a URL)`);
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
  const count = words(text).length;
  if (spec.words !== void 0 && count > spec.words) problems.push(`body: ${count} words, over ${spec.words}`);
  return problems.length ? { text: null, problems, warnings } : { text, problems: [], warnings };
}
const check = (text, template2 = "", issue, repoLinks = links(providersOf().repository)) => {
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
  result.problems.push(...imageProblems(uncommented(text)));
  if (issue !== void 0) result.problems.push(...doneCount(doneItems(text).length, issue));
  return result;
};
const imageProblems = (text) => ownImages(text).found.map((embed) => `an image embed from an outside host: ${embed} (make it a link)`);
const outsideCode = (body) => uncommentedOutsideSpans(body.replace(/\r\n?/g, "\n").replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, " "));
const uncommentedOutsideSpans = (text) => {
  const spans = [];
  const masked = text.replace(/`[^`\n]*`/g, (span) => `\0${spans.push(span) - 1}\0`);
  return uncommented(masked).replace(/\u0000(\d+)\u0000/g, (_, i) => spans[Number(i)] ?? "");
};
const doneItems = (body) => {
  const part = /^[#*_ \t]*Done when\b[^\n]*\n([\s\S]*?)(?=^(?![ \t]|[-*+][ \t]|\d+[.)][ \t]|$)|(?![\s\S]))/im.exec(outsideCode(body))?.[1] ?? "";
  const bullet = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]/;
  const top = Math.min(...part.split("\n").map((line) => bullet.exec(line)?.[1]?.length ?? Infinity));
  return part.split("\n").reduce((items, line) => {
    if (bullet.exec(line)?.[1]?.length === top) items.push(line);
    else if (items.length) items[items.length - 1] += `
${line}`;
    return items;
  }, []);
};
const doneCount = (rows, issue) => {
  const items = doneItems(issue).length;
  return rows === items ? [] : [`done: ${rows} rows, the issue has ${items} Done when items`];
};
const NO_RESPONSE = "_No response_";
const formFields = (code, name) => [...code.matchAll(new RegExp(String.raw`^#{1,6}[ \t]+${name}[ \t]*\n([\s\S]*?)(?=^#{1,6}[ \t]|(?![\s\S]))`, "gim"))].map((m) => (m[1] ?? "").split("\n").map((line) => line.trim().replace(/^(?:[-*+>]|\d+[.)])[ \t]*/, "")).filter(Boolean)).filter((lines) => !(lines.length === 1 && lines[0] === NO_RESPONSE));
const size = (body) => {
  const code = outsideCode(body);
  return /^[*_ \t]*Size[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, "Size").find((lines) => lines.length)?.[0] ?? null;
};
const goal = (body) => {
  const code = outsideCode(body);
  return /^[*_ \t]*Goal[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, "Goal").find((lines) => lines.length)?.[0] ?? null;
};
const doneLines = (body) => doneItems(body).map((item) => (item.split("\n")[0] ?? "").replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, "").replace(/[ \t]*Check:.*$/, "").trim());
const startsAfter = (body) => {
  const code = outsideCode(body);
  const labels = [...code.matchAll(/^(?:[-*_> \t]|\d+[.)])*Starts after[*_]*:[*_ \t]*(.*?)[*_ \t]*$/gim)].map((m) => m[1] ?? "");
  const fields = formFields(code, "Starts after").filter((lines2) => !lines2.some((line) => /Starts after[*_]*:/i.test(line))).map((lines2) => lines2.join(","));
  const lines = [...labels, ...fields].map((value) => value.split(",").map((s) => s.trim().replace(/^`(.*)`$/, "$1").trim()).filter(Boolean));
  const items = lines.flat(), empty = lines.filter((l) => !l.length).length;
  const times = [], pulls = [], bad = [];
  for (const item of items) {
    const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?Z$/.test(item) ? Date.parse(item) : NaN;
    if (!Number.isNaN(at) && new Date(at).toISOString().startsWith(item.slice(0, -1))) times.push({ item, at });
    else if (/^(?!.*\.[Gg][Ii][Tt]#)[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}#[1-9]\d{0,9}$/.test(item)) pulls.push(item);
    else bad.push(item);
  }
  return { times, pulls, bad, empty };
};
const ready = (body) => {
  const problems = [];
  const text = body.replace(/\r\n?/g, "\n");
  const code = outsideCode(text);
  const given = size(text);
  if (!SIZES.includes(given)) problems.push(`size: ${given === null ? "no Size line" : shown(given)}, not ${SIZES.slice(0, -1).join(", ")} or ${SIZES.at(-1)}`);
  const after = startsAfter(text);
  for (const item of after.bad) problems.push(`starts after: ${shown(item)}, not a UTC time as 2026-12-13T18:16Z or a pull request as owner/repo#12`);
  if (after.empty) problems.push("starts after: a line with no item (write its items on the line itself, separated by commas)");
  const count = words(text).length;
  const most = KINDS["goal"]?.words ?? 0;
  if (count > most) problems.push(`body: ${count} words, over ${most}`);
  const done = doneItems(text);
  const mostDone = given === "L" ? MAX_DONE_L : MAX_DONE;
  if (done.length < 1 || done.length > mostDone) problems.push(`done: ${done.length} items, not 1 to ${mostDone}`);
  done.forEach((item, i) => {
    if (!CHECK.test(item)) problems.push(`done[${i}]: no Check: with the command in a code span`);
  });
  if (code.replace(/`[^`\n]*`/g, " ").includes("<!--")) problems.push("an unclosed HTML comment (<!--) hides the text after it: close it or delete it");
  for (const line of code.split("\n")) {
    if (/^\s*(\||#{1,6}(\s|$))/.test(line)) continue;
    if (/\?[\s*_]*$/.test(prose(line))) problems.push(`open question (decide it before ready): ${shown(brief(line.trim()))}`);
  }
  return problems;
};
const CHECK_ENV = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ"];
const passes = (command, cwd, cap) => new Promise((resolve, reject) => {
  const env = Object.fromEntries(CHECK_ENV.flatMap((name) => process.env[name] === void 0 ? [] : [[name, process.env[name]]]));
  const child = spawn("/bin/sh", ["-c", command], { cwd, env: { ...env, GIT_TERMINAL_PROMPT: "0" }, stdio: "ignore", detached: true, windowsHide: true });
  const kill = () => {
    if (child.pid) try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
    }
  };
  let slow = false;
  const timer = setTimeout(() => {
    slow = true;
    kill();
  }, cap);
  child.on("error", (error) => {
    clearTimeout(timer);
    reject(error);
  });
  child.on("exit", (status) => {
    clearTimeout(timer);
    kill();
    resolve(slow ? "slow" : status === 0);
  });
});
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
const shown = (value) => (value.trim().split("\n")[0] ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "?");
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
  const { problems, warnings } = check(filled.text, found.text, issue, repoLinks);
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
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--issue");
  const issueFile = at === -1 ? void 0 : args.splice(at, 2)[1];
  const red = args.indexOf("--red-first");
  if (red !== -1) args.splice(red, 1);
  const [kind, from, to, extra] = args;
  try {
    if (at !== -1 && (issueFile === void 0 || kind !== "pr" && kind !== "check")) throw new Error("usage: --issue <issue body file> goes with a pr fill or check");
    if (red !== -1 && kind !== "ready") throw new Error("usage: --red-first goes with ready");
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
      const problems = rules.length || red === -1 ? rules : await redFirst(body);
      for (const line of problems) console.error(line);
      process.exitCode = problems.length ? 1 : 0;
    } else if (kind === "pr" && from === void 0 && issue === void 0) {
      const found = template("pr", originOwner("."));
      if (found.text === null && found.failed) throw new Error(found.failed);
      const fields = found.text === null ? { words: KINDS["pr"]?.words, fields: KINDS["pr"]?.fields } : { from: found.from, sections: { ...Object.fromEntries(sections(found.text).map((part) => [part.heading, part.text])), ...sections(found.text).some((part) => part.heading.toLowerCase() === MERGE_RISK.toLowerCase()) ? {} : { [MERGE_RISK]: `added: the ${MERGE_RISK_FORM}` } } };
      console.log(JSON.stringify(fields, null, 2));
    } else if (kind === "pr" && from !== void 0 && to !== void 0 && extra === void 0) {
      const values = JSON.parse(readFileSync(from, "utf8"));
      if (typeof values !== "object" || values === null || Array.isArray(values)) throw new Error(`${from}: no JSON object`);
      const result = pullRequest(values, issue);
      for (const line of [...result.problems, ...result.warnings.map((w) => `warning: ${w}`)]) console.error(line);
      if (result.text === null) process.exitCode = 1;
      else {
        write(to, result.text);
        console.log(result.from === void 0 ? to : `${to} (from ${result.from})`);
      }
    } else if (kind !== void 0 && Object.hasOwn(KINDS, kind) && from === void 0 && issue === void 0) {
      console.log(JSON.stringify({ words: KINDS[kind]?.words, fields: KINDS[kind]?.fields }, null, 2));
    } else if (kind !== void 0 && Object.hasOwn(KINDS, kind) && from !== void 0 && to !== void 0 && extra === void 0) {
      const values = JSON.parse(readFileSync(from, "utf8"));
      if (typeof values !== "object" || values === null || Array.isArray(values)) throw new Error(`${from}: no JSON object`);
      const result = fill(kind, values, issue);
      for (const line of [...result.problems, ...result.warnings.map((w) => `warning: ${w}`)]) console.error(line);
      if (result.text === null) process.exitCode = 1;
      else {
        write(to, result.text);
        console.log(to);
      }
    } else throw new Error(`usage: node text.mjs <kind> [<fields file> <out file>], check <file> [<template file>], ready <file> [--red-first] or template issue <owner> <out file>; pr finds and fills a pull request template; --issue <issue body file> after a pr fill or check; kinds: ${Object.keys(KINDS).join(", ")}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
export {
  check,
  doneItems,
  doneLines,
  fill,
  fillTemplate,
  goal,
  pullRequest,
  ready,
  redFirst,
  sections,
  size,
  startsAfter,
  template
};
