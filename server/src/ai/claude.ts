// Claude does three jobs in MPGA, and none of them can open a valve:
//   1. explain a finding in plain words (falls back to the quest text),
//   2. answer questions in "Ask MPGA" using read-only tools plus propose (a change a person approves),
//   3. read a city web page and turn it into rules a person checks.
// Without ANTHROPIC_API_KEY the app still works; these features say they're off.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat, betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { Content } from "../content.js";
import type { Insight } from "../core/types.js";
import { DAYS, formatWhen } from "../time.js";
import type { World } from "../world.js";

const MODEL = process.env.MPGA_MODEL ?? "claude-opus-5-5";
// If the model declines, the API retries on its default fallback model.
const COMMON = { model: MODEL, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };

export const aiAvailable = () => Boolean(process.env.ANTHROPIC_API_KEY);

let client: Anthropic | undefined;
const api = () => (client ??= new Anthropic({ timeout: 60_000, maxRetries: 1 }));

export function aiError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "The Claude API key was rejected. Check ANTHROPIC_API_KEY.";
  if (e instanceof Anthropic.RateLimitError) return "Claude is busy (rate limit). Try again in a minute.";
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach Claude. Is the laptop online?";
  if (e instanceof Anthropic.APIError) return `Claude returned an error (${e.status ?? "?"}).`;
  return (e as Error)?.message ?? String(e);
}

// ---- 1. Explain a finding ---------------------------------------------------------------

const Explanation = z.object({
  headline: z.string(),
  why: z.string(),
  steps: z.array(z.string()),
});
export type Explanation = z.infer<typeof Explanation> & { by: "claude" | "template"; note?: string };

const explainCache = new Map<string, Explanation>();

export function templateExplanation(insight: Insight, content: Content, zoneName?: string): Explanation {
  const tpl = content.quests[insight.type];
  const fill = (s: string) => s.replaceAll("{zone}", zoneName ?? "the yard");
  return { headline: tpl ? fill(tpl.title) : insight.summary, why: insight.summary, steps: (tpl?.steps ?? []).map(fill), by: "template" };
}

export async function explain(insight: Insight, content: Content, zoneName?: string): Promise<Explanation> {
  const fallback = templateExplanation(insight, content, zoneName);
  if (!aiAvailable()) return { ...fallback, note: "Claude is off (no API key), so this is the quest's own text." };
  const cacheKey = `${insight.key}|${JSON.stringify(insight.evidence)}`;
  const hit = explainCache.get(cacheKey);
  if (hit) return hit;
  try {
    const msg = await api().beta.messages.parse({
      ...COMMON,
      max_tokens: 4000,
      system: content.prompts.explain,
      output_config: { effort: "low", format: betaZodOutputFormat(Explanation) },
      messages: [{
        role: "user",
        content: JSON.stringify({ finding: insight.summary, type: insight.type, severity: insight.severity, evidence: insight.evidence, suggestedSteps: fallback.steps }),
      }],
    });
    if (!msg.parsed_output) return { ...fallback, note: `Claude didn't answer (${msg.stop_reason ?? "no output"}).` };
    const result: Explanation = { ...msg.parsed_output, steps: msg.parsed_output.steps.slice(0, 4), by: "claude" };
    explainCache.set(cacheKey, result);
    return result;
  } catch (e) {
    return { ...fallback, note: aiError(e) };
  }
}

// ---- 2. Ask MPGA --------------------------------------------------------------------------

export interface ChatTurn { role: "user" | "assistant"; text: string }

