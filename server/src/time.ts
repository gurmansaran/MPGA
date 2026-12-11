// Time helpers. Fresno's rules are in local time, so everything that asks
// "what day / hour is it" goes through America/Los_Angeles, whatever the
// laptop's own time zone is.

export const TZ = "America/Los_Angeles";
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Day = (typeof DAYS)[number];
export const DAY_NAMES: Record<Day, string> = {
  sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday",
};

const partsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ, year: "numeric", month: "numeric", day: "numeric",
  hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23",
});
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export interface Local { y: number; mo: number; d: number; h: number; mi: number; wd: number }

export function local(ms: number): Local {
  const p: Record<string, string> = {};
  for (const part of partsFmt.formatToParts(new Date(ms))) p[part.type] = part.value;
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, wd: WD[p.weekday] ?? 0 };
}

/** Milliseconds for a wall-clock time in Fresno. */
export function fromLocal(y: number, mo: number, d: number, h = 0, mi = 0): number {
  const target = Date.UTC(y, mo - 1, d, h, mi);
  let guess = target + 8 * HOUR;
  for (let i = 0; i < 3; i++) {
    const l = local(guess);
    const seen = Date.UTC(l.y, l.mo - 1, l.d, l.h, l.mi);
    if (seen === target) break;
    guess += target - seen;
  }
  return guess;
}

export const pad = (n: number) => String(n).padStart(2, "0");

export function dateKey(ms: number): string {
  const l = local(ms);
  return `${l.y}-${pad(l.mo)}-${pad(l.d)}`;
}

export function keyToMs(key: string, h = 0, mi = 0): number {
  const [y, mo, d] = key.split("-").map(Number);
  return fromLocal(y, mo, d, h, mi);
}

export function addDaysKey(key: string, n: number): string {
  const [y, mo, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export const dayStart = (ms: number) => keyToMs(dateKey(ms));
export const dayOf = (ms: number): Day => DAYS[local(ms).wd];
export const minuteOfDay = (ms: number) => { const l = local(ms); return l.h * 60 + l.mi; };
export function hhmm(s: string): number { const [h, m] = s.split(":").map(Number); return h * 60 + m; }

/** "9:00" -> "9 am", "18:30" -> "6:30 pm" */
export function clock(s: string): string {
  const total = hhmm(s);
  const h = Math.floor(total / 60), m = total % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? ":" + pad(m) : ""} ${h < 12 ? "am" : "pm"}`;
}

const whenFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" });
/** "Sun, Dec 13, 5:00 AM" */
export const formatWhen = (ms: number) => whenFmt.format(new Date(ms));
/** "Sun, Dec 13" */
export const formatDay = (ms: number) => dayFmt.format(new Date(ms));

/** "Front lawn's", "Garden beds'" */
export const possessive = (name: string) => (name.endsWith("s") ? `${name}'` : `${name}'s`);

/** ["a", "b", "c"] -> "a, b and c" */
export function andList(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export const listDays = (days: readonly Day[]) => andList(days.map((d) => DAY_NAMES[d]));
