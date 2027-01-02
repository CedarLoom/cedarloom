const pad = (n) => String(n).padStart(2, "0");
function clock(at, now) {
  const a = new Date(at);
  const time = `${pad(a.getHours())}:${pad(a.getMinutes())}`;
  return a.toDateString() === new Date(now).toDateString() ? time : `${a.getFullYear()}-${pad(a.getMonth() + 1)}-${pad(a.getDate())} ${time}`;
}
const RULE = "ask nothing: no question tool, no plan mode and no chat-text interviews (rounds of questions in plain text, as a grilling skill asks them). Put the open questions with your recommendations where the task brief sends them, else into one issue per question in the issue tracker the project names, labelled with its decision label (labels.decision, cl:needs-decision by default) so the question queue lists it, else the report; an issue holds What, the options with their effect, Why now, Recommended with its reason and confidence, If nobody answers and the task it holds; take each recommendation that is safe and reversible (an item without one waits), and go on.";
const WORKER_RULE = "ask nothing: no question tool and no plan mode. A question goes where your brief says, else in the summary of your result.";
const rule = (env) => env["CEDARLOOM_WORKER"] ? WORKER_RULE : RULE;
const away = (until, now, env) => `Away ${until === Infinity ? "until off" : `until ${clock(until, now)}`}: ${rule(env)} Only the user comes back, with the away command and off.`;
const alone = (why, env) => `Nobody answers in this session (${why}): ${rule(env)}`;
const everyone = (by) => `Every session on this machine is away${by ? ` (set in ${JSON.stringify(by)})` : ""}; the away command with off, typed in an interactive session, ends that machine-wide away.`;
const HERE = "Here: the user answers terminal questions (the question tool and plan mode). The away command with a span has every session on this machine work alone.";
const FORMS = "the away command alone (until off), 30 or 30m (minutes), 2h, until 07:30 (local time), or off";
function awayUntil(args, now) {
  const a = args.trim().toLowerCase();
  if (a === "off") return null;
  if (a === "") return Infinity;
  const span = /^(\d{1,4}) ?(m|h)?$/.exec(a);
  if (span) return Number(span[1]) === 0 ? void 0 : now + Number(span[1]) * (span[2] === "h" ? 36e5 : 6e4);
  const at = /^until ([01]?\d|2[0-3]):([0-5]\d)$/.exec(a);
  if (!at) return void 0;
  const end = new Date(now);
  end.setHours(Number(at[1]), Number(at[2]), 0, 0);
  if (end.getTime() <= now) end.setDate(end.getDate() + 1);
  return end.getTime();
}
const returnLine = (since, queue) => `Return: ${queue ? `the away span of every session ended; before this prompt, follow ${queue}, the away skill's question queue` : "run the question queue"}, every queued question in one message; away since ${since ?? "an unknown time"}.`;
export {
  FORMS,
  HERE,
  alone,
  away,
  awayUntil,
  everyone,
  returnLine
};
