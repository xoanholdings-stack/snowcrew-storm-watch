#!/usr/bin/env node
// Storm watch: checks the U.S. National Weather Service forecast for a list of cities and says when
// snow is coming in the next few days, so posts, crews and press pitches can go out early.
// Built for SnowCrew (getsnowcrew.com), a snow-shoveling app; works for any U.S. city.
//
//   storm-watch                              what's in the forecast, city by city
//   storm-watch --config cities.json         your own cities (see cities.example.json)
//   storm-watch --state <file>               also says which storms are new since last time
//   storm-watch --state <file> --record nyc:2026-12-03,boston:2026-12-03
//                                            remembers storms you've already acted on
//   --min-inches 1    smallest storm worth reporting (default 1 inch)
//   --days 3          how many days ahead to look (default 3; today is day 0)
//   --cities nyc,boston
//   --json            machine-readable output
//
// It only reads the public forecast at api.weather.gov; it never posts or sends anything.
// Set STORM_WATCH_USER_AGENT to identify your app to the Weather Service, as it asks.
import { readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const CITIES = [
  {
    key: 'nyc', name: 'New York City', lat: 40.7812, lon: -73.9665,
    page: 'https://getsnowcrew.com/snow-removal/new-york/new-york-city',
    guide: 'https://getsnowcrew.com/blog/nyc-sidewalk-snow-removal-rules',
  },
  {
    key: 'boston', name: 'Boston', lat: 42.3601, lon: -71.0589,
    page: 'https://getsnowcrew.com/snow-removal/massachusetts/boston',
    guide: 'https://getsnowcrew.com/blog/boston-snow-removal-guide',
  },
  {
    key: 'chicago', name: 'Chicago', lat: 41.8781, lon: -87.6298,
    page: 'https://getsnowcrew.com/snow-removal/illinois/chicago',
    guide: 'https://getsnowcrew.com/blog/chicago-snow-removal-guide',
  },
];

const MM_PER_INCH = 25.4;
const HOUR = 3600_000;
const USER_AGENT = process.env.STORM_WATCH_USER_AGENT || 'storm-watch/1.0 (+https://github.com/xoanholdings-stack/snowcrew-storm-watch)';

/** Reads and checks a cities file: a JSON array of { key, name, lat, lon, page?, guide? }. */
export function parseCities(json) {
  const list = JSON.parse(json);
  if (!Array.isArray(list) || !list.length) throw new Error('The cities file must be a non-empty JSON array');
  const keys = new Set();
  return list.map((c, i) => {
    const where = `city ${i + 1}`;
    if (!c || typeof c.key !== 'string' || !/^[a-z0-9-]+$/.test(c.key)) throw new Error(`${where}: "key" must be lowercase letters, digits or dashes`);
    if (keys.has(c.key)) throw new Error(`${where}: key "${c.key}" is used twice`);
    keys.add(c.key);
    if (typeof c.name !== 'string' || !c.name.trim()) throw new Error(`${where}: "name" is missing`);
    if (typeof c.lat !== 'number' || c.lat < -90 || c.lat > 90) throw new Error(`${where}: "lat" must be a number between -90 and 90`);
    if (typeof c.lon !== 'number' || c.lon < -180 || c.lon > 180) throw new Error(`${where}: "lon" must be a number between -180 and 180`);
    for (const field of ['page', 'guide']) {
      if (c[field] != null && typeof c[field] !== 'string') throw new Error(`${where}: "${field}" must be a link`);
    }
    return { key: c.key, name: c.name, lat: c.lat, lon: c.lon, page: c.page ?? null, guide: c.guide ?? null };
  });
}

/** "PT6H", "P1D", "P1DT12H" -> hours. */
export function durationHours(text) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?)?$/.exec(text);
  if (!m) throw new Error(`Unexpected duration: ${text}`);
  return Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0);
}

/** The calendar date (YYYY-MM-DD) of a moment in a time zone. */
export function localDate(ms, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
}

/** Splits each forecast block ("2026-12-03T06:00:00+00:00/PT6H") hour by hour into local days. */
export function spreadByDay(values, timeZone, combine = 'sum') {
  const days = new Map();
  for (const { validTime, value } of values) {
    if (value == null) continue;
    const [start, duration] = validTime.split('/');
    const hours = Math.max(1, durationHours(duration));
    const startMs = Date.parse(start);
    for (let h = 0; h < hours; h++) {
      const day = localDate(startMs + h * HOUR, timeZone);
      const prev = days.get(day) ?? 0;
      days.set(day, combine === 'sum' ? prev + value / hours : Math.max(prev, value));
    }
  }
  return days;
}

/** The whole-day difference between two YYYY-MM-DD dates. */
export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / (24 * HOUR));
}

/**
 * Groups snowy days next to each other into storms, keeping those with at least `minInches`
 * that start within `maxDays` of today.
 */
export function findStorms({ snowMm, chance, today, minInches, maxDays }) {
  const days = [...snowMm.keys()].filter((d) => daysBetween(today, d) >= 0).sort();
  const storms = [];
  let current = null;
  for (const day of days) {
    const inches = snowMm.get(day) / MM_PER_INCH;
    if (inches >= 0.1) {
      if (current && daysBetween(current.days.at(-1), day) === 1) current.days.push(day);
      else storms.push((current = { days: [day] }));
    } else current = null;
  }
  return storms
    .map((s) => {
      const inches = s.days.reduce((sum, d) => sum + snowMm.get(d) / MM_PER_INCH, 0);
      return {
        start: s.days[0],
        days: s.days,
        inches: Math.round(inches * 10) / 10,
        byDay: Object.fromEntries(s.days.map((d) => [d, Math.round((snowMm.get(d) / MM_PER_INCH) * 10) / 10])),
        chance: Math.max(...s.days.map((d) => chance.get(d) ?? 0)),
        daysAway: daysBetween(today, s.days[0]),
      };
    })
    .filter((s) => s.inches >= minInches && s.daysAway <= maxDays);
}

