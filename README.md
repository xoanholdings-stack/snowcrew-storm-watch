# storm-watch

Know when snow is coming to the cities you care about, a few days before it lands.

`storm-watch` reads the free U.S. National Weather Service forecast (api.weather.gov) for a list of
cities and tells you, city by city, whether a storm of an inch or more is due in the next few days:
how much, on which days, the chance of precipitation, and the forecaster's own words. It can also
remember which storms you've already acted on, so a daily run only flags the new ones.

It was built for [SnowCrew](https://getsnowcrew.com), a snow-shoveling app, to get posts, crews and
press pitches out before a storm instead of during it. It's useful to anyone whose work follows the
snow: shoveling and plowing businesses, property managers, local news, school and event planners.

- No API key, no account, no dependencies: one file, Node 20 or later.
- U.S. locations only (that's what the Weather Service covers).
- Read-only: it never posts or sends anything.

## Quick start

```sh
git clone https://github.com/xoanholdings-stack/snowcrew-storm-watch.git
cd snowcrew-storm-watch
node storm-watch.mjs
```

Or run it straight from GitHub:

```sh
npx github:xoanholdings-stack/snowcrew-storm-watch
```

Example output:

```
New York City
  NEW STORM [nyc:2026-12-14]: about 4.2 in, in 2 days (2026-12-14, 2026-12-15), up to 80% chance of precipitation
    by day: 2026-12-14 2.9 in, 2026-12-15 1.3 in
    Sunday Night: Snow likely, mainly after 11pm. Low around 28. New snow accumulation of 2 to 4 inches possible.

Boston
  No storm of 1+ inch in the next 3 days (forecast updated 2026-12-12T09:41:23+00:00).

New storms: nyc:2026-12-14
```

## Your own cities

Copy `cities.example.json` to `cities.json`, edit it, and pass it in:

```sh
node storm-watch.mjs --config cities.json
```

Each city needs a short `key` (lowercase letters, digits, dashes), a `name`, and its `lat` and `lon`.
`page` and `guide` are optional links printed next to a storm (for example, your page for that city).

```json
[
  { "key": "denver", "name": "Denver", "lat": 39.7392, "lon": -104.9903 },
  { "key": "minneapolis", "name": "Minneapolis", "lat": 44.9778, "lon": -93.265, "page": "https://example.com/minneapolis" }
]
```

Without `--config` it uses the three cities SnowCrew started with: New York City, Boston and Chicago.

## Options

| Option | What it does |
| --- | --- |
| `--config <file>` | Your cities file (see above). |
| `--cities nyc,boston` | Only these keys from the list. |
| `--min-inches 1` | Smallest storm worth reporting, in inches (default 1). |
| `--days 3` | How many days ahead to look; today is day 0 (default 3). |
| `--state <file>` | A small JSON file that remembers storms you've acted on; storms in it are marked "already covered". |
| `--record nyc:2026-12-14,...` | With `--state`: remember these storms (city key and start date, as printed in brackets). |
| `--json` | Machine-readable output for scripts. |
| `--help` | Show the usage. |

## Running it every day

The typical setup: run it each morning, act on anything marked `NEW STORM`, then record it so
tomorrow's run doesn't flag it again.

```sh
node storm-watch.mjs --config cities.json --state storms.state.json
# ... after you've made your posts / lined up crews:
node storm-watch.mjs --config cities.json --state storms.state.json --record nyc:2026-12-14
```

A storm counts as new again if its forecast later grows to at least double and by 4 or more inches.
Recorded storms are forgotten after two weeks. Schedule the first command with cron, Windows Task
Scheduler, or anything else that runs a command on a timer.

## How it works

For each city it asks api.weather.gov for the forecast grid, spreads the snowfall and precipitation
chance blocks hour by hour into local calendar days (in the city's own time zone), joins snowy days
that are next to each other into one storm, and keeps storms of at least `--min-inches` that start
within `--days`. Forecast text comes from the Weather Service's own period forecasts.

The Weather Service asks API users to identify their app. Set `STORM_WATCH_USER_AGENT` to something
like `my-company-storm-watch (you@example.com)` if you run it regularly. Forecasts change, sometimes a
lot, inside three days; treat the numbers as a heads-up, not a promise.

## Tests

```sh
npm test
```

## License

MIT. Made by [SnowCrew](https://getsnowcrew.com), the app where you post your snow job, set your
price, and a shoveler nearby books it.
