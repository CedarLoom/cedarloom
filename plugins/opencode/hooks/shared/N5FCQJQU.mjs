import {
  FILLED,
  fold,
  held,
  ownerOnlyLabel,
  riskLabel,
  sessionRisks
} from "./3XUH3ZMT.mjs";

// node_modules/@cedarloom/config/src/guard-calls.mjs
function positionals(args, values) {
  const words = [];
  const help = /* @__PURE__ */ new Set();
  let options = true;
  let before = "";
  let first = -1;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a === "--") options = false;
    if (options && (a === "-h" || a === "--help") && !/^[-@]|[$`{*?[<>]/.test(before)) help.add(a);
    if (options && a.startsWith("--help=")) help.add("--help=");
    before = a;
    if (values ? /^(-[^-=]|--[^=]+)$/.test(a) : a === "-R" || a === "--repo") before = args[++i] ?? "";
    else if (a && !a.startsWith("-")) {
      if (first < 0) first = i;
      words.push(a);
    }
  }
  return { words, help: help.has("--help=") ? /* @__PURE__ */ new Set() : help, rest: args.filter((_, k) => k !== first) };
}
var token = (flag) => flag === "--show-token" || /^-[a-z]+$/.test(flag) && flag.includes("t");
function optionValues(args, short, long, bools = "") {
  const out = [];
  const bundled = short ? new RegExp(`^-[${bools}]*${short}`) : null;
  const take = (i) => {
    const next = args[i + 1] ?? "";
    out.push(next);
    return next.startsWith("-") ? i : i + 1;
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    const at = a.startsWith("--") ? null : bundled?.exec(a);
    if (a === `--${long}`) i = take(i);
    else if (a.startsWith(`--${long}=`)) out.push(a.slice(long.length + 3));
    else if (at) {
      if (at[0].length === a.length) i = take(i);
      else out.push(a.slice(at[0].length).replace(/^=/, ""));
    }
  }
  return out;
}
var owners = null;
var ownerLabels = (names) => {
  owners = names;
};
var ownersRead = () => owners !== null;
var filledLabel = (value) => /[$`]/.test(value);
var labelIn = (values, which) => values.some((v) => fold(v).split(",").some((name) => {
  const n = name.trim();
  return filledLabel(n) || (owners === null ? n.replaceAll(FILLED, "").trim() !== "" : which(owners, n));
}));
var ownerLabel = (values) => labelIn(values.map((v) => v.replaceAll(FILLED, "")), ownerOnlyLabel);
var readyLabel = (values) => labelIn(values, ({ ready }, label) => ready.includes(label));
var risksNamed = (words) => {
  const names = new Set(words.flatMap((w) => fold(w).split(/[;,="'[\]]/).map((name) => name.trim())));
  return owners === null ? [] : sessionRisks(owners).filter((label) => names.has(label));
};
var riskLabelIn = (values) => values.some((v) => fold(v).split(",").some((name) => {
  const n = name.trim();
  return /[$`]/.test(n) || n.includes(FILLED) || (owners === null ? n !== "" : riskLabel(owners, n));
}));
var holdsOwnerLabel = (text) => {
  if (owners === null) return true;
  const lower = fold(text);
  const risks = sessionRisks(owners);
  return [...owners.removalOk, ...owners.planAccepted, ...owners.uncapped, ...owners.hooksOk, ...[...owners.model, ...owners.effort, ...owners.vendor].map((p) => `${p}:`)].some((name) => lower.includes(name)) || owners.risk.some((p) => lower.split(`${p}:`).slice(1).some((after) => !risks.some((label) => `${p}:${after}`.startsWith(label))));
};
var decode = (part) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};
function unescape(text) {
  for (let last = ""; last !== text; ) {
    last = text;
    text = text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/\\u\{([0-9a-fA-F]+)\}/g, (all, hex) => {
      const code = parseInt(hex, 16);
      return code <= 1114111 ? String.fromCodePoint(code) : all;
    }).replace(/\\\//g, "/");
  }
  return text;
}
var QUICK = /(?:^|\n|\r|\\n|\\r)[ \t]*\/([A-Za-z_]+)([^\n\r]*)/g;
var QUOTED = /(?:^|\n|\r|\\n|\\r|")[ \t]*\/([A-Za-z_]+)([^\n\r"\\]*)/g;
var QUICK_MERGE = /* @__PURE__ */ new Set(["merge", "approve", "unapprove"]);
var QUICK_RELEASE = /* @__PURE__ */ new Set(["tag"]);
var QUICK_DISPATCH = /* @__PURE__ */ new Set(["run_pipeline"]);
var QUICK_REMOVAL = /* @__PURE__ */ new Set(["duplicate", "move", "promote", "promote_to", "promote_to_incident", "status", "type"]);
var QUICK_LABEL = /* @__PURE__ */ new Set(["label", "labels", "relabel", "board_move"]);
var QUICK_UNLABEL = /* @__PURE__ */ new Set(["unlabel", "remove_label"]);
var QUICK_NAMES = /"([^"]*)"|([^\s,()~"]+)/g;
function quickCategory(text, allow, quoted = false) {
  for (const [, raw = "", args = ""] of text.matchAll(quoted ? QUOTED : QUICK)) {
    const name = raw.toLowerCase();
    if ((QUICK_MERGE.has(name) || name === "submit_review" && /\bapprove\b/i.test(args)) && held("gitlab-merge")) return "gitlab-merge";
    if (QUICK_RELEASE.has(name) && held("gitlab-release")) return "gitlab-release";
    if (QUICK_DISPATCH.has(name) && held("gitlab-dispatch")) return "gitlab-dispatch";
    if (!allow && QUICK_REMOVAL.has(name) && held("gitlab-removal")) return "gitlab-removal";
    if (name === "copy_metadata" && held("gitlab-owner-label")) return "gitlab-owner-label";
    const unlabel = QUICK_UNLABEL.has(name);
    if (!QUICK_LABEL.has(name) && !unlabel || !held("gitlab-owner-label")) continue;
    if (quoted || filled(args) || name === "relabel" || name === "board_move") return "gitlab-owner-label";
    const names = [...args.matchAll(QUICK_NAMES)].map(([, quoted2, bare]) => quoted2 ?? bare ?? "");
    if (names.some((n) => /^\d+$/.test(n)) || (unlabel ? !names.length || riskLabelIn(names) : ownerLabel(names))) return "gitlab-owner-label";
  }
  return null;
}
var filled = (value) => /[$`]/.test(value) || value.includes(FILLED);

export {
  positionals,
  token,
  optionValues,
  ownerLabels,
  ownersRead,
  filledLabel,
  ownerLabel,
  readyLabel,
  risksNamed,
  riskLabelIn,
  holdsOwnerLabel,
  decode,
  unescape,
  quickCategory,
  filled
};
