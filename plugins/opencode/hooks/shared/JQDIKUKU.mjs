import {
  GATE_LOG,
  GATE_RUN,
  GITHUB_NAME,
  ISSUE_PROVIDERS,
  OWNER_KINDS,
  OWNER_KIND_NAMES,
  POINT_FILES,
  PROVIDERS,
  REPOSITORY_PROVIDERS,
  checkFiled,
  githubHost,
  githubOrigin,
  onGithub,
  originOf,
  parseExtensionProvider,
  sameRepo,
  status
} from "./GXTSJNBQ.mjs";
import "./IW64JJB3.mjs";
import {
  escaped,
  executable,
  watcherEnv
} from "./UP6NEXYC.mjs";
import "./MC5BHU3C.mjs";
import "./ZLIQFLE2.mjs";
import "./XNUNK6ZS.mjs";
import "./M6JZVRGM.mjs";

// node_modules/@cedarloom/providers/src/session/worker-files.mjs
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync as readFileSync2, renameSync, rmSync, statSync as statSync2, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

// node_modules/@cedarloom/shared/src/question.mjs
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// node_modules/@cedarloom/shared/src/prose.mjs
var EM_DASH = /\u2014/u;
var EMOJI = /[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]|\u{FE0F}/u;
var EMOTICON = /(^|\s)(?:[:;=]-?[()DPp]|<3|\^_\^)(?=\s|[.,!?]?$)/;
var ATTRIBUTION = [
  /co-authored-by:.*\b(claude|anthropic|codex|openai|chatgpt|gpt|copilot|gemini|cursor|devin)\b/i,
  /\bgenerated (with|by) \[?(claude|codex|chatgpt|copilot|gemini|ai)\b/i,
  /\b(claude\.ai\/(code|chat|share)|chatgpt\.com\/(codex|c|share))\//i
];
var token = (kind, value) => `${kind}_${value.replace(/[^\p{L}\p{N}]+/gu, "_")}`;
var uncommented = (value) => {
  let out = "", at = 0;
  for (; ; ) {
    const open = value.indexOf("<!--", at);
    const close = open < 0 ? -1 : value.indexOf("-->", open + 4);
    if (close < 0) return out + value.slice(at);
    out += `${value.slice(at, open)} `;
    at = close + 3;
  }
};
var prose = (value) => uncommented(value).replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, " ").replace(/`([^`\n]*)`/g, (_, code) => token("code", code)).replace(/https?:\/\/\S+?(?=[.,;:!?)\]]*(?:\s|$))/g, (url) => token("url", url));
var words = (value) => prose(value).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));

// node_modules/@cedarloom/shared/src/thread.mjs
var AGENT_LINE = "<!-- cedarloom: agent -->";
var byAgent = (body) => (body ?? "").split(/\r?\n/).some((line) => line.trim() === AGENT_LINE);

// node_modules/@cedarloom/shared/src/question.mjs
var ownUrl = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/shared/src/question.mjs";
var QUESTION = "CedarLoom follow-up question:";
var LETTERS = ["A", "B", "C", "D"];
var OPTION_LIMITS = [2, 4];
var LABEL_WORDS = 5;
var ID = /#\d+|\b[0-9a-f]{7,40}\b|\b(?:task|ctx|msg)_[0-9a-z]+\b/;
var isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
function parseQuestion(raw) {
  if (!isObject(raw)) throw new Error("question must be an object with text, options, recommended and why");
  const rawText = raw["text"];
  if (typeof rawText !== "string" || rawText.trim() === "") throw new Error("question.text must be a non-empty string");
  const rawOptions = raw["options"];
  if (!isObject(rawOptions)) throw new Error("question.options must be an object keyed A to D");
  const keys = Object.keys(rawOptions);
  const [least, most] = OPTION_LIMITS;
  if (keys.length < least || keys.length > most) throw new Error(`question.options must have ${least} to ${most} options keyed A to D`);
  const expected = LETTERS.slice(0, keys.length);
  if (!expected.every((letter) => keys.includes(letter))) throw new Error(`question.options must be keyed ${expected.join(", ")}`);
  const parsed2 = {};
  for (const letter of expected) {
    const entry = rawOptions[letter];
    if (!isObject(entry)) throw new Error(`question.options.${letter} must be an object with label`);
    const rawLabel = entry["label"];
    if (typeof rawLabel !== "string" || rawLabel.trim() === "") throw new Error(`question.options.${letter}.label must be a non-empty string`);
    if (/[\r\n]/.test(rawLabel)) throw new Error(`question.options.${letter}.label must be one line`);
    const label = rawLabel.trim();
    const count2 = words(label).length;
    if (count2 < 1 || count2 > LABEL_WORDS) throw new Error(`question.options.${letter}.label has ${count2} words, must be 1 to ${LABEL_WORDS}`);
    if (ID.test(label)) throw new Error(`question.options.${letter}.label holds an ID: name the option in words`);
    if (ATTRIBUTION.some((pattern) => pattern.test(label))) throw new Error(`question.options.${letter}.label holds AI attribution`);
    const plain2 = prose(label);
    if (EM_DASH.test(plain2)) throw new Error(`question.options.${letter}.label holds an em dash`);
    if (EMOJI.test(plain2) || EMOTICON.test(plain2)) throw new Error(`question.options.${letter}.label holds an emoji or emoticon`);
    parsed2[letter] = { label };
  }
  const recommended = raw["recommended"];
  if (typeof recommended !== "string" || !expected.includes(recommended)) throw new Error(`question.recommended must be one of ${expected.join(", ")}`);
  const rawWhy = raw["why"];
  if (typeof rawWhy !== "string" || rawWhy.trim() === "") throw new Error("question.why must be a non-empty string");
  const options = {
    A: parsed2.A,
    B: parsed2.B,
    ...parsed2.C === void 0 ? {} : { C: parsed2.C },
    ...parsed2.D === void 0 ? {} : { D: parsed2.D }
  };
  return { text: rawText.trim(), options, recommended, why: rawWhy.trim() };
}
var NAMED = /(?<!\w['’]?)(?:[A-Db-d]\b|a\b(?![ \t]+(?!or\b)\w))/g;
function choiceIn(question, reply) {
  const [, first, after2] = /^([A-D])(?:[ \t]*(?:$|[\r\n])|[.,:;)!](?:\s|$))([^]*)/i.exec(reply.trim()) ?? [];
  if (first === void 0 || after2 === void 0) return null;
  const rest = after2.split(/\r\n?|\n/).filter((line2) => !line2.startsWith(">")).join("\n");
  if (/^[\s*_"'`]*(?:no|none|not|nope|neither|never|don['’]?t)\b/i.test(rest)) return null;
  const letter = first.toUpperCase();
  if (rest.match(NAMED)?.some((other) => other.toUpperCase() !== letter)) return null;
  const item = `- **${letter}:** `;
  const line = question.split(/\r\n?|\n/).find((l) => l.startsWith(item))?.slice(item.length);
  const label = letter === /^\*\*Recommended \(([A-D])\):\*\*/m.exec(question)?.[1] ? line?.replace(/ \(Recommended\)$/, "") : line;
  return label === void 0 || label.includes("<") ? null : { letter, label };
}
function withoutFences(text) {
  const out = [];
  let fence = null;
  for (const line of text.split(/\r\n?|\n/)) {
    if (!fence) {
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (open && open[1] && (open[1][0] === "~" || !open[2]?.includes("`"))) {
        fence = { char: open[1][0], len: open[1].length };
        continue;
      }
      out.push(line);
    } else if (new RegExp(`^ {0,3}${fence.char}{${fence.len},}[ \\t]*$`).test(line)) {
      fence = null;
    }
  }
  return out.join("\n");
}
function questionBlock(body) {
  const plain2 = withoutFences(body);
  const recMatch = /^\*\*Recommended \(([A-D])\):\*\*/m.exec(plain2);
  const recommended = recMatch?.[1];
  if (!recommended) return null;
  const lines = plain2.split(/\r\n?|\n/);
  const aIdx = lines.findIndex((l) => l.startsWith("- **A:** "));
  if (aIdx < 0 || !lines.some((l) => l.startsWith("- **B:** ")) || !lines.some((l) => l.startsWith(`- **${recommended}:** `))) return null;
  let start = aIdx;
  while (start > 0 && lines[start - 1]?.trim() === "") start -= 1;
  while (start > 0 && lines[start - 1]?.startsWith(">")) start -= 1;
  const quoteLines = lines.slice(start, aIdx).filter((l) => l.startsWith(">"));
  const optionLines = LETTERS.flatMap((l) => {
    const line = lines.find((ln) => ln.startsWith(`- **${l}:** `));
    return line ? [line] : [];
  });
  return [...quoteLines, ...optionLines, recMatch[0]].join("\n");
}
var sameLogin = (a, b) => a !== null && a !== void 0 && a.toLowerCase() === b.toLowerCase();
function resolveIssueQuestion(issue, viewer) {
  const normalized = issue.body.replace(/\r\n?/g, "\n");
  if (!sameLogin(issue.author, viewer) || !byAgent(normalized)) return null;
  const blockOf = (text) => text.startsWith(QUESTION) ? text.trim() : questionBlock(text);
  const current = blockOf(issue.body);
  if (current === null) return null;
  if (!issue.edits || issue.edits.length === 0) return { post: issue, index: -1 };
  const sorted = [...issue.edits].sort((a, b) => Date.parse(a.editedAt) - Date.parse(b.editedAt));
  let introducedIdx = -1;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const rev = sorted[i];
    if (rev.diff === null) return null;
    if (!byAgent(rev.diff.replace(/\r\n?/g, "\n")) || blockOf(rev.diff) !== current) break;
    introducedIdx = i;
  }
  if (introducedIdx < 0) return null;
  if (introducedIdx === 0 && issue.editsTruncated === true) return null;
  const introduced = sorted[introducedIdx];
  if (!sameLogin(introduced.editor, viewer)) return null;
  return { post: { ...issue, at: introduced.editedAt }, index: -1 };
}
var PUSH = ["ADMIN", "MAINTAIN", "WRITE"];
var ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T/;
function findOpenQuestion(input, questionRef) {
  if (!input.viewer) return { ok: false, reason: "gh login not read" };
  if (input.state !== "OPEN") return { ok: false, reason: `not open (${input.state.toLowerCase()})` };
  const { label } = input.needsHuman;
  if (!input.labels.some((l) => l.toLowerCase() === label.toLowerCase())) return { ok: false, reason: `${label} is no longer on` };
  if (!PUSH.includes(input.viewerPermission ?? "")) return { ok: false, reason: `the gh login's access is ${input.viewerPermission ?? "none"}, not write` };
  const isCommentQuestion = (post, allowFormatted) => sameLogin(post.author, input.viewer) && byAgent(post.body.replace(/\r\n?/g, "\n")) && (post.body.startsWith(QUESTION) || allowFormatted && questionBlock(post.body) !== null);
  const issueCandidate = input.kind === "Issue" ? resolveIssueQuestion(input.issue, input.viewer) : null;
  const candidates = [
    ...issueCandidate ? [issueCandidate] : [],
    ...input.comments.map((post, index) => ({ post, index })).filter(({ post }) => isCommentQuestion(post, input.kind === "Issue"))
  ].sort((a, b) => Date.parse(a.post.at) - Date.parse(b.post.at));
  const newest = candidates.at(-1);
  if (!newest) return { ok: false, reason: "no CedarLoom question found" };
  const posted = Date.parse(newest.post.at);
  if (!Number.isFinite(posted)) return { ok: false, reason: "the newest CedarLoom question has no readable timestamp" };
  const matchesRef = (post, ref) => post.id === ref || post.databaseId !== void 0 && post.databaseId !== null && post.databaseId !== "" && post.databaseId === ref || post.url === ref || post.at === ref;
  if (questionRef !== void 0 && !matchesRef(newest.post, questionRef)) {
    const older = candidates.slice(0, -1).some((c) => matchesRef(c.post, questionRef));
    const earlierTime = ISO_DATETIME.test(questionRef) && Date.parse(questionRef) < posted;
    return {
      ok: false,
      reason: older || earlierTime ? `a newer CedarLoom question exists (${newest.post.at})` : `question ${questionRef} is not the newest CedarLoom question (${newest.post.at})`
    };
  }
  const labelled = input.needsHuman.labelled === null ? NaN : Date.parse(input.needsHuman.labelled);
  if (!Number.isFinite(labelled)) return { ok: false, reason: `${label} label event not found` };
  if (input.needsHuman.unlabelled !== null) {
    const unlabelled = Date.parse(input.needsHuman.unlabelled);
    if (!Number.isFinite(unlabelled) || !(unlabelled < posted)) {
      return { ok: false, reason: `${label} was removed after the newest question and added again for another reason` };
    }
  }
  const trustedPerson = (author, association) => sameLogin(author, input.viewer) || association === "OWNER";
  const isReplyBody = (body) => {
    const normalized = body.replace(/\r\n?/g, "\n");
    return normalized.trim() !== "" && !byAgent(normalized);
  };
  const commentReply = input.comments.find((c, index) => {
    if (newest.index >= 0 && index === newest.index) return false;
    const at = Date.parse(c.at);
    const after2 = newest.index >= 0 ? index > newest.index || at > posted : at > posted;
    return after2 && trustedPerson(c.author, c.association) && isReplyBody(c.body);
  });
  if (commentReply) return { ok: false, reason: `the newest question already has a reply from ${commentReply.author ?? "owner"} at ${commentReply.at}` };
  const reviewReply = (input.reviews ?? []).find(
    (r) => r.state !== "PENDING" && Date.parse(r.at) > posted && trustedPerson(r.author, r.association) && isReplyBody(r.body)
  );
  if (reviewReply) return { ok: false, reason: `the newest question already has a reply from ${reviewReply.author ?? "owner"} at ${reviewReply.at}` };
  return { ok: true, newest };
}
function openQuestion(input) {
  const found = findOpenQuestion(input);
  if (!found.ok) return null;
  const plain2 = withoutFences(found.newest.post.body);
  const recMatch = /^\*\*Recommended \(([A-D])\):\*\*/m.exec(plain2);
  const rec = recMatch?.[1];
  const options = [];
  for (const letter of LETTERS) {
    const chosen = choiceIn(plain2, letter);
    if (!chosen) break;
    options.push({ letter: chosen.letter, label: chosen.label, ...chosen.letter === rec ? { recommended: true } : {} });
  }
  const id = found.newest.post.id || found.newest.post.at;
  if (options.length < 2 || !id) return null;
  const recommended = rec && options.some((o) => o.letter === rec) ? rec : void 0;
  const text = questionBlock(found.newest.post.body)?.split("\n").filter((l) => l.startsWith(">")).map((l) => l.replace(/^> ?/, "")).join("\n");
  return { id, at: found.newest.post.at, ...text ? { text } : {}, ...recommended ? { recommended } : {}, options };
}
function checkAnswer(input) {
  const rawLetter = typeof input.letter === "string" ? input.letter.trim().toUpperCase() : "";
  if (!LETTERS.includes(rawLetter)) return { ok: false, reason: `not an option letter (A to D): ${String(input.letter)}` };
  const letter = rawLetter;
  const rawText = input.text === void 0 ? "" : input.text.replace(/\r\n?/g, "\n");
  if (byAgent(rawText)) return { ok: false, reason: "answer text cannot include the CedarLoom agent marker" };
  const note = rawText.trim();
  const found = findOpenQuestion(input, input.question);
  if (!found.ok) return found;
  const { newest } = found;
  const chosen = choiceIn(withoutFences(newest.post.body), letter);
  if (!chosen) return { ok: false, reason: `option ${letter} is not offered by the newest question` };
  const body = note === "" ? chosen.letter : /[\r\n]/.test(note) ? `${chosen.letter}

${note}` : `${chosen.letter}. ${note}`;
  return {
    ok: true,
    letter: chosen.letter,
    label: chosen.label,
    body,
    question: { id: newest.post.id, databaseId: newest.post.databaseId ?? null, url: newest.post.url, at: newest.post.at }
  };
}
var isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(ownUrl));
  } catch {
    return false;
  }
};
if (isMain()) {
  const [command2, ...rest] = process.argv.slice(2);
  if (command2 !== "answer" && command2 !== "open" || rest.length > 0) {
    console.error("usage: question.mjs answer|open");
    process.exitCode = 2;
  } else {
    try {
      const parsed2 = JSON.parse(readFileSync(0, "utf8"));
      if (!isObject(parsed2) || parsed2["kind"] !== "Issue" && parsed2["kind"] !== "PullRequest" || !Array.isArray(parsed2["labels"]) || !Array.isArray(parsed2["comments"]) || !isObject(parsed2["issue"]) || !isObject(parsed2["needsHuman"]) || typeof parsed2["needsHuman"]["label"] !== "string" || !parsed2["needsHuman"]["label"]) {
        throw new Error(`question.mjs ${command2}: invalid input`);
      }
      if (command2 === "open") {
        console.log(JSON.stringify(openQuestion(parsed2)));
      } else {
        const result = checkAnswer(parsed2);
        if (!result.ok) {
          console.error(result.reason);
          process.exitCode = 1;
        } else {
          console.log(JSON.stringify(result));
        }
      }
    } catch (e) {
      console.error(e.message);
      process.exitCode = 2;
    }
  }
}

