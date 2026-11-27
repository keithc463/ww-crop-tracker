import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cleanText, number, pageOffsetMin, parseMarket } from '../src/parse.js';
import { COPIED, marketplacePage } from './fixtures.js';

test('reads numbers as the game writes them', () => {
  assert.equal(number('41,040'), 41040);
  assert.equal(number(cleanText('‭−‭1,234‬‬')), -1234);
  assert.equal(number('2×'), null);
  assert.equal(cleanText('[02 Iron](https://example/x)'), '02 Iron');
});

test('reads a marketplace page: village, stock, crop tooltip, deliveries', () => {
  // Saved 40 seconds after copying.
  const m = parseMarket(marketplacePage(), COPIED + 40);
  assert.deepEqual(m.warnings, []);
  assert.deepEqual([m.player, m.village, m.x, m.y, m.pastedAt, m.offsetMin], ['Erin', 'WW Alpha', 35, -91, COPIED, 0]);
  assert.deepEqual(m.stock, {
    warehouse: 205_700,
    granary: 480_000,
    resources: [4_582, 950, 14_219, 211_707],
    cropPerHour: -108_378,
    cropRateKnown: true,
  });
  // The delivered row and the trip home are left out; the 2× and 3× runs each count.
  assert.deepEqual(
    m.deliveries.map((d) => [d.fromPlayer, d.resources[3], d.arrivesAt - COPIED]),
    [
      ['Alice', 54_984, 33],
      ['Bob', 104_326, 99],
      ['Carol', 51_750, 21 * 60 + 5],
      ['Dave', 72_000, 59 * 60 + 36],
      ['Bob', 104_326, 3600 + 7 * 60 + 41],
      ['Carol', 51_750, 3600 + 12 * 60 + 37],
    ],
  );
  // Adds up to the page's "Expected total" of crop.
  assert.equal(
    m.deliveries.reduce((sum, d) => sum + d.resources[3], 0),
    439_136,
  );
  assert.equal(m.deliveries[0].fromVillage, '04 North');
});

test('reads deliveries whose four numbers are glued on one line', () => {
  const m = parseMarket(marketplacePage({ glued: true }), COPIED);
  assert.equal(m.deliveries.length, 6);
  assert.deepEqual(m.deliveries[0].resources, [0, 0, 0, 54_984]);
});

test('without the crop tooltip the crop per hour is unknown, with a hint', () => {
  const m = parseMarket(marketplacePage({ tooltip: false }), COPIED);
  assert.equal(m.stock.cropRateKnown, false);
  assert.equal(m.stock.cropPerHour, 6_540);
  assert.ok(m.warnings.some((w) => w.includes('Empty in')));
});

test('the paste moment ignores the clock hour', () => {
  // Saved ten minutes after copying, or with the clock an hour off: the same moment.
  assert.equal(parseMarket(marketplacePage(), COPIED + 600).pastedAt, COPIED);
  const shifted = marketplacePage().replace('Server time: 14:03:42', 'Server time: 15:03:42');
  assert.equal(parseMarket(shifted, COPIED + 40).pastedAt, COPIED);
});

test('reads the time zone', () => {
  assert.equal(pageOffsetMin('Server time: 0:10:09 (UTC +01:00)'), 60);
  assert.equal(pageOffsetMin('Server time: 0:10:09 (UTC -05:30)'), -330);
  assert.equal(pageOffsetMin('Server time: 14:03:42 (UTC)'), 0);
  assert.equal(pageOffsetMin('Server time: 14:03:42'), null);
});

test('other text is refused with a hint', () => {
  const m = parseMarket('hello', COPIED);
  assert.equal(m.isMarket, false);
  assert.ok(m.warnings.some((w) => w.includes('Send resources')));
});
