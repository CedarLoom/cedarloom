import { events, isEdit } from "./transcript.mjs";
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|specs?)\/|(?:^|\/)test_[^/]*$|[._-](?:test|spec)\.[^/]+$/i;
function untouched(transcripts) {
  const touched = events(transcripts).some((e) => e.kind === "call" && isEdit(e) && TEST_FILE.test(String(e.input["file_path"] ?? e.input["notebook_path"] ?? "")));
  return touched ? null : { label: "justified", score: 1, reason: "The run edited no test file, so it added no test." };
}
export {
  untouched
};
