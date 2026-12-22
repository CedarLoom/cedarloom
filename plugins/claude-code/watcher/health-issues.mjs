import { agentPost, byAgent } from "../core/thread.mjs";
import { healthSlug } from "../core/health-check.mjs";
import { publicProblem } from "./plan.mjs";
const healthTitle = (check) => `health: ${check.id}`;
const healthBody = (c) => agentPost([
  `The health check \`${c.id}\` of the ${c.area} area is ${c.status}.`,
  "",
  `- Value: ${c.value ?? "not read"}`,
  `- Threshold: ${c.threshold ?? "none"}`,
  `- Since: ${c.since}`,
  `- Fix: ${c.fix ?? "none"}`,
  `- Look further: \`${c.command}\``,
  `- Mishap cause: ${healthSlug(c.id)}`
].join("\n"));
function healthIssues({ checks, issues, hidden }) {
  const out = { create: [], edit: [], skipped: [] };
  for (const c of checks) {
    if (c.status !== "warn" && c.status !== "fail" || c.fix === null) continue;
    const title = healthTitle(c);
    const body = healthBody(c);
    const problem = publicProblem(`${title}
${body}`, hidden);
    if (problem) {
      out.skipped.push({ id: c.id, why: problem });
      continue;
    }
    const mine = issues.filter((i) => i.title === title && byAgent(i.body));
    const open = mine.find((i) => i.closedAt === null);
    if (open) {
      if (open.body.split("\n")[0] !== body.split("\n")[0]) out.edit.push({ number: open.number, body });
      continue;
    }
    if (!mine.some((i) => i.closedAt !== null && Date.parse(i.closedAt) >= Date.parse(c.since))) out.create.push({ title, body });
  }
  return out;
}
export {
  healthIssues
};
