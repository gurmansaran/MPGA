# MPGA: Make Plants Great Again

A soil-moisture app for the Edison High School grounds in Fresno, California. Soil probes report how wet each zone is; MPGA checks that against Fresno's watering rules, the weather and the sprinkler timer's schedule, spots overwatering and broken sprinklers, and turns the fixes into quests with XP and badges.

- **Plan and architecture:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (section 0 is the December 15 demo)
- **Server:** [`server/`](server): Node + TypeScript. Decision core, Fresno rules, simulator, sensor gateway endpoint, Claude features
- **App:** [`app/`](app): Expo (React Native). Yard, Zone, Quests, Rules and Ask MPGA screens
- **Content students edit:** [`content/`](content): the yard, plants, quests, badges, rules and Claude's prompts

## Run the demo

You need Node 20 or newer on the laptop and the **Expo Go** app on each phone.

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
3. Power the WH51 probes one at a time: the gateway numbers them CH1, CH2, ... in that order. `content/yard.yaml` says which channel belongs to which zone (`sensor_channel`); CH1 is Garden beds.
4. Within a minute the zone's tile shows **LIVE**. Its simulated history is replaced by real readings.
5. Every soil reads differently. Water the probe's soil deeply, wait about an hour, then open the zone and tap **This is full**.

If the laptop has a firewall, allow incoming connections to Node on port 8787.

### Demo controls

At the bottom of the Yard screen: jump ahead 2 hours or a day, force rain tomorrow, or reset. Resetting (or restarting the server) rebuilds the same two weeks of simulated history, so every rehearsal starts from the same place.

## For students: what you can change

| File | What it controls |
|---|---|
| `content/yard.yaml` | Zone names, plants, soil, sprinklers, flow, minutes, sensor channels, the timer schedule |
| `content/plants.yaml` | Plant types, how deep their roots go, how dry they may get |
| `content/quests.yaml` | Quest titles, steps and XP |
| `content/badges.yaml` | Level names, XP needed, badge wording |
| `content/rules/fresno.yaml` | Fresno's watering rules, with sources |
| `content/prompts/*.md` | What Claude is told when it explains, chats or reads rules |
| `app/src/lib/theme.ts` | The app's colors |

Restart the server after changing a content file. If a file has a mistake, the server says which line and why instead of starting.

## Tests

```sh
npm test          # server tests: rules, detectors, planner, quests, gateway, weather
npm run typecheck # server types
npm run typecheck --prefix app
```
