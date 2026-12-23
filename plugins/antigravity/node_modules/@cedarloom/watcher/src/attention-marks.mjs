const ENTRY_ID = /^[a-z][a-z-]*(?::[\x21-\x7E]{1,200})?$/;
const STATES = ["seen", "resolved"];
const KEPT_MS = 90 * 24 * 36e5;
function marked(list, verb, ids, at) {
  if (verb === "resolve" && ids.some((id) => /^proposal(?::|$)/.test(id))) throw new Error("a proposal resolves by cedarloom proposals file or dismiss");
  const unmarked = verb === "restore" ? ids.filter((id) => !list.some((m) => m.id === id)) : [];
  if (unmarked.length) throw new Error(`not marked: ${unmarked.join(", ")}`);
  const since = Date.parse(at) - KEPT_MS;
  const rest = list.filter((m) => !ids.includes(m.id) && Date.parse(m.at) > since);
  return verb === "restore" ? rest : [...rest, ...ids.map((id) => ({ id, state: verb === "seen" ? "seen" : "resolved", at }))];
}
const isMarks = (value) => Array.isArray(value) && value.every((m) => typeof m === "object" && m !== null && typeof m.id === "string" && ENTRY_ID.test(m.id) && STATES.includes(m.state) && typeof m.at === "string" && !Number.isNaN(Date.parse(m.at)) && new Date(m.at).toISOString() === m.at);
export {
  ENTRY_ID,
  isMarks,
  marked
};