// node_modules/@cedarloom/providers/src/registry.mjs
import { createRequire } from "node:module";

// node_modules/@cedarloom/config/src/policy.mjs
var OWNER_ONLY = OWNER_KIND_NAMES.flatMap((kind) => OWNER_KINDS[kind].paths);
var OWNER_ONLY_NAMES = OWNER_KIND_NAMES.flatMap((kind) => OWNER_KINDS[kind].names);
var RATE_LIMIT = /API rate limit (already )?exceeded|secondary rate limit|was submitted too quickly|HTTP 429/i;
var PROVIDER_ENV = Object.fromEntries([...Object.entries(REPOSITORY_PROVIDERS), ...Object.entries(ISSUE_PROVIDERS)].map(([name, p]) => [name, p.env]));

// node_modules/@cedarloom/providers/src/tracker/github/editors.mjs
var EDITS = "userContentEdits(first: 100) { pageInfo { hasNextPage } nodes { editor { __typename login } } }";
var ITEM_EDITS = `${EDITS} timelineItems(itemTypes: [RENAMED_TITLE_EVENT], first: 100) { pageInfo { hasNextPage } nodes { ... on RenamedTitleEvent { actor { __typename login } } } }`;

// node_modules/@cedarloom/providers/src/tracker/github/repository.mjs
import { isDeepStrictEqual } from "node:util";
import { execFileSync } from "node:child_process";

