# MPGA: system architecture (draft v0.3)

Status: draft, 11 Dec 2026. MPGA (Make Plants Great Again) is the Edison High School team's project in the NSF-funded AI mentoring program. **A working demo is due Tuesday, 15 December 2026.** Section 0 is the demo plan; sections 1–13 describe the full system, which is the spring 2027 target. A visual version is in [`architecture.html`](architecture.html).

## 0. Demo by Tuesday, December 15

A mentor builds the core; the students own the idea and make small changes through content files. The app is called **MPGA (Make Plants Great Again)**. The demo samples the **Edison High School grounds** (540 E California Ave, an even-numbered address). It runs on one laptop: a simulator stands in for the probes until they arrive, and a mock timer stands in for the school's sprinkler controller. The decision core is the real one, so nothing built this week is thrown away. The 4-minute video and the 10-page report are not part of this build.

**Status, Fri Dec 11:** the server and the phone app are built and tested (see the [README](../README.md) to run them). The sensor data pipeline is built too: every gateway post is archived in SQLite, organised per probe and per zone, checked for quality, and served to the app's Sensors screen and as CSV; the same server can be hosted on Fly.io to record around the clock. Recommendations and commands are built as well (below). Still to do: hardware hook-up when it arrives, deploying the hosted server on Fly.io, the students' content changes, a Claude API key on the laptop, a rehearsal, and, once the school's controller is known, its adapter.

### Recommendations and commands (built Dec 11)

| Suggestion | When | What approving sends |
|---|---|---|
| Skip (rule, rain, wet) | A timer run breaks the city rules, rain is coming, or the zone stays above refill until the next allowed run | `skip_run` |
| Water N minutes | A zone drops below refill before its next timer run. As late as possible before that, at 5 am; split into rounds with 30-min soaks when the sprinklers are faster than the soil's intake rate (`intake_in_per_hour` in plants.yaml) | `run_zone {start, cycles, cycleMinutes, soakMinutes}` |
| Change timer minutes | Runs keep starting wet (O1/O2): minutes that put back one watering interval of drying. Or runs keep starting thirsty with working sprinklers: longer | `set_zone_minutes` |
| Check the probe first | A live probe is silent, reads 0/100, dropped suddenly, is stuck, or under 80% of its readings arrived. No other advice for that zone | (nothing: opens Sensors) |
| From the chat | Claude's `propose` tool: skip, water or pause | the matching command |

No "water more" or "longer runs" advice while a zone has a broken head or leak (F1/F2): fix that first. Every suggestion carries its numbers, what they're based on (probe or simulated readings), gallons saved or used, and an expiry.

**Lifecycle:** approved by a person → at its time (a watering at its start, everything else at once) the safety checks run again → sent to the controller → verified by the sensors or the timer's log (a skipped run didn't happen; the next run lasted the new minutes; the soil rose at least half of what the minutes should add; no runs during a pause). Commands waiting for their time can be cancelled. Every command and status change is saved in the `commands` table.

**Safety checks** (`server/src/core/safety.ts`, plain code): Fresno's days and hours for every round of a watering; at most 60 minutes per zone per day (and the zone's `max_minutes`); no watering a zone that reads full; no watering when the forecast low is under 35 °F; pauses up to 72 hours; waterings at most 7 days ahead; longer timer minutes can't push later zones into banned hours; the controller must support the command. "Stop all watering" is always allowed. Attended test runs stay outside the checks (maintenance).

**Commands:** `skip_run`, `set_zone_minutes`, `run_zone`, `rain_delay`, `stop_all`. The mock timer does all five; a real controller's adapter declares which it supports.

### Weekly check of the city's rules (built Dec 11)

The rules MPGA enforces are `content/rules/fresno.yaml`, checked by a person; the season changes by date on its own. Once a week (`server/src/rules/watch.ts`) the server fetches each page in the file's `watch:` list, keeps its readable text, and:

- if the text is the same as last time, reuses the earlier reading (no Claude call);
- otherwise Claude turns it into the rule format, with the page's own contradictions noted;
- each difference from the rules in effect becomes a change on the Rules screen (and a notice on the Yard): days or hours a person can **approve** or **decline**; new season dates or other notices (a drought stage, say) that need the file edited.

An approved change takes effect at once, is saved in the database (`rule_changes`), survives restarts and can be undone; anything that would let MPGA water more takes a second tap. A failed fetch or Claude error is retried after 6 hours. Claude only reads: whether water may run is still decided by `core/rules.ts`.