function yardTools(world: World, proposed: string[]) {
  const json = (x: unknown) => JSON.stringify(x);
  return [
    betaZodTool({
      name: "get_yard_status",
      description: "Current moisture, status, refill and full lines, battery and next run for every zone, plus open findings and proposals. Call this first.",
      inputSchema: z.object({}),
      run: () => {
        const s = world.state();
        return json({
          now: s.nowText,
          zones: s.zones.map((z) => ({ id: z.id, name: z.name, plant: z.plant, moisture: z.moisture, status: z.status, full: z.full, refill: z.refill, battery: z.battery, source: z.source, nextRun: z.nextRun?.when, nextRunSkipped: z.nextRun?.skipped })),
          findings: s.insights.map((i) => ({ type: i.type, zone: i.zoneId, summary: i.summary })),
          suggestions: s.proposals.map((p) => ({ id: p.id, kind: p.kind, text: p.text, gallonsSaved: p.gallons, confidence: p.confidence })),
          recentCommands: s.commands.slice(0, 5).map((c) => ({ text: c.text, status: c.status, note: c.note })),
          gallonsSaved: s.game.gallonsSaved,
        });
      },
    }),
    betaZodTool({
      name: "get_zone_history",
      description: "Daily moisture (min, max, average), runs and rain for one zone over the last few days.",
      inputSchema: z.object({ zone_id: z.string(), days: z.number().int().min(1).max(14).optional() }),
      run: ({ zone_id, days }) => {
        const h = world.history(zone_id, days ?? 7);
        if (!h) return `No zone "${zone_id}". Zone ids: ${world.content.yard.zones.map((z) => z.id).join(", ")}`;
        const byDay = new Map<string, number[]>();
        for (const p of h.points) {
          const k = formatWhen(p.t).split(",").slice(0, 2).join(",");
          (byDay.get(k) ?? byDay.set(k, []).get(k)!).push(p.m);
        }
        return json({
          zone: h.name, source: h.source, full: h.full, refill: h.refill,
          days: [...byDay].map(([day, ms]) => ({ day, min: Math.min(...ms), max: Math.max(...ms), avg: Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) })),
          runs: h.runs.map((r) => ({ when: r.when, minutes: r.minutes, gallons: r.gallons, kind: r.source })),
          skipped: h.skipped.map((s) => ({ when: s.when, gallons: s.gallons })),
          rain: h.rain,
        });
      },
    }),
    betaZodTool({
      name: "get_rules",
      description: "Fresno's watering rules for this address: allowed days, banned hours, whether watering is allowed now, and the next allowed time.",
      inputSchema: z.object({}),
      run: () => {
        const s = world.state();
        return json({ today: s.rules, seasons: world.content.rules.seasons.map(({ name, from, to, days, banned_hours, source }) => ({ name, from, to, days, banned_hours, source })), parity: world.parity });
      },
    }),
    betaZodTool({
      name: "get_forecast",
      description: "Rain, chance of rain, temperatures and evaporation (ET0) for the next five days.",
      inputSchema: z.object({}),
      run: () => json(world.state().forecast.map(({ label, rainIn, rainChance, tMaxF, tMinF, et0In, source }) => ({ day: label, rainIn, rainChance, tMaxF, tMinF, et0In, source }))),
    }),
    betaZodTool({
      name: "list_quests",
      description: "The quests (tasks for people) MPGA has handed out, and the player's XP, level and badges.",
      inputSchema: z.object({}),
      run: () => {
        const s = world.state();
        return json({ quests: s.quests.map((q) => ({ title: q.title, status: q.status, xp: q.xp })), xp: s.game.xp, level: s.game.level.name, streakDays: s.game.streakDays, badges: s.game.badges.filter((b) => b.earned).map((b) => b.name) });
      },
    }),
    betaZodTool({
      name: "propose",
      description: "Propose a change for a person to approve on the Yard screen: skip a zone's next run, water a zone (MPGA picks an allowed time and splits it into rounds if needed), or pause the whole timer for rain. Nothing changes until a person approves it, and MPGA's safety checks (city rules, at most 60 minutes a day, no watering a full zone, pauses up to 72 hours) can refuse it.",
      inputSchema: z.object({
        action: z.enum(["skip", "water", "pause"]),
        zone_id: z.string().optional().describe("Needed for skip and water"),
        minutes: z.number().int().min(1).max(60).optional().describe("For water: total minutes. Leave out to refill the zone to full."),
        hours: z.number().int().min(1).max(72).optional().describe("For pause: how long. Default 48."),
      }),
      run: ({ action, zone_id, minutes, hours }) => {
        const p = world.propose({ action, zoneId: zone_id, minutes, hours });
        if (typeof p === "string") return p;
        proposed.push(p.id);
        const water = p.gallons >= 0 ? `It saves about ${p.gallons} gallons` : `It uses about ${-p.gallons} gallons`;
        return `Proposed: ${p.text} ${water} once someone approves it on the Yard screen.`;
      },
    }),
  ];
}

