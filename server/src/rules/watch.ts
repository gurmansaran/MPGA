// Once a week MPGA reads the city's watering pages (the `watch:` list in
// content/rules/fresno.yaml) and compares them with the rules it enforces.
//
//   1. Fetch each page and keep only its readable text.
//   2. If the text is exactly what was read before, reuse that reading:
//      no Claude call. Otherwise Claude turns the text into MPGA's rule format.
//   3. Every difference from the rules in effect becomes a change, shown in the
//      app for a person to approve or decline. Nothing changes on its own.
//   4. An approved change takes effect at once and is kept in the database;
//      undoing it goes back to the file. Changing a season's dates, or a notice
//      that doesn't fit the format (a drought stage, say), needs fresno.yaml edited.
//
// Claude only reads. Whether water may run is still decided by core/rules.ts.

import { createHash } from "node:crypto";
import { z } from "zod";
import type { Content, RulesConfig, Season } from "../content.js";
import type { SensorStore } from "../sensors/store.js";
import { DAY, DAYS, HOUR, clock, dateKey, formatWhen, listDays, type Day } from "../time.js";

export const WEEK = 7 * DAY;
/** After a failed check, try again this soon instead of waiting a week. */
export const RETRY_AFTER = 6 * HOUR;
const MAX_TEXT = 60_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ---- what Claude returns -----------------------------------------------------------------

export const ExtractedRules = z.object({
  seasons: z.array(z.object({
    name: z.string(),
    from: z.string(),
    to: z.string(),
    odd_days: z.array(z.enum(DAYS)),
    even_days: z.array(z.enum(DAYS)),
    banned_from: z.string(),
    banned_to: z.string(),
    quote: z.string(),
  })),
  conflicts: z.array(z.string()),
  other_rules: z.array(z.string()),
});
export type ExtractedRules = z.infer<typeof ExtractedRules>;

// ---- what's stored -----------------------------------------------------------------------

export type CheckStatus = "read" | "unchanged" | "fetch_failed" | "claude_off" | "claude_failed";

export interface PageCheck {
  id: number;
  url: string;
  checkedAt: number;
  status: CheckStatus;
  httpStatus?: number;
  title?: string;
  hash?: string;
  /** The text differs from the previous successful read of this page. */
  changed?: boolean;
  extracted?: ExtractedRules;
  message?: string;
}

export type ChangeField = "odd" | "even" | "banned" | "dates" | "notice";
export type ChangeStatus = "pending" | "approved" | "declined" | "undone" | "withdrawn";
type Value = Day[] | { from: string; to: string } | string;

export interface RuleChange {
  id: number;
  signature: string;
  url: string;
  checkId: number;
  /** The season it changes (matched by its dates), or null. */
  seasonId: string | null;
  season: string;
  from: string;
  to: string;
  field: ChangeField;
  page: Value;
  current: Value | null;
  /** Plain words for the app. */
  text: string;
  quote?: string;
  /** Things Claude noticed the page disagrees with itself about. */
  notes: string[];
  effect: "stricter" | "looser" | "different" | "info";
  /** Days and hours can be approved in the app; dates and notices need the file. */
  approvable: boolean;
  status: ChangeStatus;
  createdAt: number;
  decidedAt?: number;
}

type Draft = Omit<RuleChange, "id" | "checkId" | "status" | "createdAt" | "decidedAt">;

// ---- reading a page ----------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", bull: "•", middot: "·", copy: "©",
};
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === "#") {
    const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  }
  return ENTITIES[e.toLowerCase()] ?? m;
});

/** The readable text of a web page: its <main> part when it has one, without menus or scripts. */
export function pageText(html: string): { title?: string; text: string } {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const main = html.match(/<main[\s>][\s\S]*<\/main>/i)?.[0];
  let body = main ?? html.match(/<body[\s>][\s\S]*<\/body>/i)?.[0] ?? html;
  body = body
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, " ");
  if (!main) body = body.replace(/<(nav|header|footer)\b[\s\S]*?<\/\1>/gi, " ");
  body = body.replace(/<br\s*\/?>|<\/(p|li|h[1-6]|div|tr|td|th|section|article|ul|ol|table|dd|dt|caption|figcaption)>/gi, "\n");
  const text = decode(body.replace(/<[^>]+>/g, " "))
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
  return { title: title ? decode(title).replace(/\s+/g, " ").trim() : undefined, text: text.slice(0, MAX_TEXT) };
}

