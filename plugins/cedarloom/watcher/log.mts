// The watcher log (watcher.log in the watcher's state folder) read back: its lines and the starts it holds, each with its reason class.

// A watcher log line: its time, the key of what it is about, its text.
export const LINE = /^(\d{4}-\d\d-\d\dT\S+) ([^:]+): (.*)$/;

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

// The held starts of the log text, in its order: when, the key, the reason class and the reason the watcher logged. The watcher logs a
// held start again each time its text changes, so a start counts once until its class changes or another line about it ends the hold.
export function holds(text: string): { at: string; key: string; kind: string; reason: string }[] {
  const last = new Map<string, string>();
  const found: { at: string; key: string; kind: string; reason: string }[] = [];
  for (const line of text.split('\n')) {
    const [, at = '', key = '', said = ''] = LINE.exec(line) ?? [];
    if (Number.isNaN(Date.parse(at))) continue;
    const [, reason] = HELD.exec(said) ?? [];
    if (reason === undefined) {
      last.delete(key);
      continue;
    }
    const decided = reason.replace(/^.*: limit \d+/, '');
    const kind = REASONS.find(([, re]) => re.test(decided))?.[0] ?? 'other';
    if (last.get(key) === kind) continue;
    last.set(key, kind);
    found.push({ at, key, kind, reason });
  }
  return found;
}
