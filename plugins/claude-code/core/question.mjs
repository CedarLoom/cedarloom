import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { byAgent } from "./thread.mjs";
const QUESTION = "CedarLoom follow-up question:";
const LETTERS = ["A", "B", "C", "D"];
const OPTION_LIMITS = [2, 4];
const LABEL_WORDS = 5;
const ID = /(?:[\w.-]+\/[\w.-]+)?#\d+|\b[0-9a-f]{7,40}\b|\b(?:task|ctx|msg)_[0-9a-z]+\b/;
const EM_DASH = /\u2014/u;
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]|\u{FE0F}/u;
const EMOTICON = /(^|\s)(?:[:;=]-?[()DPp]|<3|\^_\^)(?=\s|[.,!?]?$)/;
const ATTRIBUTION = [
  /co-authored-by:.*\b(claude|anthropic|codex|openai|chatgpt|gpt|copilot|gemini|cursor|devin)\b/i,
  /\bgenerated (with|by) \[?(claude|codex|chatgpt|copilot|gemini|ai)\b/i,
  /\b(claude\.ai\/(code|chat|share)|chatgpt\.com\/(codex|c|share))\//i
];
const token = (kind, value) => `${kind}_${value.replace(/[^\p{L}\p{N}]+/gu, "_")}`;
const uncommented = (value) => {
  const next = value.replace(/<!--[\s\S]*?-->/g, " ");
  return next === value ? value : uncommented(next);
};
const prose = (value) => uncommented(value).replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, " ").replace(/`([^`\n]*)`/g, (_, code) => token("code", code)).replace(/https?:\/\/\S+?(?=[.,;:!?)\]]*(?:\s|$))/g, (url) => token("url", url));
const words = (value) => prose(value).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
const QUESTION_SHAPE = '`{"text": "<question>", "options": {"A": {"label": "<1 to 5 words, no ID>"}, "B": {"label": "..."}}, "recommended": "A", "why": "<reason>"}` (2 to 4 options keyed `A` to `D`)';
const quote = (text) => text.split(/\r\n?|\n/).map((line) => `> ${line}`).join("\n");
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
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
  const parsed = {};
  for (const letter of expected) {
    const entry = rawOptions[letter];
    if (!isObject(entry)) throw new Error(`question.options.${letter} must be an object with label`);
    const rawLabel = entry["label"];
    if (typeof rawLabel !== "string" || rawLabel.trim() === "") throw new Error(`question.options.${letter}.label must be a non-empty string`);
    if (/[\r\n]/.test(rawLabel)) throw new Error(`question.options.${letter}.label must be one line`);
    const label = rawLabel.trim();
    const count = words(label).length;
    if (count < 1 || count > LABEL_WORDS) throw new Error(`question.options.${letter}.label has ${count} words, must be 1 to ${LABEL_WORDS}`);
    if (ID.test(label)) throw new Error(`question.options.${letter}.label holds an ID: name the option in words`);
    if (ATTRIBUTION.some((pattern) => pattern.test(label))) throw new Error(`question.options.${letter}.label holds AI attribution`);
    const plain = prose(label);
    if (EM_DASH.test(plain)) throw new Error(`question.options.${letter}.label holds an em dash`);
    if (EMOJI.test(plain) || EMOTICON.test(plain)) throw new Error(`question.options.${letter}.label holds an emoji or emoticon`);
    parsed[letter] = { label };
  }
  const recommended = raw["recommended"];
  if (typeof recommended !== "string" || !expected.includes(recommended)) throw new Error(`question.recommended must be one of ${expected.join(", ")}`);
  const rawWhy = raw["why"];
  if (typeof rawWhy !== "string" || rawWhy.trim() === "") throw new Error("question.why must be a non-empty string");
  const options = {
    A: parsed.A,
    B: parsed.B,
    ...parsed.C === void 0 ? {} : { C: parsed.C },
    ...parsed.D === void 0 ? {} : { D: parsed.D }
  };
  return { text: rawText.trim(), options, recommended, why: rawWhy.trim() };
}
function formatQuestion(q) {
  const items = LETTERS.flatMap((letter) => {
    const option = q.options[letter];
    if (!option) return [];
    const mark = letter === q.recommended ? " (Recommended)" : "";
    return [`- **${letter}:** ${option.label}${mark}`];
  });
  const why = /[\r\n]/.test(q.why) ? `**Recommended (${q.recommended}):**