export interface FetchResult { ok: boolean; status?: number; html?: string; error?: string }
export type Fetcher = (url: string) => Promise<FetchResult>;

export const fetchPage: Fetcher = async (url) => {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": "MPGA-rules-check/1.0", accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return { ok: false, status: res.status, error: `The city's site answered ${res.status}.` };
    const type = res.headers.get("content-type") ?? "";
    if (!/html|text\/plain/i.test(type)) return { ok: false, status: res.status, error: `That address isn't a web page (${type || "unknown type"}).` };
    return { ok: true, status: res.status, html: (await res.text()).slice(0, 3_000_000) };
  } catch (e) {
    const err = e as Error;
    return { ok: false, error: err.name === "TimeoutError" ? "The city's site didn't answer within 20 seconds." : `Couldn't reach the page (${err.message}).` };
  }
};

/** Claude's reading of a page's text. */
export type Reader = (text: string, url: string) => Promise<{ extracted?: ExtractedRules; message?: string }>;

// ---- comparing with the rules ------------------------------------------------------------

export const mmdd = (s: string) => {
  const m = s.trim().match(/^(\d{1,2})-(\d{1,2})$/);
  return m ? `${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : s.trim();
};
const time = (s: string) => {
  const m = s.trim().match(/^(\d{1,2}):(\d{2})$/);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : s.trim();
};
const validTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const md = (s: string) => `${MONTHS[Number(s.slice(0, 2)) - 1] ?? "?"} ${Number(s.slice(3))}`;
// The city lists days Monday first ("Wednesday, Friday and Sunday").
const WEEK_ORDER: Day[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const sortDays = (d: readonly Day[]) => WEEK_ORDER.filter((x) => d.includes(x));
const sameDays = (a: readonly Day[], b: readonly Day[]) => sortDays(a).join() === sortDays(b).join();
const daysText = (d: readonly Day[]) => (d.length ? listDays(sortDays(d)) : "no days");
const hoursText = (h: { from: string; to: string }) => `${clock(h.from)} to ${clock(h.to)}`;

function daysEffect(page: readonly Day[], cur: readonly Day[]): RuleChange["effect"] {
  if (page.every((d) => cur.includes(d))) return "stricter";
  if (cur.every((d) => page.includes(d))) return "looser";
  return "different";
}
function hoursEffect(page: { from: string; to: string }, cur: { from: string; to: string }): RuleChange["effect"] {
  if (page.from <= cur.from && page.to >= cur.to) return "stricter";   // a longer ban
  if (page.from >= cur.from && page.to <= cur.to) return "looser";
  return "different";
}

/** Every way a page's reading differs from the rules MPGA enforces. */
export function diffRules(rules: RulesConfig, ex: ExtractedRules, url: string): Draft[] {
  const out = new Map<string, Draft>();
  const add = (d: Omit<Draft, "signature" | "notes">) => {
    const signature = d.field === "notice" ? `${url}|notice|${d.text}` : `${url}|${d.from}-${d.to}|${d.field}|${JSON.stringify(d.page)}`;
    if (!out.has(signature)) out.set(signature, { ...d, signature, notes: ex.conflicts });
  };

  for (const s of ex.seasons) {
    const from = mmdd(s.from), to = mmdd(s.to);
    const label = `${s.name} (${md(from)} – ${md(to)})`;
    const match = rules.seasons.find((r) => r.from === from && r.to === to);
    if (!match) {
      add({
        url, seasonId: null, season: label, from, to, field: "dates", page: `${from} to ${to}`, current: null,
        text: `The page has a season from ${md(from)} to ${md(to)} that none of MPGA's seasons matches. Season dates are changed in content/rules/fresno.yaml.`,
        quote: s.quote, effect: "info", approvable: false,
      });
      continue;
    }
    const name = `${match.name} (${md(from)} – ${md(to)})`;
    for (const parity of ["odd", "even"] as const) {
      const page = sortDays(parity === "odd" ? s.odd_days : s.even_days);
      const cur = match.days[parity] as Day[];
      if (sameDays(page, cur)) continue;
      add({
        url, seasonId: match.id, season: name, from, to, field: parity, page, current: sortDays(cur),
        text: `${parity === "odd" ? "Odd" : "Even"}-numbered addresses: the page says ${daysText(page)}; MPGA uses ${daysText(cur)}.`,
        quote: s.quote, effect: daysEffect(page, cur), approvable: true,
      });
    }
    const page = { from: time(s.banned_from), to: time(s.banned_to) };
    const cur = match.banned_hours;
    if (page.from !== time(cur.from) || page.to !== time(cur.to)) {
      const valid = validTime(page.from) && validTime(page.to) && page.from < page.to;
      add({
        url, seasonId: match.id, season: name, from, to, field: "banned", page, current: { ...cur },
        text: valid
          ? `No watering: the page says ${hoursText(page)}; MPGA uses ${hoursText(cur)}.`
          : `No watering: the page says "${s.banned_from}" to "${s.banned_to}", which MPGA can't use; MPGA uses ${hoursText(cur)}.`,
        quote: s.quote, effect: valid ? hoursEffect(page, cur) : "info", approvable: valid,
      });
    }
  }

  for (const rule of ex.other_rules) {
    add({ url, seasonId: null, season: "Other rules", from: "", to: "", field: "notice", page: rule, current: null, text: rule, effect: "info", approvable: false });
  }
  return [...out.values()];
}