On Dec 11 the city's page itself disagreed with the city's printable schedule: the "One-Day" winter heading lists three days (Tue/Thu/Sat, Wed/Fri/Sun), while the printable annual schedule says Saturday or Sunday only. Both say the daily ban starts at 10 a.m.; MPGA still uses 9 a.m.

### Sensor data pipeline (built Dec 11)

| Step | What happens | Where |
|---|---|---|
| Receive | `POST /e/<token>`: token checked in constant time, forms only, 32 KB cap, `PASSKEY` and `dateutc` required, optional allow list of gateway ids | `server/src/sensors/ingest.ts` |
| Archive | The body is saved untouched in `raw_posts` before parsing; status ok / duplicate / rejected / error. Posts that can't be read still get 200 | `server/src/sensors/store.ts` |
| Parse | `soilmoistureN`, `soiladN` (raw, units undocumented), `soilbattN`, channels 1–16, gateway model, firmware, band and clock | `server/src/adapters/ecowitt.ts` |
| De-duplicate | Same gateway time, or under 10 s after the last post | `store.duplicateOf` |
| Organise | One row per probe per post in `readings`; zones attached when read, from dated lines in `content/sensors.yaml`, so a moved probe's history stays with its old zone | `server/src/sensors/probes.ts`, `view.ts` |
| Check quality | range (0 / 100), sudden drop, stuck 3 days, low battery, gateway clock; coverage per day from the measured upload interval. A bad live probe raises finding D3 | `server/src/sensors/quality.ts` |
| Serve | `/api/sensors`, `/api/sensors/readings` (raw, 5 min, hourly, daily), `/api/sensors/export.csv`, `/api/sensors/raw`; the app's Sensors screen | `server/src/sensors/routes.ts`, `app/src/app/sensors.tsx` |
| Keep | Live zones and calibrations load back from the database at start. `npm run rebuild` re-parses the archive | `server/src/world.ts`, `server/scripts/rebuild.ts` |
| Host | `fly.toml` + `server/Dockerfile`: one always-on machine, 1 GB volume, plain http on port 80 for the gateway, app token required, demo controls off | README "Hosting" |

### What the demo shows

| Screen | What's on it |
|---|---|
| **Yard** | Level, XP bar, Rule Keeper streak, gallons saved, badges; today's Fresno rule; MPGA's suggested skips with Approve; four zone tiles with a moisture gauge and a 48-hour sparkline; what MPGA noticed, each with "Explain this" (Claude); the forecast; hardware status; demo controls |
| **Zone** | Two weeks of moisture with the healthy band, runs, test runs, skipped runs and rain; the zone's problems; Test run; "This is full" for a live probe |
| **Quests** | Open and finished quests with steps and XP; a bonus when the sensors confirm a fix; badges; where XP came from |
| **Rules** | Fresno's two seasons for odd and even addresses, banned hours, quotes and sources; the weekly check of the city's page, with each difference to approve or decline; Claude reads the saved city text by hand |
| **Ask MPGA** | Chat with Claude, which looks up the yard's data with tools and can propose (never make) a skip |

### The simulated school yard

Four sample zones (students replace them with the real ones in `content/yard.yaml`). The timer runs every zone Sunday and Wednesday at 5 am. Fresno's winter schedule allows even-numbered addresses to water on Sunday only, so the Wednesday runs break the rule. Two weeks of history, rebuilt the same way at every start, produce these findings:

| Zone | State | What MPGA finds |
|---|---|---|
| Front lawn (spray) | Wet | Watered 4 times when already full (O1) |
| Quad lawn (rotors) | Thirsty | A broken head: two runs barely moved the soil (F1) |
| Courtyard shrubs (clay, poor drainage) | Soggy | Soggy for most of the last 3 days (O2) |
| Garden beds (drip) | Just right | Probe battery low (D2). Sensor channel 1: the live probe goes here |
| Whole yard | | Ran on Wednesdays, which Fresno doesn't allow (R1); ran the day after 0.35 in of rain (O3) |

The planner proposes skipping Wednesday's run (the city rule, about 816 gal) and skipping Sunday's run for the two zones that will still be above their refill line a week later (about 306 gal).

### What's simplified for the demo

