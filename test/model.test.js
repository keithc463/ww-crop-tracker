import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  applyPaste,
  cropAt,
  cropTimeline,
  granaryFull,
  packShare,
  recordDeliveries,
  senders,
  sentSoFar,
  starvesAt,
  unpackShare,
} from '../src/model.js';
import { parseMarket } from '../src/parse.js';
import { COPIED, marketplacePage } from './fixtures.js';

const delivery = (arrivesAt, crop, fromPlayer = 'Fez', fromVillage = '00') => ({
  fromVillage,
  fromPlayer,
  resources: [0, 0, 0, crop],
  arrivesAt,
});
const ww = (crop, cropPerHour, deliveries = [delivery(200, 300), delivery(300, 300)], known = true) => ({
  x: 1,
  y: 2,
  name: 'WW',
  cropPerHour: null,
  history: [],
  market: {
    pastedAt: 100,
    stock: { warehouse: 1000, granary: 1000, resources: [0, 0, 0, crop], cropPerHour, cropRateKnown: known },
    deliveries,
  },
});

test('draws the granary: upkeep, deliveries, empty and full', () => {
  // -3600/h = 1 a second: empty at 150, +300 at 200, +300 at 300.
  assert.deepEqual(cropTimeline(ww(50, -3600), 400), [
    { t: 100, crop: 50 },
    { t: 150, crop: 0 },
    { t: 200, crop: 0 },
    { t: 200, crop: 300 },
    { t: 300, crop: 200 },
    { t: 300, crop: 500 },
    { t: 400, crop: 400 },
  ]);
  assert.deepEqual(cropTimeline(ww(850, 3600), 400).slice(0, 4), [
    { t: 100, crop: 850 },
    { t: 200, crop: 950 },
    { t: 200, crop: 1000 },
    { t: 300, crop: 1000 },
  ]);
  const points = cropTimeline(ww(50, -3600), 400);
  assert.equal(cropAt(points, 125), 25);
  assert.equal(cropAt(points, 350), 450);
});

test('a typed crop per hour wins over the paste', () => {
  const unknown = ww(50, 6540, [delivery(200, 300)], false);
  assert.equal(starvesAt(unknown), null);
  assert.equal(starvesAt({ ...unknown, cropPerHour: -3600 }), 150);
});

test('tells when troops starve and when the granary is full', () => {
  assert.equal(starvesAt(ww(50, -3600)), 150);
  // 150 crop: 50 left at 200, +300 → 350 at 200, 250 at 300, +300 → 550, empty at 850.
  assert.equal(starvesAt(ww(150, -3600)), 850);
  assert.equal(starvesAt(ww(50, 3600)), null);
  // 850 + 300 at 200 = 1,150: 150 won't fit.
  assert.deepEqual(granaryFull(ww(850, 0)), { at: 200, delivery: true, lost: 150 });
  assert.deepEqual(granaryFull(ww(900, 3600)), { at: 200, delivery: false, lost: 0 });
  assert.equal(granaryFull(ww(0, -3600)), null);
});

test("lists who's sending crop on the paste", () => {
  const market = {
    deliveries: [delivery(150, 500), delivery(400, 1000, 'Fez', '03'), delivery(500, 1000, 'Fez', '03'), delivery(450, 4000, 'Hego', '02')],
  };
  assert.deepEqual(senders(market, 300), [
    { player: 'Hego', villages: ['02'], coming: 4000, deliveries: 1, next: 450, last: 450, arrived: 0 },
    { player: 'Fez', villages: ['00', '03'], coming: 2000, deliveries: 2, next: 400, last: 500, arrived: 500 },
  ]);
});

test('keeps each delivery once in the history and adds up who sent what', () => {
  const first = { deliveries: [delivery(200, 500), delivery(900, 500), delivery(1600, 500)] };
  let { history, added } = recordDeliveries([], first);
  assert.equal(added, 3);
  // A later paste: the same runs a second off, plus a new sender.
  ({ history, added } = recordDeliveries(history, { deliveries: [delivery(901, 500), delivery(1599, 500), delivery(1000, 4000, 'Hego')] }));
  assert.equal(added, 1);
  assert.deepEqual(
    history.map((h) => [h.player, h.at]),
    [
      ['Fez', 200],
      ['Fez', 900],
      ['Hego', 1000],
      ['Fez', 1600],
    ],
  );
  // A day after 900: the deliveries at 1000 and 1600 are within the last 24 hours.
  const now = 900 + 86_400;
  assert.deepEqual(sentSoFar(history, now), [
    { player: 'Hego', villages: ['00'], day: 4000, week: 4000, total: 4000, deliveries: 1, last: 1000 },
    { player: 'Fez', villages: ['00'], day: 500, week: 1500, total: 1500, deliveries: 3, last: 1600 },
  ]);
});

test('a paste adds or updates its WW', () => {
  const parsed = parseMarket(marketplacePage(), COPIED);
  const first = applyPaste([], parsed);
  assert.equal(first.isNew, true);
  assert.deepEqual([first.ww.name, first.ww.x, first.ww.y, first.added], ['WW Alpha', 35, -91, 6]);
  // The same paste again: the WW is updated, nothing added to its history.
  const again = applyPaste(first.wws, parseMarket(marketplacePage(), COPIED + 60));
  assert.deepEqual([again.isNew, again.added, again.wws.length], [false, 0, 1]);
  // A page without the village's coordinates needs them typed.
  const noVillage = { ...parsed, x: null, y: null };
  assert.ok(applyPaste([], noVillage).error);
  assert.equal(applyPaste([], noVillage, { x: 5, y: 6 }).ww.x, 5);
});

test('a share link carries the paste and who sent what', () => {
  const { wws } = applyPaste([], parseMarket(marketplacePage(), COPIED));
  const now = COPIED + 7200;
  const shared = unpackShare(JSON.parse(JSON.stringify(packShare(wws, now))));
  assert.equal(shared.sharedAt, now);
  const [w] = shared.wws;
  assert.deepEqual([w.name, w.x, w.y], ['WW Alpha', 35, -91]);
  assert.deepEqual(w.market.stock, wws[0].market.stock);
  assert.deepEqual(w.market.deliveries, wws[0].market.deliveries);
  assert.deepEqual(w.sent, sentSoFar(wws[0].history, now));
  assert.equal(unpackShare({ v: 99 }), null);
});