export async function ask(world: World, question: string, history: ChatTurn[] = []) {
  if (!aiAvailable()) return { answer: "Ask MPGA needs Claude, and there's no API key on this laptop. Everything else in the app still works.", proposals: [] as string[], off: true };
  const proposed: string[] = [];
  try {
    const final = await api().beta.messages.toolRunner({
      ...COMMON,
      max_tokens: 6000,
      max_iterations: 8,
      system: world.content.prompts.ask,
      output_config: { effort: "low" },
      tools: yardTools(world, proposed),
      messages: [
        ...history.slice(-8).map((t) => ({ role: t.role, content: t.text })),
        { role: "user" as const, content: question },
      ],
    });
    const answer = final.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
    return { answer: answer || "I couldn't come up with an answer to that one.", proposals: proposed, off: false };
  } catch (e) {
    return { answer: aiError(e), proposals: proposed, off: false, error: true };
  }
}

// ---- 3. Read a city page into rules ---------------------------------------------------------

const day = z.enum(DAYS);
const Extracted = z.object({
  seasons: z.array(z.object({
    name: z.string(),
    from: z.string(),
    to: z.string(),
    odd_days: z.array(day),
    even_days: z.array(day),
    banned_from: z.string(),
    banned_to: z.string(),
    quote: z.string(),
  })),
  conflicts: z.array(z.string()),
});

const norm = (t: string) => t.padStart(5, "0");

/** Compare what Claude read against content/rules/fresno.yaml. */
export function compareRules(content: Content, extracted: z.infer<typeof Extracted>) {
  return extracted.seasons.map((s) => {
    const match = content.rules.seasons.find((r) => r.from === s.from && r.to === s.to);
    if (!match) return { season: s.name, matchedRule: null, differences: ["No season in fresno.yaml has these dates."] };
    const diffs: string[] = [];
    const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
    if (!same(s.odd_days, match.days.odd)) diffs.push(`Odd days: page says ${s.odd_days.join(", ")}, file says ${match.days.odd.join(", ")}`);
    if (!same(s.even_days, match.days.even)) diffs.push(`Even days: page says ${s.even_days.join(", ")}, file says ${match.days.even.join(", ")}`);
    if (norm(s.banned_from) !== norm(match.banned_hours.from) || norm(s.banned_to) !== norm(match.banned_hours.to)) {
      diffs.push(`Banned hours: page says ${s.banned_from}–${s.banned_to}, file says ${match.banned_hours.from}–${match.banned_hours.to}`);
    }
    return { season: s.name, matchedRule: match.id, differences: diffs };
  });
}

export async function extractRules(content: Content, text: string) {
  if (!aiAvailable()) return { off: true as const, message: "Reading city pages needs Claude, and there's no API key on this laptop." };
  try {
    const msg = await api().beta.messages.parse({
      ...COMMON,
      max_tokens: 8000,
      system: content.prompts.extractRules,
      output_config: { effort: "medium", format: betaZodOutputFormat(Extracted) },
      messages: [{ role: "user", content: `City of ${content.rules.city}, ${content.rules.state}. Page text:\n\n${text}` }],
    });
    if (!msg.parsed_output) return { off: false as const, message: `Claude didn't return rules (${msg.stop_reason ?? "no output"}).` };
    return { off: false as const, extracted: msg.parsed_output, comparison: compareRules(content, msg.parsed_output) };
  } catch (e) {
    return { off: false as const, message: aiError(e) };
  }
}
