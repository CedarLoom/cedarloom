import { ghRequest, operandsOf, optionValues, pathParts, positionals } from "./github.mjs";
const UNREAD_REF = { repo: null, n: null, created: false, unread: true };
const REPO = /^[\w.-]+\/[\w.-]+$/;
const plainRepo = (values) => values.length === 1 && REPO.test(values[0]) ? values[0].toLowerCase() : null;
const EDIT = { values: ["-R", "--repo", "-b", "--body", "-F", "--body-file", "-m", "--milestone", "-t", "--title", "--add-label", "--remove-label", "--add-assignee", "--remove-assignee", "--add-project", "--remove-project"], bools: ["--remove-milestone"] };
function issueWord(word, repo) {
  const [, n] = /^#?([1-9]\d*)$/.exec(word) ?? [];
  if (n) return { repo, n, created: false, unread: false };
  const [, host, at, number] = /^https:\/\/([^/]+)\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)$/.exec(word) ?? [];
  const gh = (process.env["GH_HOST"] || "github.com").toLowerCase();
  return host && at && number && host.toLowerCase() === gh ? { repo: at.toLowerCase(), n: number, created: false, unread: false } : { repo, n: null, created: false, unread: true };
}
function ghReadyRefs(args) {
  const found = [false, true].flatMap((values) => {
    const { words: [group, sub], rest } = positionals(args, values);
    const repo = plainRepo(optionValues(rest, "R", "repo"));
    if (group === "label") return [{ repo, n: null, created: false, unread: true }];
    if (group === "issue" && sub === "create") return [{ repo, n: null, created: true, unread: false }];
    if (group === "issue" && sub === "edit") {
      const [first, ...issues] = operandsOf(rest, EDIT.values, EDIT.bools) ?? [];
      return first === sub && issues.length ? issues.map((w) => issueWord(w, repo)) : [{ repo, n: null, created: false, unread: true }];
    }
    if (group !== "api") return [];
    const { endpoint, input } = ghRequest(rest);
    const parts = pathParts(endpoint);
    const at = parts[0] === "repos" && REPO.test(`${parts[1]}/${parts[2]}`) ? `${parts[1]}/${parts[2]}` : null;
    if (parts[3] !== "issues") return [{ repo: at, n: null, created: false, unread: true }];
    const n = /^[1-9]\d*$/.test(parts[4] ?? "") ? parts[4] : null;
    return [{ repo: at, n, created: parts.length === 4, unread: parts.length === 4 ? input : n === null }];
  });
  return found.length ? found : [UNREAD_REF];
}
const HASH = /^([\w.-]+\/[\w.-]+)#([1-9]\d*)$/;
const issueRef = (word) => {
  const [, repo, n] = HASH.exec(word ?? "") ?? [];
  return repo && n ? { repo: repo.toLowerCase(), n, created: false, unread: false } : UNREAD_REF;
};
function cedarloomReadyRefs(args) {
  const [group, sub] = args;
  if (group === "ready") return [issueRef(operandsOf(args.slice(1), [], [])?.[0])];
  if (group === "issue" && sub === "edit") {
    const operands = operandsOf(args.slice(2), ["--title", "--body", "--body-file", "--add-label", "--remove-label", "--milestone"], ["--clear-milestone", "--json"]);
    return [operands?.length === 1 ? issueRef(operands[0]) : UNREAD_REF];
  }
  if (group === "issue" && sub === "split") {
    const parent = issueRef(operandsOf(args.slice(2), ["--label"], ["--chain", "--block-parent", "--json"])?.[0]);
    return [{ repo: parent.repo, n: null, created: true, unread: false }];
  }
  return [UNREAD_REF];
}
export {
  UNREAD_REF,
  cedarloomReadyRefs,
  ghReadyRefs,
  issueRef
};
