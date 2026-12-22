import { agent, AGENTS } from "../agent/contract.mjs";
const signedIn = {
  name: "signed-in",
  agents: AGENTS,
  read: (agentName, now) => agent(agentName).readUsage(now)
};
export {
  signedIn
};
