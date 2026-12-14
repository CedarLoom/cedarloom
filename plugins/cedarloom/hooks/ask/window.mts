// The away state that the away command sets and the mode setting starts a session in, read by the plugin's hook (ask.mts).

const pad = (n: number) => String(n).padStart(2, '0');

// A local time as HH:MM, with its date when that is not today.
function clock(at: number, now: number) {
  const a = new Date(at);
  const time = `${pad(a.getHours())}:${pad(a.getMinutes())}`;
  return a.toDateString() === new Date(now).toDateString() ? time : `${a.getFullYear()}-${pad(a.getMonth() + 1)}-${pad(a.getDate())} ${time}`;
}

// Away without a span lasts until off: an end of Infinity, kept as SESSION in the window file.
export const SESSION = 'session';

const RULE = 'ask nothing: no question tool, no plan mode and no chat-text interviews (rounds of questions in plain text, as a grilling skill asks them); your agent notes say what the hook refuses. Put the open questions with your recommendations where the task brief sends them, else into one issue per task in the issue tracker the project names, else the report; take each recommendation that is safe and reversible (an item without one waits), and go on.';

// The line a session reads while away, and the reason the hook gives when it refuses the question tool or plan mode.
export const away = (until: number, now: number) => `Away ${until === Infinity ? 'until off' : `until ${clock(until, now)}`}: ${RULE} Only the user comes back; your agent notes say how.`;
export const alone = (why: string) => `Nobody answers in this session (${why}): ${RULE}`;
export const everyone = (by: string | null) => `Every session on this machine is away${by ? ` (set in ${JSON.stringify(by)})` : ''}; the away command with off, typed in an interactive session where your agent notes say it works, ends that machine-wide away.`;

export const HERE = 'Here: the user answers terminal questions (the question tool and plan mode). The away command with a span has every session on this machine work alone.';

export const FORMS = 'the away command alone (until off), 30 or 30m (minutes), 2h, until 07:30 (local time), or off';

// The end of an away span in epoch ms: none Infinity, `<n>[m|h]` (minutes without a unit, a span of 0 unread), `until HH:MM` (next such local time); null off, undefined unread.
export function awayUntil(args: string, now: number) {
  const a = args.trim().toLowerCase();
  if (a === 'off') return null;
  if (a === '') return Infinity;
  const span = /^(\d{1,4}) ?(m|h)?$/.exec(a);
  if (span) return Number(span[1]) === 0 ? undefined : now + Number(span[1]) * (span[2] === 'h' ? 3_600_000 : 60_000);
  const at = /^until ([01]?\d|2[0-3]):([0-5]\d)$/.exec(a);
  if (!at) return undefined;
  const end = new Date(now);
  end.setHours(Number(at[1]), Number(at[2]), 0, 0);
  if (end.getTime() <= now) end.setDate(end.getDate() + 1);
  return end.getTime();
}

// The most queued questions the away command's off asks.
const QUEUE_COUNT = 5;
export const QUEUE_LINE = `Question queue: at most ${QUEUE_COUNT} questions; no filter`;
