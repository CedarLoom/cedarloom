import { agentPost, byAgent } from "./thread.mjs";
const OWNER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CLAIM = /^CedarLoom claim by `([^`\n]+)` at (\S+)\.$/m;
const claimComment = (owner, at) => agentPost(`CedarLoom claim by \`${owner}\` at ${at.toISOString()}.`);
const releaseComment = (owner) => agentPost(`CedarLoom released the claim of \`${owner}\`.`);
const staleComment = (hours, session, ref) => agentPost(`CedarLoom released this issue: it had \`${session}\` with no CedarLoom worker or flow run on it and no heartbeat for ${hours} hours, so the worker that set the label is taken as gone. To hold it again, run \`cedarloom claim ${ref} --owner <name>\` at least every ${hours} hours.`);
const TRUSTED = ["OWNER", "MEMBER", "COLLABORATOR"];
function claimOf(posts, labelled) {
  for (const p of posts.toReversed()) {
    if (Date.parse(p.at) < Date.parse(labelled)) return null;
    const owner = TRUSTED.includes(p.association) && byAgent(p.body) ? CLAIM.exec(p.body)?.[1] : void 0;
    if (owner !== void 0) return { owner, at: p.at };
  }
  return null;
}
function staleClaim(c) {
  const times = [c.labelled, c.beat].map((t) => Date.parse(t ?? "")).filter(Number.isFinite);
  return !c.tracked && times.length > 0 && c.now - Math.max(...times) >= c.hours * 60 * 6e4;
}
export {
  OWNER,
  claimComment,
  claimOf,
  releaseComment,
  staleClaim,
  staleComment
};
