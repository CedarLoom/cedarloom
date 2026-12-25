import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { text as read } from "node:stream/consumers";
const { hook_event_name: event, cwd, source } = JSON.parse(await read(process.stdin));
const subagent = event === "SubagentStart";
await import("@cedarloom/shared/compile-cache").catch(() => {
});
const SUBAGENT_RULES = /^(?:# .*|[456]\. .*)$/gm;
const { hookConfig, RULES } = await import("@cedarloom/config/hook-config");
const loaded = await hookConfig("working rules");
const brief = [];
if (source === "compact" && process.env["CEDARLOOM_WORKER"]) {
  const { BRIEF } = await import("@cedarloom/providers/session/worker-files");
  if (existsSync(join(process.env["CLAUDE_PROJECT_DIR"] || cwd || ".", BRIEF))) brief.push(`Your context was compacted. Before anything else, read \`${BRIEF}\` in your worktree again: it holds your whole task and the text of the skill to follow. Then go on where you were.`);
}
const say = (context2, warnings2) => process.stdout.write(JSON.stringify({ ...warnings2.length ? { systemMessage: warnings2.join("\n") } : {}, ...context2.length ? { hookSpecificOutput: { hookEventName: event, additionalContext: context2.join("\n") } } : {} }));
if (!("warning" in loaded) && !loaded.settings.features.rules) {
  if (brief.length) say(brief, []);
  process.exit(0);
}
const warnings = "warning" in loaded && !subagent ? [loaded.warning] : [];
const context = [...brief];
try {
  const rules = readFileSync(RULES, "utf8");
  context.push(subagent ? (rules.match(SUBAGENT_RULES) ?? []).join("\n") : rules);
} catch (error) {
  const warning = `cedarloom: cannot read ${RULES} (${error.code ?? error.message}), the working rules were not added`;
  process.stderr.write(`${warning}
`);
  warnings.push(warning);
}
if (loaded.notice && !subagent) context.push(loaded.notice);
const { config } = loaded;
if (config && !subagent) {
  const layers = [
    { layer: config.organizationRules(), heading: config.ORGANIZATION_HEADING, what: "organization rules file (rules.extra)", key: "rules.extra" },
    { layer: config.localRules(() => config.originRepo(cwd || ".")), heading: config.LOCAL_HEADING, what: "local rules file of this repository (rules.extra of its repos section)", key: "rules.extra of this repository's repos section" }
  ];
  for (const { layer, heading, what, key } of layers) {
    if (layer && "error" in layer) {
      const warning = `cedarloom: the ${what} was not added: ${layer.error}`;
      process.stderr.write(`${warning}
`);
      warnings.push(warning);
      context.push(`CedarLoom: this machine's ${what} could not be added; the hook's warning names the error. Do no work in this session: tell the user to fix ${key} in the user config, and end.`);
    } else if (layer) context.push(`${heading}${layer.text}`);
  }
}
say(context, warnings);
