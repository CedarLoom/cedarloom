import { ownImages } from "./images.mjs";
const AGENT_LINE = "<!-- cedarloom: agent -->";
const agentPost = (text) => `${ownImages(text).text.trimEnd()}

${AGENT_LINE}`;
const byAgent = (body) => (body ?? "").split(/\r?\n/).some((line) => line.trim() === AGENT_LINE);
export {
  AGENT_LINE,
  agentPost,
  byAgent
};
