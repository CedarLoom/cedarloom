import {
  RISKS,
  SIZES
} from "./PKOLFQXU.mjs";

// node_modules/@cedarloom/shared/src/prose.mjs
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
var brief = (s) => `"${s.split(/\s+/).slice(0, 8).join(" ")}..."`;
var shown = (value) => (value.trim().split("\n")[0] ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "?");

// node_modules/@cedarloom/shared/src/issue-text.mjs
var MAX_WORDS = 200;
var MAX_DONE = 6;
var MAX_DONE_L = 8;
var BUILD_PART = "How it will be built";
var MAX_PART_WORDS = 150;
var PART = new RegExp(String.raw`^##[ \t]+${BUILD_PART}[ \t]*$([\s\S]*?)(?=^##?[ \t]|(?![\s\S]))`, "gim");
var CHECK = /\bCheck: `([^`\n]*[^`\s][^`\n]*)`/;
var outsideCode = (body) => uncommentedOutsideSpans(body.replace(/\r\n?/g, "\n").replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, " "));
var uncommentedOutsideSpans = (text) => {
  const spans = [];
  const masked = text.replace(/`[^`\n]*`/g, (span) => `\0${spans.push(span) - 1}\0`);
  return uncommented(masked).replace(/\u0000(\d+)\u0000/g, (_, i) => spans[Number(i)] ?? "");
};
var hasBuildPart = (body) => outsideCode(body).match(PART) !== null;
var doneItems = (body) => {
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
var FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
var MARKER = / {0,3}(?:[-*+]|\d{1,9}[.)])(?: +|$)/y;
function shownLines(body) {
  const out = [];
  const items = [];
  let fence = null, comment = false;
  for (const line of body.replace(/\r\n?/g, "\n").replaceAll("	", "    ").split("\n")) {
    const at = line.search(/\S/);
    if (at >= 0 && at < (items.at(-1) ?? 0)) {
      fence = null;
      comment = false;
    }
    while (at >= 0 && at < (items.at(-1) ?? 0)) items.pop();
    let start = items.at(-1) ?? 0, from = 0;
    if (comment) {
      const end = line.indexOf("-->");
      if (end < 0) continue;
      comment = false;
      from = end + 3;
    } else if (fence === null) {
      for (MARKER.lastIndex = start; MARKER.test(line); MARKER.lastIndex = start) items.push(start = MARKER.lastIndex);
    }
    const [, mark, rest = ""] = FENCE.exec(line.slice(start)) ?? [];
    if (fence !== null) {
      if (mark !== void 0 && mark[0] === fence[0] && mark.length >= fence.length && !rest.trim()) fence = null;
      continue;
    }
    if (from === 0 && mark !== void 0 && !(mark[0] === "`" && rest.includes("`"))) {
      fence = mark;
      continue;
    }
    const plain = line.replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g, (span) => " ".repeat(span.length));
    let text = "";
    for (; ; ) {
      const open = plain.indexOf("<!--", from), close = open < 0 ? -1 : plain.indexOf("-->", open + 2);
      if (close < 0) {
        comment = open >= 0 && !line.slice(start, open).trim();
        if (!comment) text += line.slice(from);
        break;
      }
      text += line.slice(from, open);
      from = close + 3;
    }
    out.push(text);
  }
  return out;
}
var ROW_STATUS = new RegExp("(?:^(?:(?:[-*+\\u2013\\u2014]|\\d+[.)]) )?(?:\\[[ xX]?\\] )?|[|:]| [-\\u2013\\u2014])[^\\p{L}\\p{N}|:.!?;(\\-\\u2013\\u2014]*(?:(not (?:met|checked))(?!\\p{L})|met(?= ?(?:[^\\p{L}\\p{N} ]|$)))|[.!?;(][^\\p{L}\\p{N}|:.!?;(\\-\\u2013\\u2014]*(not (?:met|checked))(?!\\p{L})", "iu");
var unwrapped = (text) => text.replace(/\b(not[*_`]*)[ \t]*\n[ \t>]*(?=[*_`]*(?:met|checked)\b)/gi, "$1 ").split("\n");
var rowLine = (line) => line.replace(/\s+/g, " ").replace(/^[ >]+/, "");
var statesStatus = (row) => unwrapped(row).some((line) => ROW_STATUS.test(rowLine(line)));
function partLines(body) {
  const lines = [];
  let level = 0;
  for (const raw of unwrapped(shownLines(body).join("\n"))) {
    const line = rowLine(raw), heading = /^#{1,6}(?= )/.exec(line)?.[0].length;
    if (/^[#*_ ]*Done when\b/i.test(line)) level = Math.min(level || 7, heading ?? 7);
    else if (heading !== void 0 ? heading <= level : level === 7 && !ROW_STATUS.test(line) && /^(?:\*\*|__)[^*_]+(?::(?:\*\*|__)|(?:\*\*|__):)/.test(line)) level = 0;
    if (level) lines.push({ line, at: raw.search(/[^ >]|$/) });
  }
  return lines;
}
var unmarked = (line) => line.replace(/^(?:(?:[-*+]|\d+[.)]) )?(?:\[[ xX]?\] )?/, "").replace(/\*\*|__/g, "").trim();
var heldRows = (body) => partLines(body).flatMap(({ line }) => {
  const status = ROW_STATUS.exec(line);
  return (status?.[1] ?? status?.[2]) === void 0 ? [] : [unmarked(line)];
});
var ITEM_CHECK = /\bCheck(?:, [^:`]*)?:.*$/;
function doneRows(body) {
  const rows = [];
  let at = -1, blank = true;
  for (const { line, at: column } of partLines(body)) {
    if (line && (at < 0 || /^[|#]/.test(line) || column <= at && (blank || /^(?:[-*+]|\d+[.)]) /.test(line)))) {
      rows.push(line);
      at = column;
    } else if (line) rows[rows.length - 1] += ` ${line}`;
    blank = !line;
  }
  return rows.flatMap((row) => {
    const status = ROW_STATUS.exec(row);
    if (!status) return [];
    const before = row.slice(0, status.index), after = row.slice(status.index + status[0].length), named = /[\p{L}\p{N}]/u.test(before.replace(/^\d+[.)] /, ""));
    return [{ text: unmarked(row), met: (status[1] ?? status[2]) === void 0, item: named ? before : after, proof: named ? `${ITEM_CHECK.exec(before)?.[0] ?? ""} ${after}` : after }];
  });
}
var SAME_ITEM = 0.5;
var telling = (text) => {
  const all = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [], long = all.filter((w) => w.length > 3 || /\d/.test(w));
  return new Set(long.length ? long : all);
};
var share = (of, within) => of.size ? [...of].filter((w) => within.has(w)).length / of.size : 0;
function missingItems(ticket, body) {
  const rows = doneRows(body).map((row) => ({ all: telling(row.text), item: telling(row.item.replace(ITEM_CHECK, "")) }));
  const items = doneItems(ticket).map((item) => {
    const line = unmarked(rowLine(item)), text = line.replace(ITEM_CHECK, "").trim() || line, words2 = telling(text);
    const fits = rows.map((row, i) => ({ i, score: Math.max(share(words2, row.all), row.item.size < 3 ? 0 : share(row.item, words2)) })).filter(({ score }) => score >= SAME_ITEM).sort((a, b) => b.score - a.score);
    return { text, fits };
  });
  const taken = /* @__PURE__ */ new Map();
  const give = (item, seen) => item.fits.some(({ i }) => {
    if (seen.has(i)) return false;
    seen.add(i);
    const holder = taken.get(i);
    if (holder && !give(holder, seen)) return false;
    taken.set(i, item);
    return true;
  });
  const matched = new Set([...items].sort((a, b) => (b.fits[0]?.score ?? 0) - (a.fits[0]?.score ?? 0)).filter((item) => give(item, /* @__PURE__ */ new Set())));
  return items.filter((item) => !matched.has(item)).map(({ text }) => text);
}
var NAMED = '[`"][^`"]+[`"](?:(?:,| and|, and) [`"][^`"]+[`"])*';
var CI_CHECKS = new RegExp(String.raw`(\bCI(?:'s)? (?:runs )?(?:the )?)?(?:\b(?:job|check)s? (${NAMED})|(${NAMED}) (CI )?(?:job|check)s?\b)|\bCI runs (?:the )?(${NAMED})`, "gi");
var CI_TESTS = /\bCI runs (".+?") in |(?<![-\w])(?:CI runs|tests?) ("[^"]+"(?:(?:,| and|, and) "[^"]+")*)/gi;
var namesOf = (list) => list.replace(/^[`"]|[`"]$/g, "").split(/[`"](?:,| and|, and) [`"]/);
var FILE = /^(?!.*\.\.)[\w@.+[\]][\w@.+[\]-]*(?:(?:\/[\w@.+[\]-]+)+\.[a-z]\w{0,7}|(?<=\w)\.(?:test|spec)\.[a-z]\w{0,7})$/i;
var proofs = (body) => doneRows(body).filter((row) => row.met).map(({ text, proof }) => ({
  row: text,
  checks: [...proof.matchAll(CI_CHECKS)].flatMap(([, ci, after, before, own, run]) => namesOf(after ?? before ?? run ?? "").map((name) => ({ name, sure: run === void 0 && (ci ?? own) !== void 0 }))),
  tests: [...proof.matchAll(CI_TESTS)].flatMap(([, one, list]) => namesOf(one ?? list ?? "")),
  files: [...new Set(proof.replace(/\w+:\/\/\S+/g, " ").split(/[\s`"'(),;:|=#]+/).map((word) => word.replace(/^(?:\.{1,2}\/)+|\.+$/g, "")).filter((word) => FILE.test(word)))]
}));
var NO_RESPONSE = "_No response_";
var formFields = (code, name) => [...code.matchAll(new RegExp(String.raw`^#{1,6}[ \t]+${name}[ \t]*\n([\s\S]*?)(?=^#{1,6}[ \t]|(?![\s\S]))`, "gim"))].map((m) => (m[1] ?? "").split("\n").map((line) => line.trim().replace(/^(?:[-*+>]|\d+[.)])[ \t]*/, "")).filter(Boolean)).filter((lines) => !(lines.length === 1 && lines[0] === NO_RESPONSE));
var size = (body) => {
  const code = outsideCode(body);
  return /^[*_ \t]*Size[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, "Size").find((lines) => lines.length)?.[0] ?? null;
};
var goal = (body) => {
  const code = outsideCode(body);
  return /^[*_ \t]*Goal[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, "Goal").find((lines) => lines.length)?.[0] ?? null;
};
var risk = (body) => {
  const code = outsideCode(body);
  const raw = /^[*_ \t]*Risk[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, "Risk").find((lines) => lines.length)?.[0];
  if (raw === void 0) return null;
  const word = /^[*_`]*([a-z]+)(?=$|[\s(:,*_`-])/i.exec(raw)?.[1]?.toLowerCase();
  return { level: RISKS.find((level) => level === word) ?? null, raw };
};
var doneLines = (body) => doneItems(body).map((item) => (item.split("\n")[0] ?? "").replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, "").replace(/[ \t]*Check:.*$/, "").trim());
var lineValues = (code, name) => [...code.matchAll(new RegExp(String.raw`^(?:[-*_> \t]|\d+[.)])*${name}[*_]*:[*_ \t]*(.*?)[*_ \t]*$`, "gim"))].map((m) => m[1] ?? "");
var itemsOf = (value) => value.split(",").map((s) => s.trim().replace(/^`(.*)`$/, "$1").trim()).filter(Boolean);
var repositories = (body) => {
  const lines = lineValues(outsideCode(body), "Repositories");
  return lines.length ? lines.flatMap(itemsOf) : null;
};
var startsAfter = (body) => {
  const code = outsideCode(body);
  const labels = lineValues(code, "Starts after");
  const fields = formFields(code, "Starts after").filter((lines2) => !lines2.some((line) => /Starts after[*_]*:/i.test(line))).map((lines2) => lines2.join(","));
  const lines = [...labels, ...fields].map(itemsOf);
  const items = lines.flat(), empty = lines.filter((l) => !l.length).length;
  const times = [], pulls = [], tickets = [], bad = [];
  for (const item of items) {
    const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?Z$/.test(item) ? Date.parse(item) : NaN;
    if (!Number.isNaN(at) && new Date(at).toISOString().startsWith(item.slice(0, -1))) times.push({ item, at });
    else {
      const [, ref, until] = /^((?!.*\.[Gg][Ii][Tt]#)[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,20}#[1-9]\d{0,9})(?:[ \t]+(closed|released))?$/.exec(item) ?? [];
      if (ref === void 0) bad.push(item);
      else if (until === void 0) pulls.push(ref);
      else tickets.push({ ref, until });
    }
  }
  return { times, pulls, tickets, bad, empty };
};
var ready = (body) => {
  const problems = [];
  const text = body.replace(/\r\n?/g, "\n");
  const code = outsideCode(text);
  const given = size(text);
  if (!SIZES.includes(given)) problems.push(`size: ${given === null ? "no Size line" : shown(given)}, not ${SIZES.slice(0, -1).join(", ")} or ${SIZES.at(-1)}`);
  const after = startsAfter(text);
  for (const item of after.bad) problems.push(`starts after: ${shown(item)}, not a UTC time as 2026-12-13T18:16Z, a pull request as owner/repo#12 or a ticket as owner/repo#12 closed or owner/repo#12 released`);
  if (after.empty) problems.push("starts after: a line with no item (write its items on the line itself, separated by commas)");
  const count = words(code.replace(PART, " ")).length;
  if (count > MAX_WORDS) problems.push(`body: ${count} words, over ${MAX_WORDS}`);
  const how = words([...code.matchAll(PART)].map((m) => m[1]).join("\n")).length;
  if (how > MAX_PART_WORDS) problems.push(`${BUILD_PART}: ${how} words, over ${MAX_PART_WORDS}`);
  const done = doneItems(text);
  const mostDone = given === "L" ? MAX_DONE_L : MAX_DONE;
  if (done.length < 1 || done.length > mostDone) problems.push(`done: ${done.length} items, not 1 to ${mostDone}${done.length <= mostDone ? "" : given === "L" ? " (cut along independent deliverables or risk classes)" : ` (size L takes up to ${MAX_DONE_L})`}`);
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

export {
  MAX_WORDS,
  MAX_DONE,
  MAX_DONE_L,
  BUILD_PART,
  MAX_PART_WORDS,
  CHECK,
  hasBuildPart,
  doneItems,
  statesStatus,
  heldRows,
  missingItems,
  proofs,
  size,
  goal,
  risk,
  doneLines,
  repositories,
  startsAfter,
  ready
};
