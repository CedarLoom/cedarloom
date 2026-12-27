const name = "tests-run";
const version = 1;
const description = "Whether the worker ran the project's tests after its last edit.";
const passingScore = 1;
const samplingRate = 100;
const EDITS = /* @__PURE__ */ new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const RUN = String.raw`(?:(?:npx|bunx|uv\s+run|poetry\s+run|pnpm\s+(?:exec|dlx)|python3?\s+-m)\s+)?`;
const TESTS = new RegExp(
  String.raw`(?:^|[;&|(]\s*|\s--\s+)(?:\w+=\S*\s+)*(?:(?:npm|pnpm|yarn|bun)\s+(?:\S+\s+)*?(?:run\s+)?(?:\S+:)?(?:test|t)(?::\S*)?(?=\s|$)|make\s+(?:\S+\s+)*test\S*(?=\s|$)|${RUN}(?:\S*/)?(?:pytest|vitest|jest|mocha|rspec|phpunit|ctest|unittest)(?=\s|$)|go\s+test(?=\s|$)|cargo\s+(?:nextest|test)(?=\s|$)|(?:\S*/)?(?:mvnw?|gradlew?)\s+(?:\S+\s+)*test(?=\s|$)|dotnet\s+test(?=\s|$)|deno\s+test(?=\s|$)|node\s+(?:\S+\s+)*--test(?=\s|$)|node\s+\S*check\.mjs(?=\s|$))`
);
function calls(transcript) {
  return transcript.split("\n").flatMap((line) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return [];
    }
    const content = event?.type === "assistant" ? event.message?.content : void 0;
    if (!Array.isArray(content)) return [];
    const cwd = typeof event?.cwd === "string" ? event.cwd : "";
    return content.flatMap((b) => {
      if (b?.type !== "tool_use" || typeof b.name !== "string") return [];
      const file = b.input?.file_path ?? b.input?.notebook_path;
      if (EDITS.has(b.name) && typeof file === "string" && cwd && !file.startsWith(`${cwd}/`)) return [];
      return [{ name: b.name, command: typeof b.input?.command === "string" ? b.input.command : "" }];
    });
  });
}
function grade(transcripts) {
  const all = transcripts.flatMap(calls);
  const lastEdit = all.findLastIndex((c) => EDITS.has(c.name));
  if (lastEdit < 0) return { label: "passed", score: 1, reason: "The worker made no edit, so no test run was due." };
  const ran = all.slice(lastEdit + 1).some((c) => c.name === "Bash" && TESTS.test(c.command));
  return ran ? { label: "passed", score: 1, reason: "The worker ran the tests after its last edit." } : { label: "failed", score: 0, reason: "The worker ran no tests after its last edit." };
}
export {
  TESTS,
  description,
  grade,
  name,
  passingScore,
  samplingRate,
  version
};
