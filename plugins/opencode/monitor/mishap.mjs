import { randomUUID } from "node:crypto";
import { closeSync, constants, linkSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { originRepo, Refused } from "../core/config.mjs";
import { withLock } from "../core/lock.mjs";
import { REPO_NAME } from "../core/registry.mjs";
import { stateFolder } from "../core/state.mjs";
import { holds, parsed, readLog } from "../shared/log.mjs";
import { healthSlug } from "../core/health-check.mjs";
import { health } from "./health.mjs";
import { read } from "../watcher/tasks.mjs";
import { writeFileAtomic } from "../shared/atomic-write.mjs";
const KINDS = ["failure", "correction", "rule blocked work", "waste"];
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_FILE = 800;
const MAX_SEEN = 200;
const SEEN = /^## Seen$/m;
const STATUSES = ["new", "proposed", "accepted", "declined", "done"];
const DECISIONS = STATUSES.slice(1);
const SEEN_LINE = /^- (\d{4}-\d\d-\d\d)(?: \[([^\]\s]+)\])?(?!\w)/;
const STATUS = /^- Status: *(.+?)(?: +(\d{4}-\d\d-\d\d))? *$/m;
const DAY = 864e5;
const LOCK_WAIT = 5e3;
const SCHEMA_VERSION = 1;
const ALLOWED = /* @__PURE__ */ new Set(["schema_version", "causes", "slug", "kind", "status", "status_date", "seen", "places", "date", "repo", "seen_per_week_before", "seen_per_week_after"]);
const HELP = `Mishap log: one file per cause, so the count of Seen lines ranks the causes.

Record:
- a failure: something broke, or a wrong result went out;
- a correction from the user ("why did you...", "stop doing...");
- a rule or guard that blocked legitimate work, or let harm through;
- waste over a threshold: about 10 extra tool calls, 15 minutes or 50k tokens, or a review or fix round over a nit.
Do not record small deviations, one-off slowdowns, refusals that cost one retry, or the expected red step of a test-first change.

node mishap.mjs list [--json]
  Prints the folder, then each known cause: its Seen count, slug and status. Run it first to reuse a slug.
  --json  prints per cause its slug, kind, status, status date, Seen dates and places, and for an accepted or done cause
          its Seen lines per 7 days in the 28 days before and after the status date; never its text or cost
node mishap.mjs top <n> [--status <list>]
  Prints the folder, then the n causes seen most, as list does; --status keeps those of the statuses it names, such as new,proposed.
node mishap.mjs status <slug> <status>
  Sets the cause's Status line to proposed, accepted or declined with today's date (UTC), or to done keeping its accepted date,
  and changes nothing else in its file.
node mishap.mjs add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text> [--idea <idea>] [--repo <owner/repo>]
  A known slug gets one line "- <date> [<repo>] <who>: <cost>" under ## Seen and needs only --slug, --cost and --who.
  A new slug gets a short file <slug>.md.
  --slug  a stable name for the cause: lowercase words and hyphens, for example guard-refuses-shell-variable
  --kind  failure | correction | rule blocked work | waste
  --cost  time, tokens, a broken build, the user's attention
  --who   the agent or session
  --text  up to two plain sentences a person understands without context
  --idea  optional, one line: a proposal only
  --repo  the repository, by default the origin of the clone here; none outside a clone: machine-wide
node mishap.mjs detect
  Records causes from the watcher's tasks.jsonl and watcher.log, each under the date it happened, with no model call:
  three failed ends in a row of one agent and model, one CI job red on three pull requests of a repository within 7 days,
  the held starts no reason class covers, per day once it is over, and one per day for each warned or failed check of
  cedarloom health that names no repository. Each run reads what happened since the last one.
  The watcher runs it daily.
Every value is one line; a new file stays under ${MAX_FILE} bytes. Plain words: no secrets, tokens, personal data or quoted text from outside authors.
A mishap is never a reason to change rules, skills, settings, memory or code yourself: the user decides in the kaizen skill.

The folder: "monitor": { "folder": "<absolute path>" } in \${XDG_CONFIG_HOME:-~/.config}/cedarloom/cedarloom.json, else \${XDG_STATE_HOME}/cedarloom/mishaps, where an unset XDG_STATE_HOME is the XDG default, the state folder under ~/.local.`;
const xdg = (name, fallback) => {
  const value = process.env[name];
  return value && isAbsolute(value) ? value : join(homedir(), fallback);
};
function folder() {
  const config = join(xdg("XDG_CONFIG_HOME", ".config"), "cedarloom", "cedarloom.json");
  let text;
  try {
    text = readFileSync(config, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  let set;
  if (text !== void 0) {
    let monitor;
    try {
      monitor = JSON.parse(text)?.monitor;
    } catch {
      throw new Refused(`${config}: is not valid JSON`);
    }
    if (monitor !== void 0 && (monitor === null || typeof monitor !== "object")) throw new Refused(`${config}: monitor must be an object`);
    set = monitor !== void 0 && "folder" in monitor ? monitor.folder : void 0;
  }
  if (set === void 0) return join(stateFolder(), "mishaps");
  if (typeof set !== "string" || !isAbsolute(set)) throw new Refused(`${config}: monitor.folder must be an absolute path`);
  return set;
}
const today = () => (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
function add(args) {
  const { values } = parseArgs({ args, options: Object.fromEntries(["slug", "kind", "cost", "who", "text", "idea", "repo"].map((k) => [k, { type: "string" }])) });
  const v = values;
  for (const key of ["slug", "cost", "who"]) if (!v[key]?.trim()) throw new Refused(`add needs --${key}`);
  for (const [key, value] of Object.entries(v)) if (/[\r\n]/.test(value ?? "")) throw new Refused(`--${key} must be one line`);
  const { slug, kind } = v;
  if (!SLUG.test(slug) || slug === "readme") throw new Refused("--slug takes lowercase words and hyphens other than readme, for example guard-refuses-shell-variable");
  if (kind !== void 0 && !KINDS.includes(kind)) throw new Refused(`--kind takes one of: ${KINDS.join(", ")}`);
  if (v["repo"] !== void 0 && !REPO_NAME.test(v["repo"])) throw new Refused("--repo takes a repository as owner/repo");
  if (v["who"].startsWith("[")) throw new Refused("--who must not start with [: the repository goes in --repo");
  console.log(write({ ...v, repo: v["repo"] ?? originRepo(process.cwd()) }, today()));
}
function locked(file, fn) {
  const lock = `${file}.lock`;
  let held = false;
  try {
    return withLock(lock, () => {
      held = true;
      return fn();
    }, LOCK_WAIT);
  } catch (error) {
    if (held || !(error instanceof Error)) throw error;
    throw new Refused(/held by PID|before timeout/.test(error.message) ? `${error.message}: another mishap.mjs run holds this cause; run it again` : error.message);
  }
}
function write({ slug, kind, cost, who, text, idea, repo }, date, once = false) {
  const dir = folder();
  const file = join(dir, `${slug}.md`);
  const seen = `- ${date}${repo ? ` [${repo}]` : ""} ${who}: ${cost}
`;
  if (Buffer.byteLength(seen) > MAX_SEEN) throw new Refused(`the Seen line would be over ${MAX_SEEN} bytes: shorten --cost or --who`);
  mkdirSync(dir, { recursive: true, mode: 448 });
  return locked(file, () => {
    if (kind && text?.trim()) {
      const title = slug.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase());
      const body = `# ${title}

- When: ${date}
- Who: ${who}
- Kind: ${kind}
- Cost: ${cost}
- Status: new

${text}
${idea ? `
Idea: ${idea}
` : ""}
## Seen
${seen}`;
      if (Buffer.byteLength(body) > MAX_FILE) throw new Refused(`the file would be ${Buffer.byteLength(body)} bytes, over ${MAX_FILE}: shorten --text, --idea, --cost or --who`);
      const temp = join(dir, `.${slug}.${randomUUID()}.tmp`);
      writeFileSync(temp, body, { flag: "wx", mode: 420 });
      try {
        linkSync(temp, file);
        return `new cause: ${file}`;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      } finally {
        unlinkSync(temp);
      }
    }
    let fd;
    try {
      fd = openSync(file, constants.O_RDWR | constants.O_APPEND);
    } catch (error) {
      if (error.code === "ENOENT") throw new Refused(`${slug} is a new cause: add needs --kind and --text`);
      throw error;
    }
    try {
      const existing = readFileSync(fd, "utf8");
      if (once && existing.split("\n").includes(seen.trimEnd())) return `already seen: ${file}`;
      writeSync(fd, `${existing.endsWith("\n") ? "" : "\n"}${SEEN.test(existing) ? "" : "\n## Seen\n"}${seen}`);
    } finally {
      closeSync(fd);
    }
    return `seen again: ${file}`;
  });
}
function cut(value, max) {
  if (Buffer.byteLength(value) <= max) return value;
  const chars = Array.from(new Intl.Segmenter().segment(value), (s) => s.segment);
  while (Buffer.byteLength(chars.join("")) > max - 3) chars.pop();
  return `${chars.join("")}...`;
}
const found = (at, cause, who, cost) => ({ at, ...cause, who: cut(who, 60), cost: cut(cost, 100) });
const FAILED_ENDS = { slug: "worker-ends-failed", kind: "failure", text: "Three ends in a row of the watcher's workers on one agent and model failed, with no done end between them, so that agent and model produced nothing." };
const RED_JOB = { slug: "ci-job-red-on-three-pull-requests", kind: "failure", text: "One CI job was red on three pull requests of a repository within 7 days, so the job itself may be broken rather than the changes." };
const HELD_OTHER = { slug: "start-held-for-reason-other", kind: "rule blocked work", text: "The watcher held a start for a reason that none of the report's reason classes covers, so the report counts it as other." };
function failedEnds(events) {
  const rows = /* @__PURE__ */ new Map();
  const out = [];
  for (const e of events.toSorted((x, y) => x.at.localeCompare(y.at))) {
    if (e.event !== "ended" || !e.agent) continue;
    const key = `${e.agent} ${e.model ?? "default model"}`;
    if (e.outcome === null) rows.delete(key);
    if (e.outcome !== "failed") continue;
    const n = (rows.get(key) ?? 0) + 1;
    rows.set(key, n % 3);
    const number = e.pr ?? e.issue;
    if (n === 3) out.push(found(e.at, FAILED_ENDS, key, `3 failed ends in a row, the last ${e.repo}${number === null ? "" : `#${number}`} at ${e.at.slice(11, 16)}Z`));
  }
  return out;
}
function redJobs(log) {
  const first = /* @__PURE__ */ new Map();
  for (const line of log.split("\n")) {
    const { at = "", key = "", said = "" } = parsed(line) ?? {};
    const pr = /^(\S+\/\S+)#(\d+)$/.exec(key);
    const red = /CI red: ([^;]+)/.exec(said);
    if (!pr || !red) continue;
    const [, repo = "", n = ""] = pr;
    for (const job of red[1].split(/, (?![^(]*\))/)) {
      const k = `${repo.toLowerCase()}\0${job}`;
      const prs = (first.get(k) ?? first.set(k, { repo, job, prs: /* @__PURE__ */ new Map() }).get(k)).prs;
      if (!prs.has(Number(n))) prs.set(Number(n), at);
    }
  }
  const out = [];
  for (const { repo, job, prs } of first.values()) {
    let row = [];
    for (const [n, at] of [...prs].sort(([, a], [, b]) => a.localeCompare(b))) {
      row = [...row.filter(([, t]) => Date.parse(at) - Date.parse(t) <= 7 * DAY), [n, at]];
      if (row.length < 3) continue;
      out.push(found(at, RED_JOB, repo, `${job} red on ${row.map(([p]) => `#${p}`).join(", ")}`));
      row = [];
    }
  }
  return out;
}
function unhealthy(checks, at) {
  return checks.filter((c) => (c.status === "warn" || c.status === "fail") && !c.id.includes(":")).map((c) => found(at, {
    slug: healthSlug(c.id),
    kind: "failure",
    text: `The health check ${c.id} of the ${c.area} area was ${c.status} against ${c.threshold ?? "its threshold"}. \`${c.command}\` looks further.`
  }, "cedarloom health", "a health check found a problem"));
}
function heldOther(log, mark, now) {
  const day = (at) => at.slice(0, 10);
  const days = Map.groupBy(holds(log).filter((h) => h.kind === "other" && day(h.at) >= day(mark) && day(h.at) < day(now)), (h) => day(h.at));
  return [...days.values()].map((held) => found(held.at(-1).at, HELD_OTHER, "watcher", `starts held for reason other: ${held.length}, the first: ${held[0].reason}`));
}
function detect(args) {
  parseArgs({ args, options: {} });
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const dir = join(stateFolder(), "watcher");
  const markFile = join(dir, "mishaps-detected");
  let mark = "";
  try {
    mark = readFileSync(markFile, "utf8").trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (mark && Number.isNaN(Date.parse(mark))) throw new Refused(`${markFile}: holds no time`);
  const log = readLog(dir);
  const since = (f) => f.at > mark && f.at <= now;
  const all = [...failedEnds(read(join(dir, "tasks.jsonl"))).filter(since), ...redJobs(log).filter(since), ...heldOther(log, mark, now), ...unhealthy(health().checks, now)];
  for (const f of all.sort((a, b) => a.at.localeCompare(b.at))) console.log(`${write(f, f.at.slice(0, 10), true)}: ${f.who}: ${f.cost}`);
  mkdirSync(dir, { recursive: true, mode: 448 });
  writeFileAtomic(markFile, `${now}
`);
}
function causesIn(dir) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const causes = names.filter((n) => n.endsWith(".md") && n !== "README.md").map((name) => {
    const text = readFileSync(join(dir, name), "utf8");
    const seen = SEEN.exec(text);
    const lines = seen ? text.slice(seen.index).split("\n").filter((line) => line.startsWith("- ")) : [];
    const status2 = STATUS.exec(text);
    return { slug: name.slice(0, -3), count: lines.length, lines, status: status2?.[1]?.trim() ?? "none", date: status2?.[2], text };
  });
  return causes.sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug));
}
function print(dir, causes) {
  console.log(`folder: ${dir}`);
  for (const c of causes) console.log(`${c.count} ${c.slug} (${c.status}${c.date ? ` ${c.date}` : ""})`);
}
function top(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { status: { type: "string" } } });
  const [n = ""] = positionals;
  if (positionals.length !== 1 || !/^[1-9]\d*$/.test(n)) throw new Refused("top takes the number of causes, for example top 5 --status new,proposed");
  const wanted = values.status?.split(",");
  if (wanted?.some((s) => !STATUSES.includes(s))) throw new Refused(`--status takes statuses joined by commas, of: ${STATUSES.join(", ")}`);
  const dir = folder();
  print(dir, causesIn(dir).filter((c) => !wanted || wanted.includes(c.status)).slice(0, Number(n)));
}
function status(args) {
  const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
  const [slug = "", to = ""] = positionals;
  if (positionals.length !== 2) throw new Refused("status takes a slug and a status, for example status flaky-test accepted");
  if (!SLUG.test(slug) || slug === "readme") throw new Refused(`no cause ${slug}: a slug is lowercase words and hyphens`);
  if (!DECISIONS.includes(to)) throw new Refused(`the status is one of: ${DECISIONS.join(", ")}`);
  const dir = folder();
  const file = join(dir, `${slug}.md`);
  try {
    statSync(file);
  } catch (error) {
    if (error.code === "ENOENT") throw new Refused(`no cause ${slug} in ${dir}`);
    throw error;
  }
  locked(file, () => {
    const text = readFileSync(file, "utf8");
    const now = STATUS.exec(text);
    if (!now) throw new Refused(`${file}: has no Status line`);
    const [line, was = "", date] = now;
    if (to === "done" && !(["accepted", "done"].includes(was.trim()) && date)) throw new Refused(`${slug} is ${was.trim()}: done takes an accepted cause, and keeps its accepted date`);
    writeFileAtomic(file, `${text.slice(0, now.index)}- Status: ${to} ${to === "done" ? date : today()}${text.slice(now.index + line.length)}`, { mode: statSync(file).mode & 511 });
  });
  console.log(`${slug}: ${to}`);
}
function list(args) {
  const { values } = parseArgs({ args, options: { json: { type: "boolean" } } });
  const dir = folder();
  const causes = causesIn(dir);
  if (!values.json) return print(dir, causes);
  const day = (date) => {
    const at = date ? Date.parse(date) : NaN;
    return Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date ? void 0 : at / DAY;
  };
  const now = Math.floor(Date.now() / DAY);
  const report = {
    schema_version: SCHEMA_VERSION,
    // A file add did not write, or a kind or status outside the known lists, never carries its text into the output.
    causes: causes.filter((c) => SLUG.test(c.slug)).map((c) => {
      const kind = /^- Kind: *(.+?) *$/m.exec(c.text)?.[1];
      const status2 = STATUSES.includes(c.status) ? c.status : "other";
      const at = day(c.date);
      const places = c.lines.flatMap((line) => {
        const [, date, repo] = SEEN_LINE.exec(line) ?? [];
        return day(date) === void 0 ? [] : [{ date, repo: repo && REPO_NAME.test(repo) ? repo.toLowerCase() : null }];
      });
      const seen = places.map((p) => p.date);
      const rate = (from, to) => seen.filter((d) => day(d) >= from && day(d) <= to).length / 4;
      return {
        slug: c.slug,
        kind: kind && KINDS.includes(kind) ? kind : "other",
        status: status2,
        status_date: at === void 0 ? null : c.date,
        seen,
        places,
        // A done cause keeps its accepted date (status), so both windows sit around the accepted day.
        // The status day itself counts before: the change is decided that day, not yet in effect.
        // Before is the 28 days ending with the status day, after the 28 days following it, once all of them are over.
        ...status2 === "accepted" || status2 === "done" ? {
          seen_per_week_before: at === void 0 ? null : rate(at - 27, at),
          seen_per_week_after: at === void 0 || now - at <= 28 ? null : rate(at + 1, at + 28)
        } : {}
      };
    })
  };
  check(report);
  console.log(JSON.stringify(report, null, 2));
}
function check(value) {
  if (Array.isArray(value)) value.forEach(check);
  else if (value && typeof value === "object") for (const [key, inner] of Object.entries(value)) {
    if (!ALLOWED.has(key)) throw new Error(`mishap: the output key ${key} is not on the allowlist`);
    check(inner);
  }
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (command === "add") add(rest);
    else if (command === "detect") detect(rest);
    else if (command === "list") list(rest);
    else if (command === "top") top(rest);
    else if (command === "status") status(rest);
    else if (command === void 0 || command === "--help" || command === "help") console.log(HELP);
    else throw new Refused(`unknown command ${command}: use add, detect, list, top, status or --help`);
  } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof TypeError && "code" in error)) throw error;
    console.error(`mishap: ${error.message}`);
    process.exitCode = 1;
  }
}
export {
  folder
};