| Area | Demo (Dec 15) | Full system (spring 2027) |
|---|---|---|
| Sensors | Simulator; live WH51 probes take over their zones when the gateway posts | WH51 probes in every zone |
| Ingest | Gateway posts to the laptop on the same hotspot, or to the same server hosted on Fly.io | HTTP relay in the cloud |
| Backend | One Node + TypeScript server; probe readings and commands in SQLite, the simulation rebuilt at each start | The same server on Fly.io, around the clock (decided Dec 11) |
| Sprinklers | Mock timer behind the same adapter interface | Rachio API |
| Weather | NWS forecast; ET₀ from NWS temperatures (Hargreaves); saved forecast or Fresno averages when offline | Same, plus CIMIS station ET₀ |
| Rules | Fresno only, hand-entered and checked; both seasons shown | Curated library, many cities |
| "Full" level | Soil default, or set by hand with "This is full" | Learned from post-run plateaus |
| Users | One yard, no login | Accounts, row-level security |
| App | Expo Go on phones, the browser on the projector | iOS and Android builds |
| Alerts | In-app | Push notifications |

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

| Season | Odd-numbered addresses | Even-numbered addresses (the school) | Never |
|---|---|---|---|
| Nov 1 – Mar 31 (now) | Saturday | Sunday | Monday–Friday; 9 am – 6 pm |
| Apr 1 – Oct 31 | Tue, Thu, Sat | Wed, Fri, Sun | Mondays; 10 am – 6 pm |

