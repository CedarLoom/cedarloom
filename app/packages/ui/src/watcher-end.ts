/** The watcher's last end: its time, and the level and reason of its log line, empty for a bare time. */
export interface End {
  time: string;
  level: string;
  reason: string;
}

/** The watcher's last end from its log line `<time> <level> ended: <reason>` or a bare time, else null. */
export const endOf = (line: string): End | null => {
  const match = /^(\d{4}-\d\d-\d\dT[\d:.]+Z)(?: (\S+) (?:ended: )?(.*))?$/.exec(line);
  if (match === null) return null;
  const [, time = '', level = '', reason = ''] = match;
  return { time, level, reason };
};
