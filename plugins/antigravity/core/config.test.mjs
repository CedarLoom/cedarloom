import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listedModels, resolveConfig } from "./config.mjs";
function writeUserConfig(root, doc) {
  const configHome = join(root, "config");
  mkdirSync(join(configHome, "cedarloom"), { recursive: true });
  writeFileSync(join(configHome, "cedarloom", "cedarloom.json"), JSON.stringify(doc, null, 2));
  return { HOME: join(root, "home"), XDG_CONFIG_HOME: configHome };
}
void test("an empty, failed or timed-out agent model listing is treated as unknown and never reports a model as missing", (t) => {
  const root = mkdtempSync(join(tmpdir(), "cedarloom-model-list-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const baseEnv = writeUserConfig(root, {
    agents: ["claude", "antigravity"],
    models: { build: [{ agent: "antigravity", model: "gemini-4-neon-high" }] }
  });
  const emptyMapRes = resolveConfig({
    project: null,
    env: baseEnv,
    listAgents: true,
    lists: /* @__PURE__ */ new Map([["antigravity", []]])
  });
  assert.equal(emptyMapRes.models.build.candidates[0]?.model, "gemini-4-neon-high");
  const emptyBin = join(root, "bin-empty");
  mkdirSync(emptyBin, { recursive: true });
  writeFileSync(join(emptyBin, "agy"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(emptyBin, "agy"), 493);
  assert.equal(listedModels("antigravity", { ...baseEnv, PATH: emptyBin }), void 0);
  assert.equal(
    resolveConfig({ project: null, env: { ...baseEnv, PATH: emptyBin }, listAgents: true }).models.build.candidates[0]?.model,
    "gemini-4-neon-high"
  );
  const failBin = join(root, "bin-fail");
  mkdirSync(failBin, { recursive: true });
  writeFileSync(join(failBin, "agy"), '#!/bin/sh\necho "transient error" >&2\nexit 1\n');
  chmodSync(join(failBin, "agy"), 493);
  assert.equal(listedModels("antigravity", { ...baseEnv, PATH: failBin }), void 0);
  assert.equal(
    resolveConfig({ project: null, env: { ...baseEnv, PATH: failBin }, listAgents: true }).models.build.candidates[0]?.model,
    "gemini-4-neon-high"
  );
  assert.throws(
    () => resolveConfig({
      project: null,
      env: baseEnv,
      listAgents: true,
      lists: /* @__PURE__ */ new Map([["antigravity", ["gemini-other-high"]]])
    }),
    /Antigravity lists no model gemini-4-neon-high/
  );
});
