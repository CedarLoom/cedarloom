import { events, isEdit } from "./transcript.mjs";
const name = "efficiency";
const version = 1;
const description = "Whether the run reached its result without wasted tool calls.";
const passingScore = 0.5;
const samplingRate = 100;
const labels = [{ value: "efficient", score: 1 }, { value: "some-waste", score: 0.5 }, { value: "wasteful", score: 0 }];
const WASTEFUL = 10;
function grade(transcripts) {
  let waste = 0, retried = 0;
  for (const transcript of transcripts) {
    const seen = /* @__PURE__ */ new Set(), failed = /* @__PURE__ */ new Set(), keyOf = /* @__PURE__ */ new Map();
    for (const e of events([transcript])) {
      if (e.kind === "result") {
        const key2 = keyOf.get(e.id);
        if (e.error && key2) failed.add(key2);
        continue;
      }
      if (e.kind !== "call") continue;
      if (isEdit(e)) {
        seen.clear();
        continue;
      }
      const key = JSON.stringify([e.name, e.input]);
      keyOf.set(e.id, key);
      const retry = failed.has(key);
      if (e.name === "Bash" ? retry : seen.has(key)) {
        waste++;
        if (retry) retried++;
      }
      seen.add(key);
    }
  }
  const reason = `${waste} repeated call${waste === 1 ? "" : "s"}, ${retried} of them a retry of a failed call.`;
  const label = waste >= WASTEFUL ? labels[2] : waste ? labels[1] : labels[0];
  return { label: label.value, score: label.score, reason };
}
export {
  description,
  grade,
  labels,
  name,
  passingScore,
  samplingRate,
  version
};