// node_modules/@cedarloom/providers/src/tracker/github/page-reads.mjs
var BLOCKING = "blocking(first: 50) { nodes { number state repository { nameWithOwner } } }";
var ISSUE = `number title state url createdAt updatedAt labels(first: 100) { nodes { name } } ${BLOCKING}`;
var ITEM = `... on Issue { title state ${BLOCKING} } ... on PullRequest { title pull: state }`;
var CLOSES = `closingIssuesReferences(first: 20) { nodes { number repository { nameWithOwner } ${BLOCKING} } }`;

// node_modules/@cedarloom/providers/src/tracker/github/read-ahead.mjs
import { execFile } from "node:child_process";
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads";
var AT_ONCE = 4;
var SLOW = 15e3;
var FRESH = 6e4;
var LATE = 5e3;
var MOST_BESIDE = 12;
var GIVE_UP = 13e4;
function serve() {
  const { port, done } = process.getBuiltinModule("node:worker_threads").workerData;
  const { execFileSync: execFileSync2 } = process.getBuiltinModule("node:child_process");
  port.on("message", ({ file, args, options }) => {
    let answer;
    try {
      answer = { out: String(execFileSync2(file, args, options)) };
    } catch (e) {
      const { message, status: status2, signal, code, stdout, stderr } = e;
      answer = { error: { message, status: status2, signal, code, stdout, stderr } };
    }
    port.postMessage(answer);
    Atomics.add(done, 0, 1);
    Atomics.notify(done, 0);
  });
}
var FIELDS = /* @__PURE__ */ new Set(["-X", "--method", "-f", "--raw-field", "-F", "--field", "--input"]);
var isRead = (args) => args[0] !== "api" ? ["pr", "issue", "repo", "run", "label"].includes(args[0]) && ["list", "view", "checks"].includes(args[1]) : args[1] === "graphql" ? args.some((a) => /^query=\s*query\b/.test(a)) : !args.some((a) => FIELDS.has(a));
var isEtag = (arg) => arg?.startsWith("If-None-Match: ") === true;
var keyOf = (args) => JSON.stringify(args.filter((a, i) => !isEtag(a) && !(a === "-H" && isEtag(args[i + 1]))));
var unchanged = (e) => /^HTTP\/\S+ 304\b/.test(String(e?.stdout ?? ""));
var errorOf = ({ message, ...rest }) => Object.assign(new Error(message), rest);
var given = (answer) => {
  if ("error" in answer) throw errorOf(answer.error);
  return answer.out;
};
var asked = ({ file, args, options: { input: _input, stdio: _stdio, ...options } }) => new Promise((done) => {
  const child = execFile(file, args, { ...options, encoding: "utf8" }, (e, stdout, stderr) => {
    if (!e) return done({ out: stdout });
    const { code } = e;
    done({ error: { message: e.message, status: typeof code === "number" ? code : null, signal: e.signal ?? null, ...typeof code === "string" ? { code } : e.killed ? { code: "ETIMEDOUT" } : {}, stdout, stderr } });
  });
  child.stdin?.end();
});
function readsAhead(pass, ended) {
  const done = new Int32Array(new SharedArrayBuffer(4));
  const threads = [];
  const kept = /* @__PURE__ */ new Map();
  const repos = /* @__PURE__ */ new Set();
  let planned;
  const started = () => {
    const { port1: port, port2 } = new MessageChannel();
    const worker = new Worker(`(${serve.toString()})()`, { eval: true, execArgv: [], workerData: { port: port2, done }, transferList: [port2] });
    const thread = { worker, port };
    worker.on("error", () => {
      if (threads.includes(thread)) threads.splice(threads.indexOf(thread), 1);
    });
    worker.unref();
    port.unref();
    threads.push(thread);
    return thread;
  };
  const takeIn = (until) => {
    for (; ; ) {
      const seen = Atomics.load(done, 0);
      let came = false;
      for (const thread of [...threads]) {
        const { read: read2 } = thread;
        if (!read2) continue;
        let answer2 = receiveMessageOnPort(thread.port)?.message;
        if (!answer2 && Date.now() - read2.at >= GIVE_UP) {
          threads.splice(threads.indexOf(thread), 1);
          void thread.worker.terminate();
          answer2 = { error: { message: `gh: no answer for ${read2.repo}` } };
        }
        if (!answer2) continue;
        thread.read = void 0;
        read2.answer = answer2;
        ended("error" in answer2 ? errorOf(answer2.error) : void 0, read2.args);
        came = true;
      }
      if (came) return true;
      const left = until - Date.now();
      if (left <= 0) return false;
      Atomics.wait(done, 0, seen, left);
    }
  };
  const own = /* @__PURE__ */ new Set();
  const clear = (repo) => {
    if (repo !== void 0) own.delete(repo.toLowerCase());
    for (const [k, r] of kept) if (repo === void 0 ? !own.has(r.repo) : r.repo === repo.toLowerCase()) kept.delete(k);
    for (const name of repos) if (!own.has(name)) repos.delete(name);
  };
  let out = 0, prompt = 0;
  const waiting = [];
  const turnedAway = () => prompt >= AT_ONCE || out >= MOST_BESIDE;
  const next = () => {
    if (!turnedAway()) waiting.shift()?.();
  };
  const beside = async ({ repo, reads }, late = () => {
  }) => {
    const name = repo.toLowerCase();
    clear(name);
    own.add(name);
    repos.add(name);
    while (turnedAway()) await new Promise((go) => waiting.push(go));
    out++;
    prompt++;
    const began = Date.now();
    let held = true;
    const leave = () => {
      if (held) {
        held = false;
        prompt--;
        next();
      }
    };
    const timer = setTimeout(() => {
      leave();
      late();
    }, LATE);
    try {
      for (; ; ) {
        const wanted = planned = [];
        try {
          reads();
        } catch {
        } finally {
          planned = void 0;
        }
        if (!wanted.length) return Date.now() - began;
        for (const args of wanted) {
          let command2;
          try {
            command2 = pass(args);
          } catch {
            return Date.now() - began;
          }
          const read2 = { repo: name, at: Date.now(), beside: true };
          kept.set(keyOf(args), read2);
          read2.answer = await asked(command2);
          ended("error" in read2.answer ? errorOf(read2.answer.error) : void 0, args);
        }
      }
    } finally {
      clearTimeout(timer);
      out--;
      leave();
      next();
    }
  };
  const read = (asks) => {
    takeIn(0);
    for (const { repo } of asks) repos.add(repo.toLowerCase());
    const todo = asks.map((ask) => ({ ...ask, wanted: [], since: 0 }));
    const slow = /* @__PURE__ */ new Set();
    const running = /* @__PURE__ */ new Map();
    for (; ; ) {
      while (todo.length && threads.filter((t) => t.read).length < AT_ONCE) {
        const next2 = todo.shift();
        if (!next2.wanted.length) {
          planned = next2.wanted;
          try {
            next2.reads();
          } catch {
          } finally {
            planned = void 0;
          }
        }
        const args = next2.wanted.shift();
        if (!args) continue;
        const known = kept.get(keyOf(args)), waiting2 = known && running.get(known);
        if (known?.answer) {
          todo.unshift(next2);
          continue;
        }
        if (waiting2) {
          next2.since ||= known.at;
          waiting2.push(next2);
          continue;
        }
        const thread = threads.find((t) => !t.read) ?? started();
        let command2;
        try {
          command2 = pass(args);
        } catch {
          todo.length = 0;
          break;
        }
        const { port } = thread;
        port.postMessage(command2);
        thread.read = { repo: next2.repo.toLowerCase(), at: Date.now(), args };
        kept.set(keyOf(args), thread.read);
        next2.since ||= thread.read.at;
        running.set(thread.read, [next2]);
      }
      if (!running.size || !takeIn(Math.max(...[...running.values()].flat().map((ask) => ask.since)) + SLOW)) return /* @__PURE__ */ new Set([...slow, ...[...running.values()].flat().map((ask) => ask.repo)]);
      for (const [r, asks2] of running) {
        if (!r.answer) continue;
        running.delete(r);
        for (const ask of asks2) if (Date.now() - ask.since > SLOW) slow.add(ask.repo);
        else todo.unshift(ask);
      }
    }
  };
  const answer = (args, input) => {
    const reads = input === void 0 && isRead(args), key = keyOf(args);
    if (planned) {
      if (!reads) throw new Error("a read ahead writes nothing");
      const known2 = kept.get(key);
      if (known2?.answer) return given(known2.answer);
      if (!planned.some((p) => keyOf(p) === key)) planned.push(args);
      throw new Error("not read yet");
    }
    if (!reads) {
      if (args[0] === "label" && args[1] === "create") return void 0;
      const text = args.join(" ").toLowerCase(), named = [...repos].filter((repo) => text.includes(repo));
      for (const [k, r] of kept) if (!named.length || named.includes(r.repo)) kept.delete(k);
      return void 0;
    }
    const known = kept.get(key);
    if (!known) return void 0;
    kept.delete(key);
    if (known.beside && !known.answer) return void 0;
    if (!known.answer) takeIn(0);
    if (known.answer && Date.now() - known.at > FRESH) return void 0;
    while (!known.answer) takeIn(known.at + GIVE_UP);
    if ("error" in known.answer && unchanged(known.answer.error) && !args.some(isEtag)) return void 0;
    return given(known.answer);
  };
  return { read, beside, clear, answer, planning: () => planned !== void 0 };
}