${quote(q.why)}` : `**Recommended (${q.recommended}):** ${q.why}`;
  return `${quote(q.text)}

${items.join("\n")}

${why}`;
}
const NAMED = /(?<!\w['’]?)(?:[A-Db-d]\b|a\b(?![ \t]+(?!or\b)\w))/g;
function choiceIn(question, reply) {
  const [, first, after] = /^([A-D])(?:[ \t]*(?:$|[\r\n])|[.,:;)!](?:\s|$))([^]*)/i.exec(reply.trim()) ?? [];
  if (first === void 0 || after === void 0) return null;
  const rest = after.split(/\r\n?|\n/).filter((line2) => !line2.startsWith(">")).join("\n");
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
  const plain = withoutFences(body);
  const recMatch = /^\*\*Recommended \(([A-D])\):\*\*/m.exec(plain);
  const recommended = recMatch?.[1];
  if (!recommended) return null;
  const lines = plain.split(/\r\n?|\n/);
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
const sameLogin = (a, b) => a !== null && a !== void 0 && a.toLowerCase() === b.toLowerCase();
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
const PUSH = ["ADMIN", "MAINTAIN", "WRITE"];
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T/;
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
    const after = newest.index >= 0 ? index > newest.index || at > posted : at > posted;
    return after && trustedPerson(c.author, c.association) && isReplyBody(c.body);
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
  const plain = withoutFences(found.newest.post.body);
  const recMatch = /^\*\*Recommended \(([A-D])\):\*\*/m.exec(plain);
  const rec = recMatch?.[1];
  const options = [];
  for (const letter of LETTERS) {
    const chosen = choiceIn(plain, letter);
    if (!chosen) break;
    options.push({ letter: chosen.letter, label: chosen.label, ...chosen.letter === rec ? { recommended: true } : {} });
  }
  const id = found.newest.post.id || found.newest.post.at;
  if (options.length < 2 || !id) return null;
  const recommended = rec && options.some((o) => o.letter === rec) ? rec : void 0;
  return { id, ...recommended ? { recommended } : {}, options };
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
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
  const [command, ...rest] = process.argv.slice(2);
  if (command !== "answer" && command !== "open" || rest.length > 0) {
    console.error("usage: question.mjs answer|open");
    process.exitCode = 2;
  } else {
    try {
      const parsed = JSON.parse(readFileSync(0, "utf8"));
      if (!isObject(parsed) || parsed["kind"] !== "Issue" && parsed["kind"] !== "PullRequest" || !Array.isArray(parsed["labels"]) || !Array.isArray(parsed["comments"]) || !isObject(parsed["issue"]) || !isObject(parsed["needsHuman"]) || typeof parsed["needsHuman"]["label"] !== "string" || !parsed["needsHuman"]["label"]) {
        throw new Error(`question.mjs ${command}: invalid input`);
      }
      if (command === "open") {
        console.log(JSON.stringify(openQuestion(parsed)));
      } else {
        const result = checkAnswer(parsed);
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
export {
  ATTRIBUTION,
  EMOJI,
  EMOTICON,
  EM_DASH,
  ID,
  LABEL_WORDS,
  OPTION_LIMITS,
  QUESTION,
  QUESTION_SHAPE,
  checkAnswer,
  choiceIn,
  formatQuestion,
  openQuestion,
  parseQuestion,
  prose,
  quote,
  uncommented,
  words
};
