# MPGA: system architecture (draft v0.2)

Status: draft, 10 Dec 2026. This is the Edison High School team's project in the NSF-funded AI mentoring program. **A working demo is due Tuesday, 15 December 2026.** Section 0 is the demo plan; sections 1–13 describe the full system, which is the spring 2027 target. A visual version is in [`architecture.html`](architecture.html).

## 0. Demo by Tuesday, December 15

A mentor builds the core; the students own the idea and make small changes through content files. The demo runs on one laptop for a sample Fresno yard. A simulator stands in for the probes until they arrive, and a mock controller stands in for the sprinklers. The decision core is the real one, so nothing built this week is thrown away.

### What the demo shows

- **Yard:** four zones with health states, XP and level, gallons saved this month
- **Zone:** moisture chart with the zone's band, runs and rain
- **Detectors** on the data: watered while wet (O1), soggy (O2), rain plus run (O3), no response after a run (F1, broken head), wet with no run (F2, leak), low battery (D2)
- **Planner** using the real Fresno forecast and Fresno's watering rules, with an Approve button
- **Quests** with XP and a few badges
- **Rules:** Fresno's schedule, plus Claude reading the rules out of the city's web page live
- **Ask my yard:** Claude answers questions from the yard's data
- **Mock controller** that logs what a real one would do
- **Live sensor**, if the hardware arrives: a WH51 in a pot of dry soil; pour water and watch the tile turn green

### What's simplified for the demo

| Area | Demo (Dec 15) | Full system (spring 2027) |
|---|---|---|
| Sensors | Simulator; one live WH51 in a pot if it arrives | WH51 probes in every zone |
| Ingest | Gateway posts straight to the laptop on the same hotspot | HTTP relay in the cloud |
| Backend | One Node + TypeScript server with SQLite on the laptop | Supabase + worker |
| Sprinklers | Mock controller behind the same adapter interface | Rachio API |
| Rules | Fresno only, hand-entered and checked | Curated library, many cities |
| Users | One demo yard, no login | Accounts, row-level security |
| App | Expo: Expo Go on phones, browser on the projector | iOS and Android builds |
| Seasons | A season switch in the demo controls | Weekly seasonal engine |
| Alerts | In-app inbox | Push notifications |

### Order today

| Item | Qty | Note |
|---|---|---|
| Ecowitt GW1100 gateway, US 915 MHz (or GW2000) | 1 | Band must match the probes |
| Ecowitt WH51 soil probe, 915 MHz | 2–4 | One for the live pot, the rest for a real zone later |
| AA batteries | 4+ | Plus spares on demo day |
| Pot of dry potting soil, a cup of water | 1 | The live moment |
| Phone hotspot or travel router (2.4 GHz) | 1 | School Wi‑Fi often won't let a device like the gateway join |

Pick a US seller that delivers by Saturday, Dec 12. If it hasn't arrived by Monday, the demo runs fully on simulated data and nothing else changes.

### Fresno's watering rules, as the demo encodes them

| Season | Odd-numbered addresses | Even-numbered addresses | Never |
|---|---|---|---|
| Nov 1 – Mar 31 (now) | Saturday | Sunday | Monday–Friday; 9 am – 6 pm |
| Apr 1 – Oct 31 | Tue, Thu, Sat | Wed, Fri, Sun | Mondays; 10 am – 6 pm |

