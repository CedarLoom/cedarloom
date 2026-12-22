import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hookFreeGit } from "../core/git.mjs";
import { checkStates } from "../core/merge.mjs";
import { BRANCH } from "../core/policy.mjs";
import { withoutBots } from "./watch.mjs";
import { REPOSITORY_PROVIDERS } from "../providers/tracker/contract.mjs";
const STACK_CAP = 3;
const stacksOn = (cfg) => cfg.stacks && REPOSITORY_PROVIDERS[cfg.providers.repository]?.support.stacks === void 0;
function below(prs, pr, def) {
  const chain = [];
  for (let at = pr; at.baseRefName !== def; ) {
    const lower = prs.find((p) => p.headRefName === at.baseRefName && !p.isCrossRepository);
    if (!lower || lower === pr || chain.includes(lower)) return null;
    chain.unshift(lower);
    at = lower;
  }
  return chain;
}
function lowerOf({ repo, blockers, after }, closing) {
  const here = (ref) => {
    const [, name, n] = /^(.+)#(\d+)$/.exec(ref) ?? [];
    return name?.toLowerCase() === repo.toLowerCase() ? Number(n) : null;
  };
  const alone = !after.times.length && !after.bad.length;
  if (blockers.length === 1 && alone && !after.pulls.length) {
    const n = here(blockers[0]);
    return n === null ? null : closing(n);
  }
  if (!blockers.length && alone && after.pulls.length === 1) return here(after.pulls[0]);
  return null;
}
function stackOn(prs, lower, { def, needsHuman, owned, occupied, bots }) {
  const p = prs.find((x) => x.number === lower);
  if (!p || p.isDraft || p.isCrossRepository || !owned(lower) || occupied.has(lower) || p.labels.some((l) => l.name.toLowerCase() === needsHuman.toLowerCase())) return null;
  if (prs.some((x) => x.baseRefName === p.headRefName)) return null;
  const chain = below(prs, p, def);
  if (!chain || chain.length + 2 > STACK_CAP) return null;
  const states = checkStates(withoutBots(p.checks, () => bots, () => p.checks).checks);
  return states.length && states.every((s) => s.state === "green") ? { base: p.headRefName, parent: p.number } : null;
}
const COMMIT = /^[0-9a-f]{40,64}$/;
function isAncestor(git, a, b) {
  try {
    git("merge-base", "--is-ancestor", a, b);
    return true;
  } catch (e) {
    if (e.status === 1) return false;
    throw e;
  }
}
const isKnownAncestor = (git, a, b) => {
  try {
    return isAncestor(git, a, b);
  } catch (e) {
    if (e.status === 128) return false;
    throw e;
  }
};
function restackOnto(git, head, lower, tip, seen) {
  const from = [lower.head, ...seen].find((h) => isKnownAncestor(git, h, head));
  if (lower.state === "OPEN") return isAncestor(git, lower.head, head) ? null : { onto: lower.head, ...from === void 0 ? {} : { from } };
  if (lower.state === "MERGED") return !isAncestor(git, lower.head, tip) && from !== void 0 ? { onto: tip, from } : null;
  throw new Error(`the part below it, #${lower.number}, closed without merging`);
}
function restack(clone, { branch, head, onto, from, sign }, fence, git = hookFreeGit(clone)) {
  if (!BRANCH.test(branch) || ![head, onto, from ?? head].every((c) => COMMIT.test(c))) throw new Error("a branch has no plain name, or a commit no full id");
  const dir = mkdtempSync(join(tmpdir(), "cedarloom-restack-"));
  try {
    git("worktree", "add", "--quiet", "--detach", dir, head);
    const own = hookFreeGit(dir);
    try {
      own("rebase", "--quiet", "--no-fork-point", ...sign ? ["-S"] : [], ...from !== void 0 && isAncestor(own, from, head) ? ["--onto", onto, from] : [onto]);
    } catch (e) {
      const files = own("diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean);
      if (!files.length) throw e;
      own("rebase", "--abort");
      return files;
    }
    const tip = own("rev-parse", "--verify", "HEAD^{commit}").trim();
    fence();
    own("push", "--quiet", `--force-with-lease=refs/heads/${branch}:${head}`, "origin", `${tip}:refs/heads/${branch}`);
    return tip;
  } finally {
    try {
      git("worktree", "remove", "--force", dir);
    } catch {
    }
    rmSync(dir, { recursive: true, force: true });
  }
}
function restackTo(clone, { branch, head, def, lower, seen, sign }, fence, git = hookFreeGit(clone)) {
  if (!BRANCH.test(def) || !BRANCH.test(branch) || ![head, lower.head, ...seen].every((c) => COMMIT.test(c))) throw new Error("a branch has no plain name, or a commit no full id");
  git("fetch", "--quiet", "origin", `+refs/heads/${def}:refs/remotes/origin/${def}`, `+refs/heads/${branch}:refs/remotes/origin/${branch}`, `refs/pull/${lower.number}/head`);
  const tip = git("rev-parse", "--verify", `refs/remotes/origin/${def}^{commit}`).trim();
  if (git("rev-parse", "--verify", `refs/remotes/origin/${branch}^{commit}`).trim() !== head) throw new Error(`branch ${branch} is not at ${head}`);
  const onto = restackOnto(git, head, lower, tip, seen);
  return onto ? restack(clone, { branch, head, ...onto, sign: sign() }, fence, git) : null;
}
export {
  below,
  lowerOf,
  restack,
  restackOnto,
  restackTo,
  stackOn,
  stacksOn
};
