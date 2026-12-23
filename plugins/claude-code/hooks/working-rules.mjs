import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { text as read } from "node:stream/consumers";
import { parseArgs } from "node:util";
const { hook_event_name: event, agent_type: agent, cwd } = JSON.parse(await read(process.stdin));
const subagent = event === "SubagentStart";
const { values: { agent: named } } = parseArgs({ args: process.argv.slice(2), options: { agent: { type: "string" } }, strict: false });
await import("@cedarloom/shared/compile-cache").catch(() => {
});
const { DEFAULT_AGENT, HOSTS } = await import("@cedarloom/hosts/registry");
const host = HOSTS[typeof named === "string" ? named : DEFAULT_AGENT];
if (subagent && String(agent).startsWith(basename(host.agents.file("")).startsWith("cedarloom-") ? "cedarloom-" : "cedarloom:")) process.exit(0);
const SUBAGENT_SECTIONS = ["Safe by default", "Claims carry evidence"];
function styleSelected() {
  const project = join(process.env["CLAUDE_PROJECT_DIR"] || cwd || process.cwd(), ".claude");
  let style;
  for (const file2 of [join(host.stateFolder(process.env), "settings.json"), join(project, "settings.json"), join(project, "settings.local.json")]) {
    try {
      style = JSON.parse(readFileSync(file2, "utf8")).outputStyle ?? style;
    } catch {
    }
  }
  return style === "cedarloom:CedarLoom";
}
const { hookConfig, RULES, STYLE, styleBody, withSharedRiskClasses } = await import("@cedarloom/config/hook-config");
const loaded = await hookConfig("working rules");
if (!("warning" in loaded) && !loaded.settings.features.rules) process.exit(0);
const warnings = "warning" in loaded && !subagent ? [loaded.warning] : [];
const context = [];
let file = RULES;
try {
  const rules = readFileSync(RULES, "utf8");
  let text = subagent ? rules : withSharedRiskClasses(rules);
  if (subagent) {
    const sections = rules.split(/^(?=## )/m).filter((s) => SUBAGENT_SECTIONS.some((name) => s.startsWith(`## ${name}
`)));
    if (sections.length !== SUBAGENT_SECTIONS.length) throw new Error(`no sections ${SUBAGENT_SECTIONS.join(" and ")}`);
    text = sections.map((s) => s.trimEnd()).join("\n\n");
  }
  file = STYLE;
  const style = subagent || host.style === "file" || host.style === "setting" && styleSelected() ? [] : [styleBody()];
  context.push(text, ...style);
} catch (error) {
  const warning = `cedarloom: cannot read ${file} (${error.code ?? error.message}), the working rules were not added`;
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
process.stdout.write(JSON.stringify({ ...warnings.length ? { systemMessage: warnings.join("\n") } : {}, ...context.length ? { hookSpecificOutput: { hookEventName: event, additionalContext: context.join("\n") } } : {} }));
