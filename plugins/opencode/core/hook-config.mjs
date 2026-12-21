import { readFileSync } from "node:fs";
import { loadRiskClasses } from "./skills.mjs";
const RULES = new URL("../instructions/global.md", import.meta.url);
const STYLE = new URL("../instructions/style.md", import.meta.url);
const styleBody = () => readFileSync(STYLE, "utf8").replace(/^---\n[\s\S]*?\n---\n+/, "");
function withSharedRiskClasses(rules) {
  const shared = loadRiskClasses();
  if (!shared) return rules;
  const trimmed = shared.text.replace(/^# .*\r?\n+/, "").split(/^## Care by class\b/m)[0]?.trim();
  if (!trimmed) return rules;
  const body = trimmed.replace(/^## /gm, "### ");
  return rules.replace(/^## Classify the risk\r?\n[\s\S]*?(?=\r?\n## )/m, () => `## Classify the risk

${body}
`);
}
async function hookConfig(hook, project = ".", env = process.env, quiet = false) {
  let reason;
  let config;
  try {
    config = await import("./config.mjs");
    const settings = config.hookSettings(project, env);
    if (settings.error === void 0) return { config, settings };
    reason = settings.error;
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  const warning = `cedarloom: the ${hook} hook could not load its config: ${reason.split("\n")[0]}`;
  if (!quiet) process.stderr.write(`${warning}
`);
  return { warning, notice: `CedarLoom: the ${hook} hook could not load its config and ran on its defaults; its warning names the error.`, config };
}
export {
  RULES,
  STYLE,
  hookConfig,
  styleBody,
  withSharedRiskClasses
};
