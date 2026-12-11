// Loads the YAML files in /content. Students edit those files, so every check
// here explains a mistake in plain words instead of crashing with a stack trace.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { z } from "zod";
import { DAYS, fromLocal } from "./time.js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const CONTENT_DIR = process.env.MPGA_CONTENT ?? path.resolve(here, "../../content");

const day = z.enum(DAYS);
const time = z.string().regex(/^\d{1,2}:\d{2}$/, "use HH:MM, like 05:00");
const monthDay = z.string().regex(/^\d{2}-\d{2}$/, "use MM-DD, like 11-01");

const Zone = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, "use lowercase letters, numbers and dashes"),
  name: z.string(),
  plant: z.string(),
  soil: z.string(),
  sprinkler: z.string(),
  flow_gpm: z.number().positive(),
  minutes: z.number().positive(),
  max_minutes: z.number().positive().max(60, "at most 60: MPGA never runs a zone longer than an hour a day").optional(),
  sim: z.object({
    start: z.number().optional(),
    broken_head: z.boolean().optional(),
    poor_drainage: z.boolean().optional(),
    battery: z.number().optional(),
  }).optional(),
});

const Yard = z.object({
  name: z.string(),
  address: z.object({ number: z.number().int(), street: z.string(), city: z.string(), state: z.string() }),
  location: z.object({ lat: z.number(), lon: z.number() }),
  gateway: z.object({
    token: z.string().min(6, "use at least 6 characters"),
    allow: z.array(z.string().regex(/^[0-9a-f]{8}$/, "a gateway id is 8 letters and digits, as the Sensors screen shows it")).optional(),
  }),
  controller: z.object({
    name: z.string(),
    schedule: z.array(z.object({ days: z.array(day), start: time })),
  }),
  zones: z.array(Zone).min(1),
});

const Plants = z.object({
  plants: z.record(z.string(), z.object({ label: z.string(), kc: z.number(), root_inches: z.number().positive(), allowance: z.number() })),
  soils: z.record(z.string(), z.object({ label: z.string(), full: z.number(), intake_in_per_hour: z.number().positive() })),
  sprinklers: z.record(z.string(), z.object({ label: z.string(), inches_per_hour: z.number().positive() })),
});