/** The rules from the file with the approved changes applied, oldest first. */
export function effectiveRules(file: RulesConfig, approved: readonly RuleChange[]): { rules: RulesConfig; stale: number[] } {
  const rules = structuredClone(file);
  const stale: number[] = [];
  for (const c of approved) {
    const s: Season | undefined = rules.seasons.find((x) => x.from === c.from && x.to === c.to);
    const fileSeason = file.seasons.find((x) => x.from === c.from && x.to === c.to);
    if (!s || !fileSeason || !c.approvable) { stale.push(c.id); continue; }
    let fileSays: string;
    if (c.field === "odd" || c.field === "even") {
      s.days[c.field] = [...(c.page as Day[])];
      fileSays = `${c.field} days ${daysText(fileSeason.days[c.field] as Day[])}`;
    } else if (c.field === "banned") {
      s.banned_hours = { ...(c.page as { from: string; to: string }) };
      fileSays = `no watering ${hoursText(fileSeason.banned_hours)}`;
    } else { stale.push(c.id); continue; }
    s.source = c.url;
    if (c.quote) s.quote = c.quote;
    const when = c.decidedAt ? ` on ${dateKey(c.decidedAt)}` : "";
    s.note = [s.note?.startsWith("Changed in the app") ? s.note : undefined, `Changed in the app${when} from the city's page; fresno.yaml says ${fileSays}.`]
      .filter(Boolean).join(" ");
  }
  return { rules, stale };
}

// ---- the weekly check --------------------------------------------------------------------

type Shown = RuleChange & { decidedText?: string };

export interface WatchView {
  pages: { url: string; title?: string; last?: Omit<PageCheck, "extracted"> & { checkedText: string; conflicts: string[]; otherRules: string[] } }[];
  lastChecked?: number;
  lastCheckedText?: string;
  nextCheck?: number;
  nextCheckText?: string;
  running: boolean;
  pending: Shown[];
  applied: (Shown & { stale: boolean })[];
  recent: Shown[];
}

export interface WatchSummary { pending: number; lastChecked?: number; problem?: string }

export interface WatchDeps {
  store: SensorStore;
  content: Content;
  fetch?: Fetcher;
  read?: Reader;
  aiAvailable?: () => boolean;
  now?: () => number;
}

export class RuleWatch {
  private running?: Promise<WatchView>;
  private stale = new Set<number>();
  private timers: NodeJS.Timeout[] = [];

  constructor(private deps: WatchDeps) {
    this.apply();
    this.reconcileAll();
  }