Sources: City of Fresno, [one-day winter schedule](https://www.fresno.gov/news/city-of-fresno-to-begin-one-day-watering-schedule/) and [three-day summer schedule](https://www.fresno.gov/news/three-day-watering-schedule-begins-april-1/); the city's [April 2026 bill insert](https://www.fresno.gov/wp-content/uploads/2026/03/26April-Insert_ADA-10w1412.pdf) repeats the summer schedule. The winter page (2018) bans watering from 9 am; newer notices say 10 am. The demo uses the stricter 9 am until the city's water conservation team confirms. The pages speak to residents; we assume the school follows the same schedule until the city says otherwise.

Demo day is a Tuesday in December, so no watering is allowed that day. The app says so and points to Sunday before 9 am or after 6 pm.

### Day by day

| Day | Work |
|---|---|
| Thu Dec 10 | Done: plan, hardware list, repo set-up. |
| Fri Dec 11 | Done: server (rules, detectors, planner, game, simulator, mock timer, gateway endpoint, NWS weather, Claude features), 25 tests, the phone app's five screens. |
| Sat Dec 12 | Put a Claude API key on the laptop and try Explain, Ask and the rules check. Students walk the school yard and start editing `content/`. |
| Sun Dec 13 | Students' content changes; run the app on their phones. |
| Mon Dec 14 | Hook up the gateway if it arrived; live pot test; calibrate "full". Full rehearsal; record a backup video. |
| Tue Dec 15 | Demo. Dry run in the morning. |

### Demo stack

- `server/`: Node + TypeScript (Hono). `POST /e/:token` takes gateway posts; `/api/*` serves the app; the simulator and demo controls live here too. The decision core is pure functions in `server/src/core`, reused unchanged later.
- `app/`: Expo (React Native, TypeScript, Expo Router). Expo Go on phones, the browser on the projector.
- Weather: NWS forecast for the school's grid point, no key needed.
- Claude API: key on the laptop in `ANTHROPIC_API_KEY`; model `claude-opus-5-5`. Ask MPGA uses the Messages API tool runner with read-only tools plus `propose_skip`; Claude never controls a valve.
- On demo day the laptop, the gateway and the phones all join the same hotspot.

### Files the students can change

None of these need core code:

```
content/yard.yaml          the yard: zone names, plants, soil, sprinkler flow, sensor channels, timer schedule
content/plants.yaml        plant types and how dry each may get
content/quests.yaml        quest titles, steps, XP
content/badges.yaml        levels and badges
content/rules/fresno.yaml  Fresno's watering rules with source links
content/prompts/*.md       what Claude is told when it explains, chats or reads rules
app/src/lib/theme.ts       the app's colors
```

### Demo script (about five minutes)

1. **Yard (45 s).** Level and XP. Four zones on one timer: Quad lawn is thirsty while Courtyard shrubs are soggy.
2. **Rules (45 s).** "It's Tuesday in December: no watering in Fresno today. We're an even address, so Sunday only." MPGA caught the school's timer running on Wednesdays. If Claude is on: "Read the saved city text with Claude" and show it matches. If the weekly check has run, show what it found on the city's live page (on Dec 11, the page contradicted itself) and that nothing changes until a person approves.
3. **Planner (60 s).** Approve "Skip Wednesday" (+10 XP). Demo controls → +1 day: Wednesday passes skipped, about 816 gallons saved, Rule Keeper and Water Saver badges.
4. **Broken head (60 s).** Open Quad lawn: runs that barely moved the line. "Explain this." On Quests, "I did it" (+50 XP). Back on the zone, Test run, then +2 hours: the line jumps, the quest is verified (+100 XP), Leak Hunter badge.
5. **Live sensor (45 s).** The pot's tile says LIVE. Tap Test run on Garden beds, pour water, and watch the reading climb on the next update (about a minute).
6. **Ask (30 s).** "Which zone wastes the most water?"

### Demo-day risks

- **Hardware late:** the simulator covers everything; skip step 5.
- **School Wi‑Fi:** bring the hotspot; test in the room on Monday if possible.
- **No internet:** Claude and the live forecast need it. The server keeps the last forecast; without Claude, findings show the quest text. Keep the backup video ready.
- **Pouring water without a run:** MPGA flags it as a possible leak (F2). Tap Test run first, or present it as MPGA noticing unexplained water.
- **Live glitch:** play the backup video recorded on Monday.
- **More suggestions than before:** the Yard now also suggests shorter timer runs for the wet zones ("15 → 10 min"). Approving one is a good extra beat: it shows up under Hardware → Timer commands, and is confirmed after the next Sunday run.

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
| Name | **MPGA** (Make Plants Great Again) |
| First yard | The Edison High School grounds |
| Builders | A mentor builds the core; Edison High students own the idea and edit content files |
| Hosting | **Fly.io, permanently** (decided Dec 11): one always-on machine, SQLite on a 1 GB volume, a dedicated IPv4 address for the gateway |
| Control | **Advise only**: a person approves every command; safety checks run in code either way |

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

As built (Dec 11), no relay is needed: the MPGA server on Fly.io takes the plain-http posts on port 80 itself (`server/src/sensors/`), and the app talks to the same server over HTTPS.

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

What's built (`server/src/adapters/controller.ts`); the mock timer implements it:

```ts
interface ControllerAdapter {
  name: string;
  capabilities: CommandKind[];                  // which of the five commands it can do
  upcoming(from: number, to: number): UpcomingRun[];
  send(spec: CommandSpec, at: number, commandId: string): SendResult;
  timerMinutes(zoneId: string): number;
  runZone(zoneId: string, minutes: number, at: number): Run;   // attended test run
  describeSchedule(): string;
}
```

A cloud controller (Rachio, Hydrawise) also needs its run history and zone started/stopped events, so verification uses what the controller really did:

```ts
  getRunHistory(since: number): Promise<Run[]>;
  subscribe(webhookUrl: string): Promise<void>;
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
4. **Monitoring.** A weekly job re-fetches each source. Changes are re-extracted and queued for review; drought-stage changes are flagged urgent. (Built for Fresno on Dec 11: section 0.)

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
| Backend | One Node + TypeScript server on Fly.io with SQLite on a volume (decided Dec 11); Postgres with accounts and row-level security (e.g. Supabase) when there are many yards | One school yard needs one small server |
| Ingest | The same Fly.io server on port 80, no forced HTTPS | The gateway can't do HTTPS |
| Jobs | TypeScript worker: detectors, planner, rules monitor | Longer jobs; shares code with the app |
| Weather | NWS API (US forecast, free); ET₀ by Hargreaves from NWS temperatures, later CIMIS | No keys; CIMIS has California station ET₀ |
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
| Demo | Dec 10–15 | Section 0. Server and app built Dec 11 |
| Hand-off | Dec 16–23 | Fix what the demo showed. Students learn the code and the content files. README. Prepare whatever the challenge submission needs. |
| Spring | Jan–May 2027 | Real probes in a real yard for weeks; real Rachio; the Fly.io server running for weeks; accounts; seasonal engine; detectors F3 and F4; fertilizer rules; push notifications |

## 13. Risks and open questions

### Risks

- **Rules coverage is the hardest part.** It is curation work, not code; start narrow.
- **One probe per zone** can misrepresent a zone. Placement guide, second probe for big zones, learned bands.
- **Controller APIs.** Rachio-only at first limits who can use it; terms and rate limits can change.
- **HTTP-only gateway upload.** Handled by the relay; keep the path read-only and validated.
- **Liability** if Auto mode harms plants or breaks a rule. Advise by default, hard caps, compliance blocks, clear disclaimers.
- **Range.** The WH51 page gives no range figure; test Wi‑Fi at the gateway and radio to the farthest probe in Phase 0.

### Open questions

1. What zones and plants does the school yard really have, and which sprinkler timer runs them? Does it have a flow meter? (Enables detector F4.)
2. Will the school allow a probe and a gateway on the grounds, and is there power and Wi‑Fi (or a hotspot) near the yard?
3. Does the city's residential schedule apply to the school? Ask Fresno's water conservation team, together with the 9 am vs 10 am question.
4. What does the challenge submission need from the app beyond the demo, and when is it due?
