// The watcher log (watcher.log in the watcher's state folder): its levels, its lines and the starts it holds, each with its reason class.

// The log levels from the least to the most lines; watch.logLevel and the watcher's start take one of them.
export const LEVELS = ['off', 'error', 'warn', 'info', 'debug'] as const;
export type LogLevel = (typeof LEVELS)[number];
// The level of a line.
export type Level = Exclude<LogLevel, 'off'>;
// Whether the log at threshold writes a line at level.
const writes = (threshold: LogLevel, level: Level) => LEVELS.indexOf(level) <= LEVELS.indexOf(threshold);

// A watcher log line: its time, its level, the key of what it is about, its text.
export const LINE = /^(\d{4}-\d\d-\d\dT\S+) (error|warn|info|debug) ([^:]+): (.*)$/;

// The reason classes of a held start, matched in order on the reason the watcher logs; any other is other. A room line names its
// binding term after the host's limit and an optional usage lead: limit 4, full; memory: ... The match starts at the last candidate's
// limit, whose decision holds the start, and leaves out the start the held one waits behind.
const REASONS: [string, RegExp][] = [
  ['blocked', /^blocked by /], ['starts after', /^starts after /], ['hot file', /changes hot file /], ['area', /changes .+ in area /], ['red branch', /^waits for the fix of /], ['rate limit', /rate limit/],
  ['paused', /paused/], ['conflict follow-up', /a conflict follow-up runs/], ['machine', /; (?:memory|load|disk): |machine incident/],
  ['usage', /; (?:usage-[\w-]+|model-window|account): |usage room/], ['worker cap', /worker cap|; ceiling: /], ['limit', /max\w+|limit/],
];
// A held start's text and its reason; a red default branch's fix that waits for an earlier one has no colon.
const HELD = /^(?:(?:(?:follow-up |fix |due, )?held|not picked|red at \w+, merges held, the fix waits): |red at \w+, merges held, the fix (?=waits for the fix of ))(.+?)(?:, behind [^,]+)?$/;

// Follows the holds of a log's lines in their order: a held start counts once until its class changes or another line about it ends
// the hold. Given a line's key and text, it returns the class and reason of a held line that starts a hold, null for a held line that
// repeats its class, and undefined for any other line.
function holdTracker() {
  const last = new Map<string, string>();
  return (key: string, said: string): { kind: string; reason: string } | null | undefined => {
    const [, reason] = HELD.exec(said) ?? [];
    if (reason === undefined) {
      last.delete(key);
      return undefined;
    }
    const decided = reason.replace(/^.*: limit \d+/, '');
    const kind = REASONS.find(([, re]) => re.test(decided))?.[0] ?? 'other';
    if (last.get(key) === kind) return null;
    last.set(key, kind);
    return { kind, reason };
  };
}

// A log line: its time, its level and its text, which the caller escaped.
export const stamp = (level: Level, text: string) => `${new Date().toISOString()} ${level} ${text}`;

// The log at threshold: each line goes to write when the threshold takes its level. An info line that repeats the class of a held
// start goes at debug (holdTracker), and every line but a debug one counts for the holds, as holds() reads them in a log at info.
// Returns the line, written or not.
export function logger(threshold: LogLevel, write: (line: string) => void) {
  const track = holdTracker();
  return (level: Level, text: string) => {
    if (level !== 'debug') {
      const [, key = '', said = ''] = /^([^:]+): (.*)$/.exec(text) ?? [];
      if (track(key, said) === null && level === 'info') level = 'debug';
    }
    const line = stamp(level, text);
    if (writes(threshold, level)) write(line);
    return line;
  };
}

// The held starts of the log text, in its order: when, the key, the reason class and the reason the watcher logged. The watcher logs a
// held start again each time its text changes, at level debug while its class stays (holdTracker), so the starts counted here are the
// same at levels info and debug.
export function holds(text: string): { at: string; key: string; kind: string; reason: string }[] {
  const track = holdTracker();
  const found: { at: string; key: string; kind: string; reason: string }[] = [];
  for (const line of text.split('\n')) {
    const [, at = '', , key = '', said = ''] = LINE.exec(line) ?? [];
    if (Number.isNaN(Date.parse(at))) continue;
    const held = track(key, said);
    if (held) found.push({ at, key, ...held });
  }
  return found;
}