  private get store() { return this.deps.store; }
  private now() { return (this.deps.now ?? Date.now)(); }
  get urls(): string[] { return this.deps.content.fileRules.watch; }

  lastChecked(): number | undefined {
    const times = this.urls.map((u) => this.store.ruleChecks(u, 1)[0]?.checkedAt).filter((t): t is number => t !== undefined);
    return times.length === this.urls.length && times.length ? Math.min(...times) : undefined;
  }

  private failing(): boolean {
    return this.urls.some((u) => ["fetch_failed", "claude_failed"].includes(this.store.ruleChecks(u, 1)[0]?.status ?? ""));
  }

  nextCheck(): number | undefined {
    if (!this.urls.length) return undefined;
    const last = this.lastChecked();
    if (last === undefined) return this.now();
    return last + (this.failing() ? RETRY_AFTER : WEEK);
  }

  due(): boolean {
    const next = this.nextCheck();
    return next !== undefined && this.now() >= next;
  }

  /** Check every page now. A second call while one runs waits for it. */
  run(): Promise<WatchView> {
    this.running ??= (async () => {
      try {
        for (const url of this.urls) await this.checkPage(url);
      } finally {
        this.running = undefined;
      }
      return this.view();
    })();
    return this.running;
  }

  /** Check once an hour whether a check is due (the first look 30 s after start). */
  start() {
    const tick = () => { if (this.due() && !this.running) this.run().catch((e) => console.error("City rules check failed:", e)); };
    this.timers.push(setTimeout(tick, 30_000), setInterval(tick, HOUR));
    for (const t of this.timers) t.unref();
  }

  stop() { for (const t of this.timers) clearTimeout(t); this.timers = []; }

  private async checkPage(url: string) {
    const at = this.now();
    const add = (c: Omit<PageCheck, "id" | "url" | "checkedAt">) => this.store.addRuleCheck({ url, checkedAt: at, ...c });
    const got = await (this.deps.fetch ?? fetchPage)(url);
    if (!got.ok || !got.html) return add({ status: "fetch_failed", httpStatus: got.status, message: got.error ?? "The page came back empty." });

    const { title, text } = pageText(got.html);
    if (text.length < 40) return add({ status: "fetch_failed", httpStatus: got.status, title, message: "The page had almost no text: the site may be blocking automatic reads." });
    const hash = createHash("sha256").update(text).digest("hex");
    const before = this.store.ruleChecks(url, 50);
    const lastHash = before.find((c) => c.hash)?.hash;
    const changed = lastHash !== undefined && lastHash !== hash;

    const known = before.find((c) => c.hash === hash && c.extracted);
    if (known) {
      const check = add({ status: "unchanged", httpStatus: got.status, title, hash, changed: false, extracted: known.extracted });
      this.reconcile(url, check);
      return check;
    }
    if (!(this.deps.aiAvailable?.() ?? Boolean(this.deps.read))) {
      return add({
        status: "claude_off", httpStatus: got.status, title, hash, changed,
        message: changed
          ? "The page changed since the last check, and Claude is off, so nobody has compared it with MPGA's rules: read it yourself."
          : "Claude is off, so MPGA can't compare this page with its rules.",
      });
    }
    const r = this.deps.read ? await this.deps.read(text, url) : { message: "No reader" };
    if (!r.extracted) return add({ status: "claude_failed", httpStatus: got.status, title, hash, changed, message: r.message ?? "Claude didn't return rules." });
    const check = add({ status: "read", httpStatus: got.status, title, hash, changed, extracted: r.extracted });
    this.reconcile(url, check);
    return check;
  }

  /** Turn a page's reading into changes: new ones wait for a person; ones the page no longer says are withdrawn. */
  private reconcile(url: string, check: PageCheck) {
    if (!check.extracted) return;
    const at = this.now();
    const drafts = diffRules(this.deps.content.rules, check.extracted, url);
    const wanted = new Set(drafts.map((d) => d.signature));
    this.store.transaction(() => {
      for (const c of this.store.ruleChanges()) {
        if (c.url === url && c.status === "pending" && !wanted.has(c.signature)) this.store.saveRuleChange({ ...c, status: "withdrawn", decidedAt: at });
      }
      for (const d of drafts) {
        const old = this.store.ruleChangeBySignature(d.signature);
        if (!old) this.store.addRuleChange({ ...d, checkId: check.id, status: "pending", createdAt: at });
        else if (old.status === "withdrawn") this.store.saveRuleChange({ ...old, ...d, checkId: check.id, status: "pending", createdAt: at, decidedAt: undefined });
        else if (old.status === "pending") this.store.saveRuleChange({ ...old, ...d, checkId: check.id });
      }
    });
  }

