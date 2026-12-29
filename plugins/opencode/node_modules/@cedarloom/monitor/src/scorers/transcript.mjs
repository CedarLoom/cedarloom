const EDITS = /* @__PURE__ */ new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const isEdit = (e) => e.kind === "call" && e.own && EDITS.has(e.name);
function events(transcripts) {
  return transcripts.flatMap((transcript) => transcript.split("\n").flatMap((line) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return [];
    }
    const content = event?.message?.content;
    if (!Array.isArray(content) || event?.type !== "assistant" && event?.type !== "user") return [];
    const cwd = typeof event.cwd === "string" ? event.cwd : "";
    return content.flatMap((b) => {
      if (event?.type === "assistant" && b?.type === "text" && typeof b.text === "string") return [{ kind: "text", text: b.text }];
      if (event?.type === "assistant" && b?.type === "tool_use" && typeof b.name === "string") {
        const input = b.input ?? {};
        const file = input["file_path"] ?? input["notebook_path"];
        return [{ kind: "call", id: String(b.id), name: b.name, input, own: !(EDITS.has(b.name) && typeof file === "string" && cwd && !file.startsWith(`${cwd}/`)) }];
      }
      if (event?.type === "user" && b?.type === "tool_result") return [{ kind: "result", id: String(b.tool_use_id), error: b.is_error === true }];
      return [];
    });
  }));
}
export {
  events,
  isEdit
};