Sources: City of Fresno, [one-day winter schedule](https://www.fresno.gov/news/city-of-fresno-to-begin-one-day-watering-schedule/) and [three-day summer schedule](https://www.fresno.gov/news/three-day-watering-schedule-begins-april-1/); the city's [April 2026 bill insert](https://www.fresno.gov/wp-content/uploads/2026/03/26April-Insert_ADA-10w1412.pdf) repeats the summer schedule. The winter page (2018) bans watering from 9 am; newer notices say 10 am. The demo uses the stricter 9 am until the city's water conservation team confirms.

Demo day is a Tuesday in December, so no watering is allowed that day. The app should say so and point to Saturday or Sunday, which shows the rules check working.

### Day by day

| Day | Work |
|---|---|
| Thu Dec 10 | Order hardware. Set up the repo: server, app, SQLite schema. Simulator with two weeks of history for four zones. |
| Fri Dec 11 | Decision core: zone model, detectors, planner, Fresno rules check, tested on simulated scenarios. Fresno forecast (NWS) and ET₀ (Open-Meteo). |
| Sat Dec 12 | App screens: Yard, Zone, Quests, Rules; XP and gallons saved; demo controls. |
| Sun Dec 13 | Claude: explanations, Ask my yard, reading rules from the city's page. Content files ready for the students. |
| Mon Dec 14 | Hook up the gateway if it arrived; live pot test. Students make their changes. Full rehearsal; record a backup video. |
| Tue Dec 15 | Demo. Dry run in the morning. |

### Demo stack

- `server/`: Node + TypeScript (Hono) with SQLite. `POST /e/:token` takes gateway posts; `/api/*` serves the app; the simulator and demo controls live here too. The decision core is pure functions in `server/src/core`, reused unchanged later.
- `app/`: Expo (React Native, TypeScript). Expo Go on phones, the browser on the projector.
- Weather: NWS forecast and Open-Meteo ET₀ for Fresno; neither needs a key.
- Claude API: key on the laptop in an environment variable; model `claude-opus-5-5`.
- On demo day the laptop, the gateway and the phones all join the same hotspot.

### Files the students can change

None of these need core code:

```
content/yard.yaml          the sample yard: zone names, plants, soil, sprinkler flow
content/plants.yaml        plant types and how dry each may get
content/quests.yaml        quest titles, steps, XP
content/badges.yaml        levels and badges
content/rules/fresno.yaml  Fresno's watering rules with source links
content/prompts/*.md       what Claude is told when it explains or chats
app/theme.ts               colours, fonts, plant art
```

### Demo script (about five minutes)

1. **Yard:** four zones; Back lawn thirsty, Shrub beds soggy; gallons saved this month.
2. **Rules:** "It's Tuesday in December: no watering in Fresno today. Next: Saturday before 9 am." Then Claude reads the city's page and produces the same rules.
3. **Planner:** rain in the forecast (or forced from the demo controls) leads to "Skip Saturday's Front lawn run, saves about 110 gal". Approve; the mock controller logs the skip; +10 XP.
4. **Fault:** a demo control breaks a head in Back lawn; the next run produces no rise; a quest appears with Claude's explanation.
5. **Live sensor:** pour water into the pot; the tile turns from Thirsty to Thriving.
6. **Ask:** "Why is the shrub bed soggy?" Claude answers from the data.

### Demo-day risks

- **Hardware late:** the simulator covers everything.
- **School Wi‑Fi:** bring the hotspot; test in the room on Monday if possible.
- **No internet:** Claude and the forecast need it. Cache the last forecast; keep the backup video ready.
- **Live glitch:** play the backup video recorded on Monday.

## 1. Summary

A phone app for a US homeowner that waters their yard by what the soil actually needs.

Ecowitt WH51 probes sit in each plant zone and report soil moisture by radio to an Ecowitt Wi‑Fi gateway in the house. The gateway uploads readings to our cloud every minute. A **decision core** combines four inputs:

1. Moisture per zone (the WH51 probes)
2. What the sprinklers actually did (run history from the homeowner's smart controller, Rachio first)
3. Weather (forecast rain and evapotranspiration, ET₀)
4. Local rules (watering days and hours, drought stages, fertilizer blackouts)

From those it:

- detects **overwatering** and **broken or misbehaving sprinklers**
- learns each zone's **seasonal** water needs
- plans watering and **adjusts the controller** (skip, shorten, lengthen), always inside local rules
- turns everything the homeowner has to do into **quests** in a game-like app

### Decisions so far

| Decision | Choice |
|---|---|
| Soil sensor | Ecowitt WH51, **North America 915 MHz** version, at least one per zone |
| Sensor hub | Ecowitt Wi‑Fi gateway (GW1100 or GW2000: up to 16 WH51 each) |
| Sprinkler control | Existing smart controllers through their cloud APIs; **Rachio first** (mock controller for the demo) |
| App | Phone app, iOS and Android (React Native + Expo) |
| Users | One homeowner per property |
| Region | United States; launch city **Fresno, California** |
| Builders | A mentor builds the core; Edison High students own the idea and edit content files |

> The WH51 link shared was the UK shop, which defaults to the 868 MHz European version. A US build needs the **915 MHz** probes and a US gateway; the radio bands must match.

## 2. The whole system

Two loops run through it. The **sense** path carries readings from the yard to the cloud (left to right). The **act** path carries decisions back to the valves (right to left). The phone sits at the end of both: it shows what is happening and asks the homeowner to approve changes or do tasks.

```mermaid
flowchart LR
  subgraph Yard
    Z1["Zone 1 · WH51 probe"]
    Z2["Zone 2 · WH51 probe"]
    Z3["Zone 3 · WH51 probe"]
    VAL["Valves + sprinkler heads"]
  end
  subgraph House
    GW["Ecowitt gateway<br/>GW1100 / GW2000"]
    CTL["Smart controller<br/>Rachio"]
  end
  subgraph Cloud
    RELAY["Ingest relay<br/>HTTP :80"]
    DB[("Postgres<br/>readings, zones, runs")]
    CORE["Decision core<br/>zone model · detectors · planner<br/>compliance · game"]
    WX["Weather<br/>NWS forecast + ET₀"]
    RULES["Rules library<br/>watering + fertilizer"]
    AI["Claude<br/>explain · extract · chat"]
    ADP["Controller adapter"]
  end
  subgraph Phone
    APP["App<br/>Yard · Quests · Rules · Ask"]
  end

  Z1 -. "915 MHz, ~70 s" .-> GW
  Z2 -.-> GW
  Z3 -.-> GW
  GW -- "HTTP POST every 60 s" --> RELAY
  RELAY -- "validated readings" --> DB
  DB --> CORE
  WX -- "rain, ET₀" --> CORE
  RULES -- "local limits" --> CORE
  CORE <-- "evidence ↔ plain words" --> AI
  CORE -- "alerts, tasks, XP" --> APP
  APP -- "approve, done, ask" --> CORE
  CORE -- "skip / adjust" --> ADP
  ADP -- "Rachio API" --> CTL
  CTL -- "run events (webhook)" --> ADP
  CTL -- "24 VAC" --> VAL
  VAL -- "water" --> Z1
```

### What happens on a normal day

```mermaid
sequenceDiagram
  participant P as WH51 probes
  participant G as Gateway
  participant R as Ingest relay
  participant C as Decision core
  participant X as Controller (Rachio)
  participant A as Phone app
  loop every ~60 s
    P->>G: moisture %, battery (radio)
    G->>R: HTTP POST (all channels)
    R->>C: validated readings
    C->>C: device-health + "wet with no run" checks
  end
  X-->>C: webhook: zone 2 ran 12 min
  Note over C: 90 min later: did zone 2's moisture rise as expected?
  C->>A: "Zone 2 barely responded. Check the heads." (task +XP)
  Note over C: Nightly planner (10 pm)
  C->>C: projected moisture − ET₀ + forecast rain, then rules check
  C->>A: "Skip tomorrow's Front lawn run? Saves ~110 gal"
  A->>C: Approve
  C->>X: skip run
```

## 3. Hardware in the yard

### WH51 facts (from Ecowitt's product page, Dec 2026)

| Spec | Value |
|---|---|
| Measures | Soil moisture only, 0–100 %, 1 % resolution. No temperature, no EC (salts/nutrients). |
| Update rate | About every 70 s |
| Power | 1 × AA battery (not included); battery life not stated |
| Weatherproofing | IP66 |
| Radio | 915 MHz (North America), 868 MHz (Europe), 433 MHz (Oceania) |
| Needs | A compatible gateway or console, e.g. GW1100, GW1200, GW2000, GW3000 |
| Per gateway | GW1100 / GW2000 support up to 16 WH51; channels are assigned in power-on order |
| Range | Not stated on the page; test in the real yard |

### What that means for the design

- **Channel order matters.** Onboarding powers probes on one at a time and the app watches which new channel appears, so each channel is bound to the right zone.
- **One probe speaks for a whole zone.** Place it at root depth, in a representative spot inside spray coverage, away from downspouts, edges and paving. Large or mixed-sun zones get two probes, averaged.
- **The % is relative, not calibrated.** We don't trust absolute numbers. Each zone learns its own "full" level (the plateau after a deep watering, roughly field capacity) and its "refill" level from data.
- **No EC reading.** Fertilizer features run on rules, the calendar and what the homeowner logs, not on measurement. A soil EC/temperature probe can be added later.

## 4. Getting data in

### Primary path: gateway custom upload → our relay

In the WS View Plus app the homeowner sets the gateway's **Customized** upload (Ecowitt protocol) to our server. The app shows these values with copy buttons:

| Setting | Value |
|---|---|
| Server | `ingest.<our-domain>` |
| Path | `/e/<property-token>` (unique per property, rotatable) |
| Port | 80 |
| Interval | 60 s |

The gateway's custom upload is **plain HTTP**; it cannot post to HTTPS-only endpoints such as Supabase Edge Functions or Cloud Run. So a tiny **ingest relay** accepts HTTP on port 80 and forwards over HTTPS. It:

1. looks up the property by token, and checks the `PASSKEY` (gateway identifier) matches the gateway claimed at onboarding
2. parses `soilmoistureN` and `soilbattN` for each channel
3. rejects implausible values (outside 0–100, jumps of more than 40 points in a minute) and duplicates
4. forwards the batch to the backend and answers `200` quickly

Example body (illustrative; exact fields vary by gateway firmware, so capture real payloads in Phase 0):

```
PASSKEY=1A2B...&stationtype=GW1100B_V2.3.4&dateutc=2026-12-10+15:04:05
&soilmoisture1=34&soilbatt1=1.5&soilmoisture2=28&soilbatt2=1.4&freq=915M&model=GW1100B
```

**Security of this path.** Over HTTP the token is visible on the wire. The worst case is fake readings injected for one property. Mitigations: rotatable tokens, PASSKEY match, rate limiting, plausibility checks, and the path accepts nothing but readings. No personal data travels on it.

### Fallback path: Ecowitt cloud API

If a homeowner can't configure a custom server, they upload to ecowitt.net and give us an application key and API key; we poll Ecowitt's API over HTTPS every 5 minutes. Coarser, but no relay needed.

### Volume

One POST per property per minute. With 8 zones that is about 11,500 readings per property per day; 1,000 homes is about 11.5 M rows a day. Partition readings by day, keep raw data 30 days, keep 15-minute rollups forever. Past roughly 10,000 homes, move readings to a time-series store.

## 5. Sprinkler sync

### Adapter interface

Every controller brand sits behind one interface, so the decision core never knows which brand it is talking to:

```ts
interface ControllerAdapter {
  listZones(): Promise<ProviderZone[]>;
  getSchedule(from: Date, to: Date): Promise<ScheduledRun[]>;
  getRunHistory(since: Date): Promise<RunEvent[]>;
  skipRun(runId: string): Promise<void>;
  setRainDelay(hours: number): Promise<void>;
  runZone(zoneId: string, minutes: number): Promise<void>;
  stopAll(): Promise<void>;
  subscribe(webhookUrl: string): Promise<void>; // zone started / stopped events
}
```

| Provider | Plan |
|---|---|
| Rachio | MVP. Public REST API with per-user API key and webhooks. |
| Hunter Hydrawise | Phase 3. Offers API access from the user's account. |
| Rain Bird, Orbit B‑hyve | Later. No official public cloud API that we know of; needs a partnership or a local bridge. |

Check each provider's current API terms and rate limits before building on it.

### Control modes

- **Advise (default).** We propose ("Skip tomorrow's Front lawn run, 0.4 in of rain expected, saves ~110 gal"); the homeowner taps Approve; then we act.
- **Auto (opt-in per zone).** We apply skips and duration changes ourselves, inside limits the homeowner sets.

### Safety rules (plain code, never AI)

- Never schedule a run on a banned day or in a banned time window.
- Cap minutes per zone per day.
- Never water when the forecast low is below 35 °F.
- Log every action with its reason; one-tap undo.
- **We modify the controller's schedule, we don't replace it.** If our cloud is down, the controller keeps running its own schedule.

## 6. Decision core

### 6.1 Zone model

Each zone starts with defaults from its profile (plant type, soil, sun, sprinkler type) and replaces them with learned values after about two weeks of data:

| Value | Meaning | Learned from |
|---|---|---|
| `full` | Moisture % when the soil is full (≈ field capacity) | Median plateau 1–3 h after deep runs with no rain |
| `refill` | Moisture % at which to water again | `full` minus an allowance by plant type (deep-rooted plants tolerate more) |
| `response` | Moisture points gained per minute of runtime | Rise after each run |
| `drydown` | Moisture points lost per inch of ET₀ | Dry stretches between runs |
| `rainGain` | Moisture points gained per inch of rain | Rain events |

### 6.2 Planner (nightly, and again when the forecast changes)

```
projected = moisture_now − drydown × ET₀(until next allowed window) + rainGain × forecast_rain
if projected ≥ refill + margin:   skip
else:                              minutes = (full − projected) / response
                                   cap it; split into cycle-and-soak if the zone shows runoff
then: compliance check → proposal (Advise) or action (Auto)
```

### 6.3 Detectors

Thresholds are starting points, to be tuned on real yards.

| ID | Detects | Signal | Becomes |
|---|---|---|---|
| **Overwatering** ||||
| O1 | Watered while already wet | Run started with moisture ≥ `full` − 2 | Insight + proposed skip rule |
| O2 | Soggy soil | Moisture > `full` + 3 for 24 h or more | Insight; check drainage or cut runtime |
| O3 | Rain plus irrigation | Run within 24 h of ≥ 0.25 in of rain | Insight; suggest Auto rain skips |
| O4 | Runoff | Moisture plateaus mid-run while the zone keeps running | Proposal: cycle-and-soak |
| O5 | Shallow, frequent watering | Daily short runs; moisture never dips toward `refill` | Quest: train deeper roots |
| **Sprinkler faults** ||||
| F1 | Zone ran, soil didn't respond | Run ≥ 10 min from below `full` − 5, rise < 25 % of expected, two runs in a row | Task: inspect heads and valve |
| F2 | Wet with no run | Rise ≥ 8 points with no run and no rain | Urgent alert: stuck valve or leak |
| F3 | Zones crossed | Zone A's run raises zone B's probe, not A's | Task: check zone mapping or overspray |
| F4 | Flow anomaly | Controllers with a flow meter: high flow (broken head or pipe), low flow (clog) | Task with zone named |
| **Device health** ||||
| D1 | Probe silent | No reading for 30 min | Alert |
| D2 | Battery low | `soilbatt` below a tuned threshold (start ~1.2 V) | Task: replace AA |
| D3 | Flatline | Same value for 48 h, through a run | Task: re-seat probe |
| D4 | Gateway or controller offline | No upload / API errors | Alert |

### 6.4 Seasonal patterns

A weekly job compares water applied (runtime × zone flow rate) with ET₀ demand per zone. It suggests a seasonal adjustment per zone, spots transitions (spring green-up, warm-season turf going dormant), compares with the same weeks last year, and starts seasonal quests.

### 6.5 Compliance engine

One pure function, used on every proposed run and every fertilizer task:

```ts
check(action, rulesForProperty, date): { verdict: "allow" | "warn" | "block"; ruleId?: string; reason?: string }
```

### 6.6 Where the AI fits

The detection, planning and compliance math is deterministic code: explainable and unit-testable. Claude is used where language is the hard part:

| Job | How |
|---|---|
| **Extract rules** from ordinance and utility text | Structured outputs into the rule schema, with the exact source sentence quoted. A person approves every rule before it goes live. Periodic re-checks run through the Batch API (half price, not time-sensitive). |
| **Explain insights** | Turns detector evidence (JSON) into two plain sentences plus task steps. Numbers in the text are checked against the evidence before sending. |
| **Ask my yard** chat | Tool use with read-only tools (`get_zone_status`, `get_moisture_history`, `get_rules_today`, `get_forecast`, `list_tasks`) and one `propose_action` tool that only creates a proposal the homeowner confirms in the app. Prompt caching on the system prompt and tool definitions. |

Model: `claude-opus-5-5` for all three to start. Once there is an eval set, cheaper Claude models can be tested for the high-volume insight text; that is a cost and quality decision for later.

The AI never opens a valve. Actions go through the planner, the compliance engine and the safety rules.

## 7. City laws and fertilizer rules

There is no national database of local watering and fertilizer rules, so we build one.

1. **Address → jurisdictions.** US Census Geocoder gives state, county and city. The homeowner confirms their water provider during onboarding.
2. **Sources.** City and county code, water utility restriction pages, water management district orders, state fertilizer laws.
3. **Extraction and review.** Claude proposes structured rules with quotes; a reviewer approves; approved rules live as versioned YAML in `rules/` (reviewed by pull request) and sync to the database.
4. **Monitoring.** A weekly job re-fetches each source. Changes are re-extracted and queued for review; drought-stage changes are flagged urgent.

### Rule types

| Type | Example shape |
|---|---|
| `watering_days` | Odd addresses Wed/Sat, even Thu/Sun |
| `time_window` | No irrigation 10 am–4 pm |
| `max_per_week` | Twice a week |
| `drought_stage` | Stage 2: once a week |
| `new_planting_exemption` | Extra days for 30 days after new sod |
| `fertilizer_blackout` | Dates and nutrients (nitrogen, phosphorus) |
| `phosphorus_restriction` | Only with a soil test showing need |
| `fertilizer_buffer` | Distance from water bodies |
| `weather_ban` | No fertilizer when heavy rain is forecast |

Example, Fresno's winter rule as the demo stores it:

```yaml
id: us-ca-fresno-watering-winter
jurisdiction: { type: city, state: CA, name: Fresno }
kind: watering_days
season: { from: "11-01", to: "03-31" }
days: { odd: [sat], even: [sun] }
banned_hours: { from: "09:00", to: "18:00" }
summary: One day a week. Odd addresses Saturday, even addresses Sunday. No watering 9 am to 6 pm.
source_url: https://www.fresno.gov/news/city-of-fresno-to-begin-one-day-watering-schedule/
source_quote: Outdoor watering is not allowed Mondays through Fridays or between the hours of 9 a.m. and 6 p.m. on any day.
verified_at: 2026-12-10
status: needs city confirmation (newer notices start the ban at 10 am)
```

In the app each rule shows a plain summary, its source link, when it was last verified, and the note that it is information, not legal advice.

**Launch with Fresno, fully hand-checked, before expanding.** Fertilizer rules for Fresno still need researching; they are not in the demo.

## 8. Game layer

- **The world is the yard.** Each zone is a plot whose plant shows its state: Thriving (in band), Thirsty (below `refill`), Soggy (above `full`), Offline.
- **Zone health** (daily) = share of hours in band, minus penalties for rule violations and faults left open.
- **Tasks are quests.** Lifecycle: created (by a detector, the season, a rule or a device) → shown with *why* (a chart of the evidence) and *how* (steps) → done → **verified** (by sensors where possible, otherwise self-reported) → XP. Snooze or dismiss with a reason; dismissals tune the detectors.

| Earns XP | XP |
|---|---|
| A zone spends a day in band | 5 per zone |
| A week with no rule violations | 50 |
| Approve a smart skip | 10 |
| Finish a task (self-reported) | 20–50 |
| Finish a task the sensors can verify | × 2 |
| Fix a sprinkler fault, verified by the next run | 100 |
| Water saved (only while zones stay healthy) | 1 per 10 gal |

- **Levels:** Seedling → Sprout → Grower → Groundskeeper → Yard Legend.
- **Badges:** Leak Hunter (fixed a fault), Rain Skipper (10 rain skips), Rule Keeper (30 days compliant), Deep Roots (moved to deep, infrequent watering), Battery Medic, Four Seasons (a full year).
- **Streaks:** consecutive days with every zone healthy.
- **Seasonal quests:** Spring start-up, Summer heat, Fall feeding window (opens when a blackout ends), Winterize.
- **Guard against bad incentives:** points come from healthy plants and following the rules, never from using less water alone.

## 9. App screens

**Onboarding:** account → address → "rules found for your address" → connect gateway (copy the custom-server settings) → map probes to zones (power on one at a time) → zone profiles (plant, soil, sun, sprinkler type) → connect Rachio → choose Advise or Auto.

| Tab | Shows |
|---|---|
| Yard | Illustrated map of zones with health, today's status ("Watering allowed 4–10 am", "Skipping: rain tomorrow"), XP bar |
| Zone (from Yard) | Moisture chart with target band, runs and rain overlaid, forecast, zone settings |
| Quests | Active tasks with why, steps and verification; seasonal quest line; badges |
| Rules | What applies at this address, today's window, fertilizer calendar, sources |
| Ask | Chat with the yard assistant |
| Settings | Devices (gateway, probe batteries, controller link), modes, notifications |

## 10. Data model (Postgres)

| Table | Key columns |
|---|---|
| `properties` | owner, address, lat/lon, jurisdiction ids, water provider, mode (advise/auto) |
| `zones` | property, name, plant type, soil, sun, area, flow rate, controller zone id, learned `full`/`refill`/`response`/`drydown`/`rainGain` |
| `gateways` | property, ingest token, passkey, model, last seen |
| `sensors` | gateway, channel, zone, last battery voltage |
| `readings` | sensor, time, moisture %, battery V (partitioned by day; raw kept 30 days) |
| `readings_15m` | 15-minute rollups (kept forever) |
| `controllers` | property, provider, external id, credential reference (secret kept in Vault) |
| `runs` | zone, start, end, minutes, source (schedule/manual/ours), gallons if known |
| `run_responses` | run, moisture before, peak, expected rise, verdict |
| `weather_daily` | property, date, rain, ET₀, high/low |
| `jurisdictions` / `rules` | rule kind, params (JSON), effective dates, source URL and quote, verified date, status |
| `insights` | zone, detector id, severity, evidence (JSON), status |
| `actions` | proposed/applied controller changes, reason, compliance verdict, who approved, undo |
| `tasks` | property, zone, type, why, steps, due, XP, verification rule, status |
| `xp_ledger`, `badges`, `streaks`, `zone_health_daily` | game state |

Row-level security: a homeowner can only read and write rows of their own property.

## 11. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Mobile | React Native + Expo (TypeScript) | One codebase for iOS and Android; push notifications |
| Backend | Supabase: Postgres, Auth, row-level security, Realtime, Edge Functions, Vault, pg_cron | One managed service for the MVP |
| Ingest relay | Cloudflare Worker (HTTPS redirect off) or a small Fly.io app on port 80 | The gateway can't do HTTPS |
| Jobs | TypeScript worker: detectors, planner, rules monitor | Longer jobs; shares code with the app |
| Weather | NWS API (US forecast, free) + Open-Meteo (ET₀) | Check Open-Meteo's terms for commercial use |
| Geocoding | US Census Geocoder | Address → county and city |
| AI | Claude API | Rule extraction, explanations, chat |
| Push | Expo push → APNs / FCM | |

### Proposed repo layout

```
apps/mobile          React Native (Expo) app
services/ingest      HTTP relay for Ecowitt gateway uploads
services/worker      detectors, planner, rules monitor
supabase/            SQL migrations, RLS policies, edge functions
packages/core        shared types, zone model, planner, compliance check (pure TS, unit-tested)
packages/adapters    controller adapters (rachio, hydrawise) and sensor adapters (ecowitt)
rules/               reviewed jurisdiction rules as YAML
docs/                this document
```

## 12. Build plan

The phases follow the mentoring calendar: most of the work happens 7–23 December, with lighter support through spring 2027.

| Phase | When | Scope |
|---|---|---|
| Demo | Dec 10–15 | Section 0 |
| Hand-off | Dec 16–23 | Fix what the demo showed. Students learn the code and the content files. README. Prepare whatever the challenge submission needs. |
| Spring | Jan–May 2027 | Real probes in a real yard for weeks; real Rachio; hosted backend (Supabase and the relay); accounts; seasonal engine; detectors F3 and F4; fertilizer rules; push notifications |

## 13. Risks and open questions

### Risks

- **Rules coverage is the hardest part.** It is curation work, not code; start narrow.
- **One probe per zone** can misrepresent a zone. Placement guide, second probe for big zones, learned bands.
- **Controller APIs.** Rachio-only at first limits who can use it; terms and rate limits can change.
- **HTTP-only gateway upload.** Handled by the relay; keep the path read-only and validated.
- **Liability** if Auto mode harms plants or breaks a rule. Advise by default, hard caps, compliance blocks, clear disclaimers.
- **Range.** The WH51 page gives no range figure; test Wi‑Fi at the gateway and radio to the farthest probe in Phase 0.

### Open questions

1. Is the sample yard a real place (a home, or the landscaping at Edison High)? What zones and plants does it have?
2. Will the demo run on school Wi‑Fi, or can we bring a hotspot?
3. What's the app called?
4. What does the challenge submission need, and when is it due?
5. When a real controller is added, will it be a Rachio? Does it have a flow meter? (Enables detector F4.)