  /** Compare each page's latest reading with the rules again (after the rules changed). */
  private reconcileAll() {
    for (const url of this.urls) {
      const last = this.store.ruleChecks(url, 50).find((c) => c.extracted);
      if (last) this.reconcile(url, last);
    }
  }

  /** Put the approved changes into the rules MPGA enforces. */
  private apply() {
    const approved = this.store.ruleChanges().filter((c) => c.status === "approved");
    const { rules, stale } = effectiveRules(this.deps.content.fileRules, approved);
    this.deps.content.rules = rules;
    this.stale = new Set(stale);
  }

  private find(id: number): RuleChange {
    const c = this.store.ruleChanges().find((x) => x.id === id);
    if (!c) throw new Error("There's no such rule change.");
    return c;
  }

  approve(id: number): WatchView {
    const c = this.find(id);
    if (c.status === "approved") return this.view();
    if (!c.approvable) throw new Error(c.field === "notice" ? "This is a notice, not a change MPGA can make: read it and update fresno.yaml if needed." : "Season dates can't be changed in the app: edit content/rules/fresno.yaml.");
    if (c.status === "withdrawn") throw new Error("The city's page doesn't say this any more.");
    this.store.saveRuleChange({ ...c, status: "approved", decidedAt: this.now() });
    this.apply();
    this.reconcileAll();
    return this.view();
  }

  decline(id: number): WatchView {
    const c = this.find(id);
    if (c.status !== "pending") throw new Error("Only a change waiting for a decision can be declined.");
    this.store.saveRuleChange({ ...c, status: "declined", decidedAt: this.now() });
    return this.view();
  }

  undo(id: number): WatchView {
    const c = this.find(id);
    if (c.status !== "approved") throw new Error("Only an approved change can be undone.");
    this.store.saveRuleChange({ ...c, status: "undone", decidedAt: this.now() });
    this.apply();
    this.reconcileAll();
    return this.view();
  }

  view(): WatchView {
    const changes = this.store.ruleChanges().map((c): Shown => (c.decidedAt ? { ...c, decidedText: formatWhen(c.decidedAt) } : c));
    const lastChecked = this.lastChecked(), nextCheck = this.nextCheck();
    return {
      pages: this.urls.map((url) => {
        const last = this.store.ruleChecks(url, 1)[0];
        if (!last) return { url };
        const { extracted, ...rest } = last;
        return { url, title: last.title, last: { ...rest, checkedText: formatWhen(last.checkedAt), conflicts: extracted?.conflicts ?? [], otherRules: extracted?.other_rules ?? [] } };
      }),
      lastChecked, lastCheckedText: lastChecked === undefined ? undefined : formatWhen(lastChecked),
      nextCheck, nextCheckText: nextCheck === undefined ? undefined : nextCheck <= this.now() ? "soon" : formatWhen(nextCheck),
      running: Boolean(this.running),
      pending: changes.filter((c) => c.status === "pending"),
      applied: changes.filter((c) => c.status === "approved").map((c) => ({ ...c, stale: this.stale.has(c.id) })),
      recent: changes.filter((c) => c.status === "declined" || c.status === "undone").slice(-5).reverse(),
    };
  }

  summary(): WatchSummary {
    const pending = this.store.ruleChanges().filter((c) => c.status === "pending").length;
    const lastChecked = this.lastChecked();
    let problem: string | undefined;
    if (this.urls.length && this.failing()) problem = "MPGA couldn't read the city's watering page at its last check.";
    else if (this.urls.length && lastChecked !== undefined && this.now() - lastChecked > 2 * WEEK) problem = "The city's watering page hasn't been checked for over two weeks.";
    return { pending, lastChecked, problem };
  }
}
