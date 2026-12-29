const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SCHEDULE_AT = /^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\d|2[0-3]):[0-5]\d)$/;
const SCHEDULE_AT_RULE = 'must be every N hours from midnight as "every 4h" (1, 2, 3, 4, 6, 8, 12 or 24), every day as "daily 04:00", Monday to Friday as "weekdays 09:00", a weekday as "Mon 04:00", every 2 weeks as "2w Tue 04:00", or a day of the month from 1st to 28th as "1st 04:00", time 00:00 to 23:59';
const KINDS = ["hours", "daily", "weekdays", "weekly", "biweekly", "monthly"];
function placed(at) {
  const parts = at.split(" ");
  const head = parts[0] ?? "";
  if (head === "every") {
    const every = parseInt(parts[1] ?? "", 10);
    return { kind: "hours", place: every, time: 0, day: every };
  }
  const [hours = 0, minutes = 0] = (parts.at(-1) ?? "").split(":").map(Number);
  const time = hours * 60 + minutes;
  if (head === "daily" || head === "weekdays") return { kind: head, place: time, time, day: 0 };
  if (head !== "2w" && /^\d/.test(head)) {
    const date = parseInt(head, 10);
    return { kind: "monthly", place: date * 1440 + time, time, day: date };
  }
  const day = WEEK.indexOf(parts.at(-2) ?? "");
  return { kind: head === "2w" ? "biweekly" : "weekly", place: day * 1440 + time, time, day };
}
function sooner(at, than) {
  const a = placed(at), b = placed(than);
  return KINDS.indexOf(a.kind) < KINDS.indexOf(b.kind) || a.kind === b.kind && a.place < b.place;
}
function isTimezone(name) {
  if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(name)) return false;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: name }).resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
}
const FORMATS = /* @__PURE__ */ new Map();
function wallClock(t, zone) {
  let format = FORMATS.get(zone ?? "");
  if (!format) FORMATS.set(zone ?? "", format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }));
  const p = Object.fromEntries(format.formatToParts(t).map((x) => [x.type, Number(x.value)]));
  return { y: p["year"] ?? 0, mo: (p["month"] ?? 1) - 1, d: p["day"] ?? 1, h: p["hour"] ?? 0, mi: p["minute"] ?? 0 };
}
function instant(y, mo, d, minutes, zone) {
  const target = Date.UTC(y, mo, d, 0, minutes);
  const offset = (t) => {
    const w = wallClock(t, zone);
    return Date.UTC(w.y, w.mo, w.d, w.h, w.mi) - Math.floor(t / 6e4) * 6e4;
  };
  const before = target - offset(target - 864e5), after = target - offset(target + 864e5);
  const shown = [before, after].filter((t) => offset(t) === target - t);
  return shown.length ? Math.max(...shown) : before;
}
const WEEK_MS = 7 * 864e5;
function times(a, y, mo, d, weekday) {
  switch (a.kind) {
    case "hours":
      return Array.from({ length: Math.ceil(24 / a.day) }, (_, i) => i * a.day * 60);
    case "daily":
      return [a.time];
    case "weekdays":
      return weekday < 5 ? [a.time] : [];
    case "weekly":
      return weekday === a.day ? [a.time] : [];
    case "biweekly":
      return weekday === a.day && Math.floor((Date.UTC(y, mo, d) - Date.UTC(1970, 0, 5)) / WEEK_MS) % 2 === 0 ? [a.time] : [];
    case "monthly":
      return d === a.day ? [a.time] : [];
  }
}
function nextDue(at, zone, after) {
  const a = placed(at), start = wallClock(after, zone);
  let first = Number.POSITIVE_INFINITY, last = 62;
  for (let k = -1; k <= last; k++) {
    const day = new Date(Date.UTC(start.y, start.mo, start.d + k));
    const y = day.getUTCFullYear(), mo = day.getUTCMonth(), d = day.getUTCDate();
    for (const minutes of times(a, y, mo, d, (day.getUTCDay() + 6) % 7)) {
      const t = instant(y, mo, d, minutes, zone);
      if (t > after && t < first) first = t;
    }
    if (first !== Number.POSITIVE_INFINITY) last = Math.min(last, k + 1);
  }
  if (first === Number.POSITIVE_INFINITY) throw new Error(`no time for ${at} within 62 days of ${new Date(after).toISOString()}`);
  return first;
}
export {
  SCHEDULE_AT,
  SCHEDULE_AT_RULE,
  isTimezone,
  nextDue,
  sooner,
  wallClock
};
