# MPGA: Make Plants Great Again

A soil-moisture app for the Edison High School grounds in Fresno, California. Soil probes report how wet each zone is; MPGA checks that against Fresno's watering rules, the weather and the sprinkler timer's schedule, spots overwatering and broken sprinklers, and turns the fixes into quests with XP and badges.

- **Plan and architecture:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (section 0 is the December 15 demo)
- **Server:** [`server/`](server): Node + TypeScript. Decision core, Fresno rules, simulator, sensor gateway endpoint and data store, Claude features
- **App:** [`app/`](app): Expo (React Native). Yard, Zone, Quests, Rules, Ask MPGA and Sensors screens
- **Content students edit:** [`content/`](content): the yard, plants, quests, badges, rules and Claude's prompts

## Run the demo

You need Node 22 or newer on the laptop (for its built-in SQLite) and the **Expo Go** app on each phone.

```sh
npm install                   # server dependencies (run once)
npm install --prefix app      # app dependencies (run once)

npm run server                # terminal 1: starts MPGA on port 8787
npm run app                   # terminal 2: starts Expo; scan the QR code with Expo Go
```

The server prints its address, for example `App: http://192.168.43.12:8787`. The app finds the server by itself when the phone and laptop are on the same network. If it can't, open Settings (gear icon) and type that address.

To show the app on a projector, press `w` in the Expo terminal to open it in the laptop's browser.

### Turn on Claude

Explanations, Ask MPGA and "Read the city page with Claude" need a Claude API key on the laptop:

```sh
export ANTHROPIC_API_KEY=...   # macOS / Linux
setx ANTHROPIC_API_KEY ...     # Windows (then open a new terminal)
```

Without a key everything else works and those features say they're off. The model is `claude-opus-5-5`; set `MPGA_MODEL` to use another.

### Connect the Ecowitt gateway (when the hardware arrives)