/**
 * Whether a storm is new since you last acted: nothing recorded for this city on these days (or the
 * day before, for a storm already under way), or the forecast is now at least double and 4+ inches more.
 */
export function isNew(storm, cityKey, state) {
  const seen = Object.entries(state).find(([key]) => {
    const [city, start] = key.split(':');
    return city === cityKey && daysBetween(storm.start, start) >= -1 && daysBetween(start, storm.days.at(-1)) >= 0;
  })?.[1];
  if (!seen) return true;
  return storm.inches >= seen.inches * 2 && storm.inches - seen.inches >= 4;
}

async function getJson(url) {
  let lastError;
  for (const wait of [0, 2000, 5000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/geo+json' },
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) return await res.json();
      lastError = new Error(`${res.status} from ${url}`);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export async function checkCity(city, { minInches, maxDays }) {
  const point = await getJson(`https://api.weather.gov/points/${city.lat},${city.lon}`);
  const { forecastGridData, forecast, timeZone } = point.properties;
  const [grid, periods] = await Promise.all([getJson(forecastGridData), getJson(forecast)]);
  const g = grid.properties;
  if (g.snowfallAmount.uom !== 'wmoUnit:mm') throw new Error(`Snowfall came in ${g.snowfallAmount.uom}, not mm`);
  const snowMm = spreadByDay(g.snowfallAmount.values, timeZone);
  const chance = spreadByDay(g.probabilityOfPrecipitation.values, timeZone, 'max');
  const today = localDate(Date.now(), timeZone);
  const storms = findStorms({ snowMm, chance, today, minInches, maxDays }).map((storm) => ({
    ...storm,
    // The forecaster's own words for the periods that mention snow, e.g. "Thursday Night: Snow likely...".
    forecast: periods.properties.periods
      .filter((p) => /snow|flurr|wintry|sleet/i.test(p.detailedForecast) && storm.days.includes(p.startTime.slice(0, 10)))
      .map((p) => `${p.name}: ${p.detailedForecast}`),
  }));
  return { ...city, timeZone, today, updated: g.updateTime, storms };
}

function parseArgs(argv) {
  const args = { minInches: 1, maxDays: 3, cities: null, config: null, state: null, record: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '--min-inches') args.minInches = Number(argv[++i]);
    else if (a === '--days') args.maxDays = Number(argv[++i]);
    else if (a === '--cities') args.cities = argv[++i].split(',');
    else if (a === '--config') args.config = argv[++i];
    else if (a === '--state') args.state = argv[++i];
    else if (a === '--record') args.record = argv[++i].split(',');
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`Unknown option: ${a} (try --help)`);
  }
  return args;
}

function readState(path) {
  if (!path || !existsSync(path)) return {};
  return JSON.parse(readFileSync(path, 'utf8'));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 18).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return;
  }
  const allCities = args.config ? parseCities(readFileSync(args.config, 'utf8')) : CITIES;
  const cities = allCities.filter((c) => !args.cities || args.cities.includes(c.key));
  const results = await Promise.all(cities.map((city) => checkCity(city, args).catch((error) => ({ ...city, error: String(error.message ?? error) }))));
  const state = readState(args.state);

  if (args.record) {
    if (!args.state) throw new Error('--record needs --state <file>');
    for (const key of args.record) {
      const [cityKey, start] = key.split(':');
      const storm = results.find((r) => r.key === cityKey)?.storms?.find((s) => s.start === start);
      state[key] = { inches: storm?.inches ?? 0, recorded: new Date().toISOString() };
    }
    // Forget storms that are more than two weeks old.
    for (const key of Object.keys(state)) {
      if (daysBetween(key.split(':')[1], new Date().toISOString().slice(0, 10)) > 14) delete state[key];
    }
    writeFileSync(args.state, JSON.stringify(state, null, 2) + '\n');
    console.log(`Recorded ${args.record.join(', ')} in ${args.state}`);
    return;
  }

  for (const r of results) for (const s of r.storms ?? []) s.isNew = isNew(s, r.key, state);
  if (args.json) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }
  const when = (s) => (s.daysAway === 0 ? 'starting today' : s.daysAway === 1 ? 'starting tomorrow' : `in ${s.daysAway} days`);
  for (const r of results) {
    console.log(`\n${r.name}`);
    if (r.error) {
      console.log(`  Couldn't get the forecast: ${r.error}`);
      continue;
    }
    if (!r.storms.length) {
      console.log(`  No storm of ${args.minInches}+ inch in the next ${args.maxDays} days (forecast updated ${r.updated}).`);
      continue;
    }
    for (const s of r.storms) {
      const tag = s.isNew ? 'NEW STORM' : 'already covered';
      console.log(`  ${tag} [${r.key}:${s.start}]: about ${s.inches} in, ${when(s)} (${s.days.join(', ')}), up to ${s.chance}% chance of precipitation`);
      console.log(`    by day: ${Object.entries(s.byDay).map(([d, i]) => `${d} ${i} in`).join(', ')}`);
      for (const line of s.forecast) console.log(`    ${line}`);
      if (r.page) console.log(`    page: ${r.page}`);
      if (r.guide) console.log(`    guide: ${r.guide}`);
    }
  }
  const fresh = results.flatMap((r) => (r.storms ?? []).filter((s) => s.isNew).map((s) => `${r.key}:${s.start}`));
  console.log(`\nNew storms: ${fresh.length ? fresh.join(', ') : 'none'}`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (isMain) {
  main().catch((error) => {
    console.error(error.message ?? error);
    process.exit(1);
  });
}