// node_modules/@cedarloom/providers/src/tracker/github/rule-changes.mjs
var PULL = { type: "pull_request", parameters: { dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: false, required_approving_review_count: 0, required_review_thread_resolution: false } };
var APPROVAL = { type: "pull_request", parameters: { ...PULL.parameters, dismiss_stale_reviews_on_push: true, require_code_owner_review: true, required_approving_review_count: 1 } };

// node_modules/@cedarloom/providers/src/tracker/github/repository.mjs
var plain = (env) => ({ ...env ? env() : process.env, GH_FORCE_TTY: void 0, CLICOLOR_FORCE: void 0, GLAB_ENABLE_CI_AUTOLOGIN: void 0 });
var commandOf = (options, args, input) => {
  const { tool = "gh", program: file, env, stderr = "pipe", ...limits } = options;
  const gh = file ?? executable(tool);
  if (!gh) throw new Error(`${tool} is in no absolute folder of PATH`);
  const stdio = stderr === "echo" ? { input: input ?? "" } : { input, stdio: [input === void 0 ? "ignore" : "pipe", "pipe", stderr] };
  return { file: gh, args, options: { ...stdio, encoding: "utf8", env: plain(env), maxBuffer: 64 << 20, timeout: 12e4, killSignal: "SIGKILL", windowsHide: true, ...limits } };
};
var runner = (options = {}) => {
  const call = (args, input) => {
    const command2 = commandOf(options, args, input);
    return execFileSync(command2.file, command2.args, command2.options);
  };
  return options.program ? call : Object.assign(call, { of: (other) => runner({ ...options, tool: other }) });
};
var RATE_WAIT = 6e4;
var RATE_WAIT_MAX = 60 * 6e4;
function rateGate(run, log, now = Date.now, host = "GitHub") {
  let until = 0;
  let wait = RATE_WAIT;
  let reason = "after a rate limit";
  const paused = () => now() < until;
  const why = () => reason;
  const hold = (at) => {
    if (at <= until) return false;
    until = at;
    reason = `to keep the ${host} budget`;
    return true;
  };
  const enter = () => {
    if (paused()) throw new Error(`${host} calls paused until ${new Date(until).toISOString()} ${reason}`);
  };
  const left = (e) => {
    if (paused()) return;
    if (e === void 0) {
      wait = RATE_WAIT;
      return;
    }
    const first = String(e.stderr || e.message).trim().split("\n")[0] ?? "";
    if (!RATE_LIMIT.test(first)) return;
    until = now() + wait;
    reason = "after a rate limit";
    wait = Math.min(wait * 2, RATE_WAIT_MAX);
    log(`${host} rate limit (${first}): no ${host} call until ${new Date(until).toISOString()}`);
  };
  const call = (...args) => {
    enter();
    let out;
    try {
      out = run(...args);
    } catch (e) {
      left(e);
      throw e;
    }
    left();
    return out;
  };
  return Object.assign(call, { paused, why, hold, enter, left });
}
var OWN = { env: watcherEnv };
var free = runner(OWN);
var calls = { rest: 0, graphql: 0, unchanged: 0 };
var warn = (line) => {
  console.error(line);
};
var count = (args) => {
  calls[args[0] === "pr" || args[0] === "issue" || args[1] === "graphql" ? "graphql" : "rest"]++;
};
var countUnchanged = (e) => {
  if (unchanged(e)) calls.unchanged++;
};
var gate = rateGate((args, input) => {
  count(args);
  try {
    return free(args, input);
  } catch (e) {
    countUnchanged(e);
    throw e;
  }
}, (line) => warn(line));
var isLimits = (args) => args[1] === "rate_limit";
var ahead = readsAhead((args) => {
  if (!isLimits(args)) gate.enter();
  const command2 = commandOf(OWN, args);
  if (!isLimits(args)) count(args);
  return command2;
}, (e, args) => {
  if (!isLimits(args)) {
    countUnchanged(e);
    gate.left(e);
  }
});
var gates = /* @__PURE__ */ new Map();
var of = (tool) => {
  const known = gates.get(tool) ?? rateGate(runner({ tool, env: watcherEnv }), (line) => warn(line), Date.now, tool);
  gates.set(tool, known);
  return known;
};
var budget = Object.assign((args, input) => {
  if (isLimits(args)) return ahead.answer(args, input) ?? free(args, input);
  return (ahead.planning() || !gate.paused() ? ahead.answer(args, input) : void 0) ?? gate(args, input);
}, { paused: gate.paused, why: gate.why, hold: gate.hold, of, ahead: { read: ahead.read, beside: ahead.beside, clear: ahead.clear } });
var MB = 1024 * 1024;
var UNRESOLVED = `.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved | not) | .comments.nodes[0] as $c | .newest as $r | {id, comment: ($c.fullDatabaseId // null), path: (.path // ""), line} + (if .diffSide == "LEFT" then {left: true} else {} end) + {outdated: .isOutdated, author: (if $c.author.__typename == "Bot" then "\\($c.author.login)[bot]" else $c.author.login end), bot: ($c.author.__typename == "Bot"), url: ($c.url // ""), body: ($c.body // ""), answeredBy: (if $r.totalCount > 1 and (($r.nodes[0].body // "") | split("\\n") | any(.[]; gsub("^\\\\s+|\\\\s+$"; "") == ${JSON.stringify(AGENT_LINE)})) then (if $r.nodes[0].author.__typename == "Bot" then "\\($r.nodes[0].author.login)[bot]" else ($r.nodes[0].author.login // null) end) else null end)}`;
var CONTEXT = "... on CheckRun { name status conclusion startedAt completedAt detailsUrl checkSuite { app { slug databaseId } workflowRun { databaseId workflow { name } } } } ... on StatusContext { context state createdAt targetUrl creator { kind: __typename login } }";
var CONTEXTS = `query($owner: String!, $name: String!, $oid: GitObjectID!, $endCursor: String) { repository(owner: $owner, name: $name) { object(oid: $oid) { ... on Commit { statusCheckRollup { contexts(first: 100, after: $endCursor) { nodes { ${CONTEXT} } pageInfo { hasNextPage endCursor } } } } } } }`;
var PR_CHECKS = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { pullRequests(states: [OPEN, MERGED], first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { ${CONTEXT} } } } } } } } } } }`;
var PR_NODE = `number url title author { kind: __typename login } headRefName headRefOid baseRefName isDraft isCrossRepository labels(first: 100) { nodes { name } } mergeable mergeStateStatus reviewDecision createdAt updatedAt changedFiles files(first: 100) { nodes { path } } commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { ${CONTEXT} } } } } } }`;
var path = (page) => {
  switch (page.kind) {
    case "issue":
      return `issues/${page.number}`;
    case "pullRequest":
      return `pull/${page.number}`;
    case "run":
      return `actions/runs/${page.number}`;
    case "commit":
      return `commit/${page.sha}`;
    case "checks":
      return `commit/${page.sha}/checks`;
    case "alert":
      return `security/${page.alert}/${page.number}`;
    case "rules":
      return "settings/rules";
    case "settings":
      return "settings";
  }
};
var githubLinks = {
  webUrl: (repo, page) => `https://${githubHost()}/${repo}/${path(page)}`,
  cloneUrl: (repo) => `https://${githubHost()}/${repo}.git`,
  origin: () => `https://${githubHost()}`,
  closingLine: (repo, n) => `Closes ${repo}#${n}`,
  parseRepository: githubOrigin,
  parseWebUrl: (url) => {
    const [, at = "", repo = "", path2, n, run] = /^https:\/\/([^/?#\\@]+)\/([^/?#]+\/[^/?#]+)\/(?:(issues|pull)\/([1-9][0-9]{0,15})$|actions\/runs\/([1-9][0-9]{0,15})(?:[/?#]|$))/.exec(url) ?? [];
    if (!onGithub(at) || !GITHUB_NAME.test(repo)) return void 0;
    const found = Number(n ?? run);
    if (!Number.isSafeInteger(found)) return void 0;
    return { repo, kind: path2 === "pull" ? "pullRequest" : path2 === "issues" ? "issue" : "run", number: found };
  }
};

// node_modules/@cedarloom/providers/src/tracker/github/issues.mjs
var EDITS_QUERY = `query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issueOrPullRequest(number: $n) { ... on Issue { ${ITEM_EDITS} } ... on PullRequest { ${ITEM_EDITS} } } } }`;
var INVENTORY_FIELDS = `number title body state stateReason url createdAt updatedAt closedAt author { __typename login } ${ITEM_EDITS}
  labels(first: 100) { nodes { name } } milestone { title number } assignees(first: 20) { nodes { login } }
  comments(first: 100) { totalCount nodes { id author { __typename login } body createdAt lastEditedAt url } }
  closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number url state mergedAt } }`;
var INVENTORY_QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String, $states: [IssueState!]) {
  repository(owner: $owner, name: $name) { viewerPermission issues(first: $first, after: $after, states: $states, orderBy: { field: CREATED_AT, direction: ASC }) {
    pageInfo { hasNextPage endCursor } nodes { ${INVENTORY_FIELDS} } } } }`;
var COMMENT_FIELDS = `id fullDatabaseId url createdAt body author { __typename login } authorAssociation ${EDITS}`;
var TIMELINE_FIELDS = "kind: __typename ... on LabeledEvent { createdAt label { name } } ... on UnlabeledEvent { createdAt label { name } }";
var QUESTION_READ = `query($owner: String!, $name: String!, $n: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    nameWithOwner viewerPermission
    issueOrPullRequest(number: $n) {
      kind: __typename
      ... on Issue {
        id fullDatabaseId url state createdAt body author { login }
        labels(first: 100) { nodes { name } }
        includesCreatedEdit
        userContentEdits(last: 20) { pageInfo { hasPreviousPage } nodes { editedAt editor { login } diff } }
        comments(last: 100) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } }
        timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } }
      }
      ... on PullRequest {
        id fullDatabaseId url state createdAt body author { login }
        labels(first: 100) { nodes { name } }
        comments(last: 100) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } }
        reviews(last: 50) { nodes { author { login } authorAssociation body submittedAt state comments(last: 50) { nodes { author { login } authorAssociation body createdAt } } } }
        timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } }
      }
    }
  }
}`;
var QUESTION_COMMENTS_PAGE = `query($owner: String!, $name: String!, $n: Int!, $before: String!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $n) {
      ... on Issue { comments(last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } } }
      ... on PullRequest { comments(last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } } }
    }
  }
}`;
var QUESTION_TIMELINE_PAGE = `query($owner: String!, $name: String!, $n: Int!, $before: String!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $n) {
      ... on Issue { timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } } }
      ... on PullRequest { timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } } }
    }
  }
}`;

// node_modules/@cedarloom/providers/src/session/run.mjs
import { spawnSync } from "node:child_process";
import { realpathSync as realpathSync2 } from "node:fs";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var ownUrl2 = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/providers/src/session/run.mjs";
var SELF = fileURLToPath2(ownUrl2);
var BRIDGE = fileURLToPath2(new URL("../../../extensions/src/session.mjs", ownUrl2));
var PACKAGED = { orca: "../../../session-orca/src/orca.mjs" };
function command(provider) {
  if (PROVIDERS.includes(provider)) return [process.execPath, [fileURLToPath2(new URL(PACKAGED[provider] ?? `${provider}.mjs`, ownUrl2))]];
  if (parseExtensionProvider(provider)) return [process.execPath, [SELF, provider]];
  throw new Error(`the session provider ${escaped(provider)} is none of ${PROVIDERS.join(", ")} and no <extension id>/<provider>`);
}
var isMain2 = () => {
  try {
    return realpathSync2(process.argv[1] ?? "") === realpathSync2(SELF);
  } catch {
    return false;
  }
};
if (isMain2()) {
  const [provider, ...args] = process.argv.slice(2);
  try {
    if (!provider || !args.length) throw new Error("usage: node run.mjs <provider> <subcommand> [arguments]");
    const [file, lead] = command(provider);
    const run = spawnSync(file, [...PROVIDERS.includes(provider) ? lead : [BRIDGE, provider], ...args], { stdio: "inherit", windowsHide: true });
    if (run.error) throw run.error;
    process.exitCode = run.status ?? 2;
  } catch (e) {
    process.stderr.write(`${e.message}
