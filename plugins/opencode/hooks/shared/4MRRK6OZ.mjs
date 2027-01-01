// node_modules/@cedarloom/shared/src/repository.mjs
var sameRepo = (a, b) => a?.toLowerCase() === b?.toLowerCase();

// node_modules/@cedarloom/contracts/src/tracker-rules.mjs
var BRANCH_RULE_NAMES = ["signedCommits", "linearHistory", "mergeMethods", "requiredChecks", "upToDate", "approvals", "codeOwners", "lastPushApproval", "resolvedThreads", "requiredReviewers", "commitPattern", "branchPattern", "pathLimits"];
var either = (a, b) => a || b;
var least = (a, b) => a === null ? b : b === null ? a : Math.min(a, b);
var union = (a, b) => [...new Map([...a, ...b].map((item) => [JSON.stringify(item), item])).values()];
var JOIN = {
  signedCommits: either,
  linearHistory: either,
  upToDate: either,
  codeOwners: either,
  lastPushApproval: either,
  resolvedThreads: either,
  mergeMethods: (a, b) => a === null ? b : b === null ? a : a.filter((m) => b.includes(m)),
  approvals: Math.max,
  requiredChecks: union,
  requiredReviewers: union,
  commitPattern: union,
  branchPattern: union,
  pathLimits: (a, b) => ({ paths: union(a.paths, b.paths), extensions: union(a.extensions, b.extensions), maxPathLength: least(a.maxPathLength, b.maxPathLength), maxFileSize: least(a.maxFileSize, b.maxFileSize) })
};
var joinedAt = (name, a, b) => {
  const x = a[name], y = b[name];
  return x === void 0 && y === void 0 ? {} : { [name]: x === void 0 ? y : y === void 0 ? x : JOIN[name](x, y) };
};
var joined = (a, b) => Object.assign({}, ...BRANCH_RULE_NAMES.map((name) => joinedAt(name, a, b)));
var SPACES = "\\t\\n\\f\\r\\x20";
function rulePattern(pattern) {
  const flags = /^\(\?([ims]+)\)/.exec(pattern)?.[1] ?? "";
  const body = pattern.slice(flags ? flags.length + 3 : 0);
  if (/\(\?[a-zA-Z-]+:/.test(body)) return null;
  let open = -1, differs = false;
  const source = body.replace(/\\[^]|[^]/g, (t, at) => {
    if (/^\\[!-/:-@[-`{-~]$/.test(t)) return `\\x${t.charCodeAt(1).toString(16)}`;
    if (open >= 0) {
      if (t === "]") {
        if (at === open + 1 || at === open + 2 && body[open + 1] === "^") differs = true;
        open = -1;
      }
      if (t !== "\\s" && t !== "\\S") return t;
      if (t === "\\S" || body[at - 1] === "-" || body[at + 2] === "-") differs = true;
      return SPACES;
    }
    switch (t) {
      case "[":
        open = at;
        return t;
      case "\\s":
        return `[${SPACES}]`;
      case "\\S":
        return `[^${SPACES}]`;
      case ".":
        return flags.includes("s") ? "[^]" : "[^\\n]";
      case "^":
        return flags.includes("m") ? "(?<![^\\n])" : t;
      case "$":
        return flags.includes("m") ? "(?![^\\n])" : t;
      default:
        return t;
    }
  });
  if (differs) return null;
  try {
    return new RegExp(source, flags.includes("i") ? "iu" : "u");
  } catch {
    return null;
  }
}
var NO_BRANCH_YET = "classic branch protection of a branch the host does not have yet";
function ownPath(change, root) {
  if (!(change.path === root || change.path.startsWith(`${root}/`)) || /[\0\r\n?#]|(?:^|\/)\.\.?(?:\/|$)/.test(change.path)) throw new Error(`refused: ${change.path} is not a path of ${root}`);
  return change.path;
}
var tagPattern = (tag) => /\d/.test(tag) ? tag.replace(/\d+/g, "*") : null;

export {
  sameRepo,
  BRANCH_RULE_NAMES,
  joined,
  rulePattern,
  NO_BRANCH_YET,
  ownPath,
  tagPattern
};
