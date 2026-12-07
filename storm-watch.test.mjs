// node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { durationHours, spreadByDay, findStorms, isNew, daysBetween, parseCities } from './storm-watch.mjs';

const NY = 'America/New_York';

test('reads forecast block lengths', () => {
  assert.equal(durationHours('PT6H'), 6);
  assert.equal(durationHours('P1D'), 24);
  assert.equal(durationHours('P1DT12H'), 36);
  assert.throws(() => durationHours('6 hours'));
});

test('splits a block that crosses local midnight between the two days', () => {
  // 03:00Z-09:00Z on Dec 3 is 10 PM Dec 2 to 4 AM Dec 3 in New York: 2 hours and 4 hours.
  const days = spreadByDay([{ validTime: '2026-12-03T03:00:00+00:00/PT6H', value: 60 }], NY);
  assert.equal(days.get('2026-12-02'), 20);
  assert.equal(days.get('2026-12-03'), 40);
});

test('keeps the highest chance of precipitation for a day', () => {
  const days = spreadByDay(
    [
      { validTime: '2026-12-03T12:00:00+00:00/PT3H', value: 40 },
      { validTime: '2026-12-03T15:00:00+00:00/PT3H', value: 90 },
    ],
    NY,
    'max',
  );
  assert.equal(days.get('2026-12-03'), 90);
});

test('joins snowy days next to each other into one storm and skips small ones', () => {
  const inch = 25.4;
  const snowMm = new Map([
    ['2026-11-26', 0],
    ['2026-11-27', 0.5 * inch], // a half-inch dusting: too small
    ['2026-11-28', 0],
    ['2026-11-29', 3 * inch],
    ['2026-11-30', 2 * inch],
    ['2026-12-01', 0],
    ['2026-12-03', 6 * inch], // too far out
  ]);
  const chance = new Map([['2026-11-29', 70], ['2026-11-30', 85]]);
  const storms = findStorms({ snowMm, chance, today: '2026-11-26', minInches: 1, maxDays: 3 });
  assert.equal(storms.length, 1);
  assert.deepEqual(storms[0].days, ['2026-11-29', '2026-11-30']);
  assert.equal(storms[0].inches, 5);
  assert.equal(storms[0].chance, 85);
  assert.equal(storms[0].daysAway, 3);
});

test('ignores snow from days already past', () => {
  const snowMm = new Map([['2026-11-25', 100], ['2026-11-26', 0]]);
  assert.deepEqual(findStorms({ snowMm, chance: new Map(), today: '2026-11-26', minInches: 1, maxDays: 3 }), []);
});

test('a storm is new once, and again only if it grows a lot', () => {
  const state = { 'nyc:2026-12-03': { inches: 3 } };
  const storm = (inches, days = ['2026-12-03', '2026-12-04']) => ({ inches, start: days[0], days });
  assert.equal(isNew(storm(3), 'boston', state), true);
  assert.equal(isNew(storm(5), 'nyc', state), false);
  assert.equal(isNew(storm(8), 'nyc', state), true);
  // The same storm the next morning, once its first day has passed.
  assert.equal(isNew(storm(3, ['2026-12-04']), 'nyc', state), false);
  // A storm that starts a day earlier than first forecast.
  assert.equal(isNew(storm(3, ['2026-12-02', '2026-12-03']), 'nyc', state), false);
  // A different storm a week later.
  assert.equal(isNew(storm(3, ['2026-12-10']), 'nyc', state), true);
});

test('counts days across month ends', () => {
  assert.equal(daysBetween('2026-11-30', '2026-12-02'), 2);
});

test('reads the example cities file', () => {
  const cities = parseCities(readFileSync(new URL('./cities.example.json', import.meta.url), 'utf8'));
  assert.ok(cities.length >= 2);
  for (const c of cities) {
    assert.match(c.key, /^[a-z0-9-]+$/);
    assert.equal(typeof c.lat, 'number');
    assert.equal(typeof c.lon, 'number');
  }
});

test('rejects bad cities files with a clear message', () => {
  assert.throws(() => parseCities('[]'), /non-empty/);
  assert.throws(() => parseCities('[{"key":"Denver","name":"Denver","lat":39.7,"lon":-105}]'), /lowercase/);
  assert.throws(() => parseCities('[{"key":"den","name":"Denver","lat":"39.7","lon":-105}]'), /"lat"/);
  assert.throws(
    () => parseCities('[{"key":"den","name":"Denver","lat":39.7,"lon":-105},{"key":"den","name":"Denver 2","lat":39.7,"lon":-105}]'),
    /used twice/,
  );
  assert.deepEqual(parseCities('[{"key":"den","name":"Denver","lat":39.74,"lon":-104.99}]'), [
    { key: 'den', name: 'Denver', lat: 39.74, lon: -104.99, page: null, guide: null },
  ]);
});