`);
    process.exitCode = 2;
  }
}

// node_modules/@cedarloom/providers/src/registry.mjs
var ownUrl3 = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/providers/src/registry.mjs";
var load = createRequire(ownUrl3);
var azure = {
  issues: () => load("@cedarloom/tracker-azure/issues"),
  repository: () => load("@cedarloom/tracker-azure/repository")
};
var gitea = {
  issues: () => load("@cedarloom/tracker-gitea/issues"),
  repository: () => load("@cedarloom/tracker-gitea/repository")
};
var gitlab = {
  issues: () => load("@cedarloom/tracker-gitlab/issues"),
  repository: () => load("@cedarloom/tracker-gitlab/repository")
};
var LINKS = {
  github: () => githubLinks,
  gitlab: () => gitlab.repository().gitlabLinks,
  gitea: () => gitea.repository().giteaLinks,
  forgejo: () => gitea.repository().forgejoLinks,
  azure: () => azure.repository().azureLinks
};
var links = (name) => {
  status("repository", name);
  const found = Object.hasOwn(LINKS, name) ? LINKS[name] : void 0;
  if (!found) throw new Error(`repository: ${name} has no links`);
  return found();
};
var originMatch = (url) => {
  const found = originOf(url);
  return found && { repo: found.repo, links: links(found.provider) };
};

// node_modules/@cedarloom/config/src/verdict.mjs
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { devNull } from "node:os";
var VERDICTS = ".cedarloom/verdicts.jsonl";
var REVIEW_ANSWER = ".cedarloom/review-command.md";
var DIFF = ["-c", "core.quotePath=true", "diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-relative", "--no-color", "--ignore-submodules=none", "--submodule=short", `-O${devNull}`];

// node_modules/@cedarloom/providers/src/session/worker-files.mjs
var RESULT = ".cedarloom/result.json";
var PR_FIELDS = ".cedarloom/pull-request.json";
var SCREENSHOTS = ".cedarloom/screenshots/";
var METER = ".cedarloom/meter";
var METER_PARTS = `${METER}.*`;
var FLOW_DRAFT = ".cedarloom/draft.json";
function prOf(pr2, origin) {
  let matched;
  try {
    matched = originMatch(origin().trim());
  } catch (e) {
    throw new Error(`${RESULT}: pr not checked: ${e.message}`);
  }
  if (matched === void 0) throw new Error(`${RESULT}: pr not checked: origin's URL names no repository on a configured host`);
  const { repo, links: links2 } = matched;
  const link = typeof pr2 === "string" ? links2.parseWebUrl(pr2) : void 0;
  const n = Number.isSafeInteger(pr2) && pr2 > 0 ? pr2 : link?.kind === "pullRequest" && sameRepo(link.repo, repo) ? link.number : void 0;
  if (n === void 0) throw new Error(`${RESULT}: pr is no pull request URL or number of ${repo}`);
  return links2.webUrl(repo, { kind: "pullRequest", number: n });
}
function readResult(worktree, origin) {
  let fd;
  try {
    fd = openSync(join(worktree, RESULT), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw new Error(`${RESULT} unreadable: ${e.message}`);
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${RESULT} is no regular file`);
    const raw = JSON.parse(readFileSync2(fd, "utf8"));
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${RESULT} is no JSON object`);
    const r = raw;
    const text = (key) => {
      const v = r[key] ?? null;
      if (v !== null && typeof v !== "string") throw new Error(`${RESULT}: ${key} is no string`);
      return v;
    };
    const followUps = r["followUps"] ?? [];
    if (!Array.isArray(followUps) || followUps.some((f) => typeof f !== "string")) throw new Error(`${RESULT}: followUps is no list of strings`);
    const drafts = r["drafts"];
    if (drafts !== void 0 && !Array.isArray(drafts)) throw new Error(`${RESULT}: drafts is no list`);
    const pr2 = r["pr"] ?? null;
    const selectedIndex = r["selectedIndex"] ?? null;
    if (selectedIndex !== null && !(Number.isSafeInteger(selectedIndex) && selectedIndex >= 0)) throw new Error(`${RESULT}: selectedIndex is no whole number from 0`);
    const filed = r["filed"];
    if (filed !== void 0) try {
      checkFiled(filed);
    } catch (e) {
      throw new Error(`${RESULT}: ${e.message}`);
    }
    const rawQuestion = r["question"];
    let question = null;
    if (rawQuestion !== void 0 && rawQuestion !== null) {
      try {
        question = parseQuestion(rawQuestion);
      } catch (e) {
        throw new Error(`${RESULT}: ${e.message}`);
      }
    }
    return { pr: pr2 === null ? null : prOf(pr2, origin), summary: text("summary"), followUps, question, default: text("default"), done: text("done"), reason: text("reason"), rerun: text("rerun"), ...drafts === void 0 ? {} : { drafts }, ...selectedIndex === null ? {} : { selectedIndex }, ...filed === void 0 ? {} : { filed } };
  } finally {
    closeSync(fd);
  }
}
var BRIEF = ".cedarloom/brief.md";
var PROMPT = `Read ${BRIEF} in this folder and do what it says.`;
var EXCLUDED = [RESULT, BRIEF, VERDICTS, REVIEW_ANSWER, POINT_FILES, GATE_LOG, GATE_RUN, PR_FIELDS, SCREENSHOTS, FLOW_DRAFT, METER, METER_PARTS, ".cedarloom/knowledge/", ".cedarloom/backlog/"];
function readBrief(path2) {
  const text = readFileSync2(path2, "utf8");
  if (!text.trim()) throw new Error(`brief-empty: the brief file ${path2} holds no text`);
  return text;
}
function writeBrief(worktree, brief) {
  const folder = join(worktree, ".cedarloom");
  mkdirSync(folder, { recursive: true });
  if (!lstatSync(folder).isDirectory()) throw new Error(".cedarloom in the worktree is no folder");
  writeFileSync(join(worktree, BRIEF), brief, { flag: "wx" });
}
function writeMeter(worktree, line) {
  const folder = join(worktree, ".cedarloom"), checked = lstatSync(folder), back = process.cwd();
  if (!checked.isDirectory()) throw new Error(".cedarloom in the worktree is no folder");
  process.chdir(folder);
  try {
    const here = statSync2(".");
    if (here.dev !== checked.dev || here.ino !== checked.ino) throw new Error(".cedarloom in the worktree changed");
    const name = basename(METER), part = `${name}.new`;
    rmSync(part, { force: true });
    writeFileSync(part, `${line}
`, { flag: "wx" });
    renameSync(part, name);
  } finally {
    process.chdir(back);
  }
}
function clearRun(worktree) {
  let folder = false;
  try {
    folder = lstatSync(join(worktree, ".cedarloom")).isDirectory();
  } catch {
  }
  if (folder) for (const file of [BRIEF, RESULT, METER]) rmSync(join(worktree, file), { force: true });
}
function setAside(worktree) {
  const moved = [], aside = (file) => join(worktree, `${file}.before-continue`);
  const restore = () => {
    for (const file of moved) renameSync(aside(file), join(worktree, file));
  };
  const drop = () => moved.flatMap((file) => {
    try {
      rmSync(aside(file), { force: true });
      return [];
    } catch (e) {
      return [e.message];
    }
  });
  let folder = false;
  try {
    folder = lstatSync(join(worktree, ".cedarloom")).isDirectory();
  } catch {
  }
  try {
    for (const file of folder ? [BRIEF, RESULT, REVIEW_ANSWER, METER] : []) {
      try {
        renameSync(join(worktree, file), aside(file));
        moved.push(file);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
  } catch (e) {
    restore();
    throw e;
  }
  return { restore, drop };
}
export {
  BRIEF,
  EXCLUDED,
  FLOW_DRAFT,
  METER,
  PROMPT,
  PR_FIELDS,
  RESULT,
  SCREENSHOTS,
  clearRun,
  readBrief,
  readResult,
  setAside,
  writeBrief,
  writeMeter
};