// Dates in sensors.yaml: "2026-12-14" or "2026-12-14 10:30", Fresno time.
const localTime = z.union([z.string(), z.date()]).transform((v, ctx) => {
  if (v instanceof Date) return v.getTime();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(v.trim());
  if (!m) {
    ctx.addIssue({ code: "custom", message: 'use "YYYY-MM-DD" or "YYYY-MM-DD HH:MM", like "2026-12-14 10:30"' });
    return z.NEVER;
  }
  return fromLocal(+m[1], +m[2], +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
});
const Probe = z.object({
  channel: z.number().int().min(1, "channels go from 1 to 16").max(16, "channels go from 1 to 16"),
  zone: z.string().optional(),
  since: localTime,
  until: localTime.optional(),
  depth_in: z.number().positive().optional(),
  note: z.string().optional(),
});
const Sensors = z.object({ probes: z.array(Probe) });

const Quest = z.object({ title: z.string(), xp: z.number(), verify_bonus: z.number().optional(), steps: z.array(z.string()) });
const Quests = z.record(z.string(), Quest);

const Badges = z.object({
  levels: z.array(z.object({ name: z.string(), xp: z.number() })).min(1),
  xp: z.object({ zone_day_in_band: z.number(), approve_skip: z.number(), per_10_gallons_saved: z.number() }),
  badges: z.array(z.object({ id: z.string(), name: z.string(), description: z.string() })),
});

const Season = z.object({
  id: z.string(),
  name: z.string(),
  from: monthDay,
  to: monthDay,
  days: z.object({ odd: z.array(day), even: z.array(day) }),
  banned_hours: z.object({ from: time, to: time }),
  source: z.string(),
  quote: z.string().optional(),
  note: z.string().optional(),
});
const Rules = z.object({
  city: z.string(),
  state: z.string(),
  checked: z.union([z.string(), z.date()]).transform((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v)),
  applies_to: z.string().optional(),
  seasons: z.array(Season).min(1),
  // City pages MPGA reads once a week to see whether the rules changed.
  watch: z.array(z.string().regex(/^https?:\/\/\S+$/, "must be a web address starting with http")).default([]),
});

export type ZoneConfig = z.infer<typeof Zone>;
export type ProbeConfig = z.infer<typeof Probe>;
export type YardConfig = z.infer<typeof Yard>;
export type PlantsConfig = z.infer<typeof Plants>;
export type QuestTemplate = z.infer<typeof Quest>;
export type BadgesConfig = z.infer<typeof Badges>;
export type Season = z.infer<typeof Season>;
export type RulesConfig = z.infer<typeof Rules>;

export interface Content {
  yard: YardConfig;
  plants: PlantsConfig;
  probes: ProbeConfig[];
  quests: Record<string, QuestTemplate>;
  badges: BadgesConfig;
  /** The rules MPGA enforces: rules/fresno.yaml plus changes a person approved in the app. */
  rules: RulesConfig;
  /** rules/fresno.yaml exactly as written. */
  fileRules: RulesConfig;
  prompts: { explain: string; ask: string; extractRules: string };
  rulesSourceText: string;
}

export class ContentError extends Error {}

function load<T>(file: string, schema: z.ZodType<T>, dir: string): T {
  const full = path.join(dir, file);
  let raw: unknown;
  try {
    raw = parse(readFileSync(full, "utf8"));
  } catch (e) {
    throw new ContentError(`content/${file}: couldn't read it as YAML. ${(e as Error).message}`);
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  - ${i.path.join(".") || "(top)"}: ${i.message}`).join("\n");
    throw new ContentError(`content/${file} has a problem:\n${problems}`);
  }
  return result.data;
}

export function loadContent(dir = CONTENT_DIR): Content {
  const yard = load("yard.yaml", Yard, dir);
  const plants = load("plants.yaml", Plants, dir);
  const quests = load("quests.yaml", Quests, dir);
  const badges = load("badges.yaml", Badges, dir);
  const rules = load("rules/fresno.yaml", Rules, dir);
  const { probes } = load("sensors.yaml", Sensors, dir);

  const problems: string[] = [];
  const ids = new Set<string>();
  for (const z of yard.zones) {
    if (ids.has(z.id)) problems.push(`zone id "${z.id}" is used twice`);
    ids.add(z.id);
    if (!plants.plants[z.plant]) problems.push(`zone "${z.id}": plant "${z.plant}" isn't in plants.yaml`);
    if (!plants.soils[z.soil]) problems.push(`zone "${z.id}": soil "${z.soil}" isn't in plants.yaml`);
    if (!plants.sprinklers[z.sprinkler]) problems.push(`zone "${z.id}": sprinkler "${z.sprinkler}" isn't in plants.yaml`);
  }
  if (problems.length) throw new ContentError(`content/yard.yaml has a problem:\n${problems.map((p) => "  - " + p).join("\n")}`);

  probes.forEach((p, i) => {
    const where = `probe ${i + 1} (channel ${p.channel})`;
    if (p.zone !== undefined && !ids.has(p.zone)) problems.push(`${where}: zone "${p.zone}" isn't in yard.yaml`);
    if (p.until !== undefined && p.until <= p.since) problems.push(`${where}: "until" must be after "since"`);
    if (probes.some((q, j) => j < i && q.channel === p.channel && q.since === p.since)) problems.push(`${where}: another line for channel ${p.channel} has the same "since"`);
  });
  if (problems.length) throw new ContentError(`content/sensors.yaml has a problem:\n${problems.map((p) => "  - " + p).join("\n")}`);

  const text = (f: string) => readFileSync(path.join(dir, f), "utf8");
  return {
    yard, plants, probes, quests, badges, rules, fileRules: structuredClone(rules),
    prompts: { explain: text("prompts/explain.md"), ask: text("prompts/ask.md"), extractRules: text("prompts/extract-rules.md") },
    rulesSourceText: text("rules/fresno-source.txt"),
  };
}