1. Put the laptop, the gateway and the phones on the same network. A phone hotspot works best; school Wi-Fi often blocks devices from talking to each other.
2. In the Ecowitt app (or the gateway's web page): **Weather Services → Customized**, choose **Ecowitt** protocol, server = the laptop's IP, port `8787`, path `/e/edison-demo`, interval 60 seconds.
3. Power the WH51 probes one at a time: the gateway numbers them CH1, CH2, ... in that order. `content/sensors.yaml` says which channel is in which zone, and since when; CH1 is Garden beds.
4. Within a minute the zone's tile shows **LIVE**. Its simulated history is replaced by real readings.
5. Every soil reads differently. Water the probe's soil deeply, wait about an hour, then open the zone and tap **This is full**.

If the laptop has a firewall, allow incoming connections to Node on port 8787.

No hardware yet? `npm run fake-gateway` posts pretend readings the same way the gateway does (`-- --channels 1,2 --pour 3` for two probes and a "watering" after 3 minutes).

### Demo controls

At the bottom of the Yard screen: jump ahead 2 hours or a day, force rain tomorrow, or reset. Resetting (or restarting the server) rebuilds the same two weeks of simulated history, so every rehearsal starts from the same place. Real probe readings are kept.

## Sensor data

Every post from the gateway is kept, exactly as it arrived, in a SQLite file (`server/data/mpga.db` on the laptop; set `MPGA_DATA` to put it elsewhere). From it the server keeps one reading per probe per post, and works out:

- **Which zone** each reading belongs to, from the dated lines in `content/sensors.yaml`. When a probe moves, add a line; its old readings stay with the old zone.
- **Warnings** about the data: reads 0 or 100 (out of the soil or in water), a sudden drop (pulled out), the same value for 3 days (stuck), low battery, the gateway's clock off. A probe that looks wrong shows up in the app as a "Check the probe" quest.
- **Coverage:** how many of the expected readings arrived, per day.

Open **Sensors** (from the Yard's Hardware card or Settings) to see all of this and download spreadsheets: every reading, or hourly or daily averages. The same data is at `/api/sensors`, `/api/sensors/readings?zone=garden&every=1h`, `/api/sensors/export.csv` and `/api/sensors/raw`.

Repeats are skipped (the same gateway time, or less than 10 seconds after the last post). Posts the server can't read are kept with status "error" and the gateway still gets "OK"; after fixing the parser (`server/src/adapters/ecowitt.ts`), `npm run rebuild` re-reads every saved post.

## Suggestions and commands

**MPGA suggests** on the Yard screen lists everything MPGA recommends, with the numbers behind it:

- **Skip** a timer run: it breaks Fresno's rules, rain is coming, or the soil will still be wet enough.
- **Water** a zone that will get too dry before its next run: at 5 am on an allowed day, split into short rounds with soaks when the soil can't soak it up fast enough.
- **Change the timer's minutes** when runs keep starting wet (or keep starting thirsty).
- **Check the probe first** when a real probe's data looks wrong: MPGA gives no other advice for that zone until it's fixed.

Nothing happens until a person taps Approve. Then the command goes through MPGA's safety checks (city rules, 60 minutes per zone per day at most, no watering a full zone or on a freezing day, pauses of 72 hours at most) and to the timer. Under **Hardware → Timer commands** you see each one: waiting, sent, blocked (and why), and finally confirmed by the sensors, or not. A watering still waiting can be cancelled. **Pause 48 h** and **Stop all watering** are always there.

In Ask MPGA, Claude can propose a skip, a watering or a pause; it still needs a person's approval, and the safety checks can refuse it.

The same is available at `/api/recommendations` (and `/api/recommendations/<id>/approve`), `/api/commands`, and `POST /api/commands` with `{"kind": "stop_all"}` or `{"kind": "rain_delay", "hours": 48}`.

Today the commands go to a pretend timer. When the school's controller is known, an adapter for it (`server/src/adapters/`) carries out the same five commands.

## City rules

Fresno's watering rules are in [`content/rules/fresno.yaml`](content/rules/fresno.yaml), each with the city page it came from. MPGA switches between the winter and summer schedules by date on its own.

**Once a week MPGA reads the city's watering page** (the `watch:` list in that file). If the page says the same as last week, nothing else happens. If it changed, Claude reads it and MPGA compares it with its rules. Any difference shows up on the **Rules** screen (and as a notice on the Yard):

- **Days or hours:** Approve or Decline. Approving changes the rule MPGA enforces at once (it's kept on the server; copy it into fresno.yaml too). Anything that would let MPGA water more takes a second tap. Undo goes back to the file.
- **New season dates, or other notices** such as a drought stage: MPGA shows them but can't apply them; edit fresno.yaml.

**Check now** runs it on the spot. Claude only reads the page: whether water may run is always decided by MPGA's own code. Without `ANTHROPIC_API_KEY` the check still notices that the page changed, but can't compare it. `MPGA_RULE_CHECK=0` turns the check off (and `MPGA_OFFLINE=1` does too).

## Hosting (so the sensors are recorded day and night)

The laptop only records while it's on, so MPGA's permanent home is [Fly.io](https://fly.io): the same server, always on (about $5 to $7 a month with its own IP address; it needs a card on file). The gateway posts to it over the school's internet, and the app connects from anywhere.

```sh
# once: install flyctl (https://fly.io/docs/flyctl/install/) and log in
fly auth login
fly apps create mpga-edison                 # pick another name if it's taken, and change "app" in fly.toml
fly volumes create mpga_data --size 1 --region sjc --yes
fly ips allocate-v4 --yes                   # its own address, so the gateway's posts always find it
fly secrets set MPGA_APP_TOKEN=<a long random word for the app> MPGA_GATEWAY_TOKEN=<another for the gateway>
fly secrets set ANTHROPIC_API_KEY=<key>     # turns Claude on: chat, explanations, the weekly rules check

fly deploy                                  # from the repository root; again after every change
```

Then:

- **Gateway:** Customized upload with server `mpga-edison.fly.dev`, port `80`, path `/e/<MPGA_GATEWAY_TOKEN>`, Ecowitt protocol, 60 seconds.
- **App:** in Settings, address `https://mpga-edison.fly.dev` and the `MPGA_APP_TOKEN`. Or put `EXPO_PUBLIC_MPGA_SERVER=https://mpga-edison.fly.dev` and `EXPO_PUBLIC_MPGA_TOKEN=...` in `app/.env` (never commit that file).
- **Check it:** `npm run fake-gateway -- --url http://mpga-edison.fly.dev/e/<MPGA_GATEWAY_TOKEN> --count 3`, then open Sensors.

On the hosted server the demo controls are off (`MPGA_DEMO=0` in `fly.toml`), and the database lives on the `/data` volume, so it survives restarts and deploys.

One thing to check at school: the network must let the gateway reach the internet on port 80 (plain http: the gateway can't do https). If the Sensors screen never sees a post, try the gateway on a phone hotspot to tell a blocked network from a typo.

## For students: what you can change

| File | What it controls |
|---|---|
| `content/yard.yaml` | Zone names, plants, soil, sprinklers, flow, minutes (and an optional `max_minutes`), the timer schedule |
| `content/sensors.yaml` | Which probe (channel) is in which zone, since when, how deep |
| `content/plants.yaml` | Plant types, how deep their roots go, how dry they may get; soils and how fast they soak up water |
| `content/quests.yaml` | Quest titles, steps and XP |
| `content/badges.yaml` | Level names, XP needed, badge wording |
| `content/rules/fresno.yaml` | Fresno's watering rules, with sources, and the city pages MPGA checks each week |
| `content/prompts/*.md` | What Claude is told when it explains, chats or reads rules |
| `app/src/lib/theme.ts` | The app's colors |

Restart the server after changing a content file. If a file has a mistake, the server says which line and why instead of starting.

## Tests

```sh
npm test          # server tests: rules, detectors, planner, quests, gateway, sensor data, suggestions, safety, commands, city rules check, weather
npm run typecheck # server types
npm run typecheck --prefix app
```
