// The WW crop tracker's calculations: pure functions, no browser needed.
//
// A WW is { x, y, name, cropPerHour, market, history }:
// - `market`: the latest marketplace paste of the WW (parse.js), or null;
// - `cropPerHour`: typed by hand (negative: eats more than it grows), used instead of the
//   paste's; null: the paste's;
// - `history`: every crop delivery seen on its pastes, { player, village, crop, at }, kept until
//   cleared; a delivery seen again on a later paste is kept once.
// A shared WW (opened from a share link) has `sent` (who sent what, as summed when shared)
// instead of `history`.

/** Arrivals worked out from two pastes of the same delivery may differ by this much. */
export const SAME_DELIVERY_SECONDS = 3;

/** The paste's stock with the typed crop per hour in place of its own. null without a stock. */
export function effectiveStock(ww) {
  const stock = ww.market?.stock;
  if (!stock) {
    return null;
  }
  return ww.cropPerHour === null || ww.cropPerHour === undefined
    ? stock
    : { ...stock, cropPerHour: ww.cropPerHour, cropRateKnown: true };
}

/** Crop per second used for the WW: only when known (tooltip or typed), else 0. */
function perSecond(stock) {
  return stock.cropRateKnown ? stock.cropPerHour / 3600 : 0;
}

/**
 * The granary over time from the paste until `until` (unix seconds): crop per hour moves it,
 * each delivery's crop lifts it when it lands, and it stays between 0 and the granary. Points at
 * every change of direction, so straight lines between them are exact. [] without a stock.
 */
export function cropTimeline(ww, until) {
  const stock = effectiveStock(ww);
  if (!stock) {
    return [];
  }
  const cap = stock.granary;
  const rate = perSecond(stock);
  let t = ww.market.pastedAt;
  let crop = Math.min(cap, Math.max(0, stock.resources[3]));
  const points = [{ t, crop }];
  const runTo = (to) => {
    if (to <= t) {
      return;
    }
    const limit = rate < 0 ? 0 : cap;
    if (rate !== 0 && crop !== limit) {
      const reachedAt = t + (limit - crop) / rate;
      if (reachedAt < to) {
        points.push({ t: reachedAt, crop: limit });
      }
    }
    crop = Math.min(cap, Math.max(0, crop + (to - t) * rate));
    t = to;
    points.push({ t, crop });
  };
  for (const d of ww.market.deliveries) {
    if (d.arrivesAt > until) {
      break;
    }
    runTo(d.arrivesAt);
    crop = Math.min(cap, crop + d.resources[3]);
    points.push({ t, crop });
  }
  runTo(until);
  return points;
}

/** Where the crop line is at `t` (straight between points). null without points. */
export function cropAt(points, t) {
  if (!points.length) {
    return null;
  }
  if (t <= points[0].t) {
    return points[0].crop;
  }
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (t <= b.t) {
      return b.t === a.t ? b.crop : a.crop + ((b.crop - a.crop) * (t - a.t)) / (b.t - a.t);
    }
  }
  return points[points.length - 1].crop;
}

/**
 * When the granary runs empty and troops start to starve (unix seconds): crop when pasted,
 * losing the crop per hour, each delivery's crop added when it lands (only what fits).
 * null without a stock, without a known crop per hour, or when it doesn't shrink.
 */
export function starvesAt(ww) {
  const stock = effectiveStock(ww);
  if (!stock || !stock.cropRateKnown || stock.cropPerHour >= 0) {
    return null;
  }
  const loss = -stock.cropPerHour / 3600;
  let crop = stock.resources[3];
  let at = ww.market.pastedAt;
  for (const d of ww.market.deliveries) {
    const empty = at + crop / loss;
    if (empty <= d.arrivesAt) {
      return empty;
    }
    crop = Math.min(stock.granary, crop - (d.arrivesAt - at) * loss + d.resources[3]);
    at = d.arrivesAt;
  }
  return at + crop / loss;
}

/**
 * When the granary is first full: { at, delivery, lost } (a delivery that doesn't fit, with how
 * much won't; else growing crop filling it). null if it never is.
 */
export function granaryFull(ww) {
  const stock = effectiveStock(ww);
  if (!stock) {
    return null;
  }
  const cap = stock.granary;
  const rate = perSecond(stock);
  let level = stock.resources[3];
  let at = ww.market.pastedAt;
  for (const d of ww.market.deliveries) {
    if (rate > 0 && at + (cap - level) / rate <= d.arrivesAt) {
      return { at: at + (cap - level) / rate, delivery: false, lost: 0 };
    }
    level = Math.max(0, level + (d.arrivesAt - at) * rate) + d.resources[3];
    at = d.arrivesAt;
    if (level > cap) {
      return { at, delivery: true, lost: Math.round(level - cap) };
    }
  }
  return rate > 0 ? { at: at + (cap - level) / rate, delivery: false, lost: 0 } : null;
}

/**
 * Who's sending crop on the latest paste: per player the crop still coming at `now` (each run of
 * 2×/3× merchants counts as it lands), deliveries, villages, next and last arrival, and crop that
 * landed since the paste. Most still coming first; deliveries without crop aren't counted.
 */
export function senders(market, now) {
  const byPlayer = new Map();
  for (const d of market?.deliveries ?? []) {
    const crop = d.resources[3];
    if (crop <= 0) {
      continue;
    }
    const player = d.fromPlayer || '?';
    const s = byPlayer.get(player) ?? { player, villages: [], coming: 0, deliveries: 0, next: null, last: null, arrived: 0 };
    if (!s.villages.includes(d.fromVillage)) {
      s.villages.push(d.fromVillage);
    }
    if (d.arrivesAt > now) {
      s.coming += crop;
      s.deliveries++;
      s.next = s.next === null ? d.arrivesAt : Math.min(s.next, d.arrivesAt);
      s.last = s.last === null ? d.arrivesAt : Math.max(s.last, d.arrivesAt);
    } else {
      s.arrived += crop;
    }
    byPlayer.set(player, s);
  }
  return [...byPlayer.values()].sort((a, b) => b.coming - a.coming || b.arrived - a.arrived || a.player.localeCompare(b.player));
}

/**
 * The history with a paste's crop deliveries added: one entry per delivery, a delivery already in
 * it (same sender, village and crop, arriving within `SAME_DELIVERY_SECONDS`) isn't added again.
 * Returns { history, added }.
 */
export function recordDeliveries(history, market) {
  const next = [...history];
  let added = 0;
  for (const d of market.deliveries) {
    const crop = d.resources[3];
    if (crop <= 0) {
      continue;
    }
    const known = next.some(
      (h) => h.player === d.fromPlayer && h.village === d.fromVillage && h.crop === crop && Math.abs(h.at - d.arrivesAt) <= SAME_DELIVERY_SECONDS,
    );
    if (!known) {
      next.push({ player: d.fromPlayer, village: d.fromVillage, crop, at: d.arrivesAt });
      added++;
    }
  }
  next.sort((a, b) => a.at - b.at);
  return { history: next, added };
}

/**
 * Who fed the WW: per player the recorded crop that landed by `now` in the last 24 hours, 7 days
 * and in all, deliveries and the latest one. Most in all first.
 */
export function sentSoFar(history, now) {
  const byPlayer = new Map();
  for (const h of history) {
    if (h.at > now) {
      continue;
    }
    const player = h.player || '?';
    const s = byPlayer.get(player) ?? { player, villages: [], day: 0, week: 0, total: 0, deliveries: 0, last: 0 };
    if (!s.villages.includes(h.village)) {
      s.villages.push(h.village);
    }
    s.total += h.crop;
    s.deliveries++;
    if (h.at > now - 86_400) {
      s.day += h.crop;
    }
    if (h.at > now - 7 * 86_400) {
      s.week += h.crop;
    }
    s.last = Math.max(s.last, h.at);
    byPlayer.set(player, s);
  }
  return [...byPlayer.values()].sort((a, b) => b.total - a.total || a.player.localeCompare(b.player));
}

/**
 * Saves a paste into the WW list: the WW at its coordinates (the page's, else `coords`) gets the
 * paste and its deliveries in its history; a new WW is added (named after the village). Returns
 * { wws, ww, added, isNew } or { error }.
 */
export function applyPaste(wws, parsed, coords = null) {
  const at = parsed.x !== null && parsed.y !== null ? { x: parsed.x, y: parsed.y } : coords;
  if (!parsed.isMarket) {
    return { error: parsed.warnings.find((w) => w.includes('marketplace')) ?? 'This isn\'t a marketplace page.' };
  }
  if (!at) {
    return { error: 'Which village this is wasn\'t found on the page: type the WW\'s coordinates and save again.' };
  }
  const { warnings, isMarket, ...market } = parsed;
  void warnings;
  void isMarket;
  market.x = at.x;
  market.y = at.y;
  const index = wws.findIndex((w) => w.x === at.x && w.y === at.y);
  const old = index >= 0 ? wws[index] : { x: at.x, y: at.y, name: parsed.village || `WW (${at.x}|${at.y})`, cropPerHour: null, history: [] };
  const { history, added } = recordDeliveries(old.history ?? [], market);
  const ww = { ...old, market, history };
  const next = index >= 0 ? wws.map((w, i) => (i === index ? ww : w)) : [...wws, ww];
  return { wws: next, ww, added, isNew: index < 0 };
}

/** Version of the share link's data. */
export const SHARE_VERSION = 1;

/**
 * The WWs as compact data for a share link (`now`: when shared): the latest paste (deliveries
 * with player / village numbers instead of names) and who sent what so far, summed (not every
 * delivery, to keep links short enough for a Discord message).
 */
export function packShare(wws, now) {
  return {
    v: SHARE_VERSION,
    at: now,
    w: wws.map((ww) => {
      const names = [];
      const id = (name) => {
        const i = names.indexOf(name);
        return i >= 0 ? i : names.push(name) - 1;
      };
      const m = ww.market;
      return {
        x: ww.x,
        y: ww.y,
        n: ww.name,
        r: ww.cropPerHour ?? null,
        m: m && {
          p: m.player,
          vn: m.village,
          t: m.pastedAt,
          o: m.offsetMin,
          s: m.stock && [m.stock.warehouse, m.stock.granary, ...m.stock.resources, m.stock.cropPerHour, m.stock.cropRateKnown ? 1 : 0],
          d: m.deliveries.map((d) => [id(d.fromPlayer), id(d.fromVillage), ...d.resources, d.arrivesAt - m.pastedAt]),
        },
        s: (ww.history ? sentSoFar(ww.history, now) : (ww.sent ?? [])).map((s) => [
          s.player,
          s.villages.join('\u0001'),
          s.day,
          s.week,
          s.total,
          s.deliveries,
          s.last,
        ]),
        k: names,
      };
    }),
  };
}

/** The WWs of a share link's data (shared WWs have `sent` instead of `history`); null if unreadable. */
export function unpackShare(data) {
  if (!data || data.v !== SHARE_VERSION || !Array.isArray(data.w)) {
    return null;
  }
  return {
    sharedAt: data.at,
    wws: data.w.map((w) => {
      const names = w.k ?? [];
      const m = w.m;
      return {
        x: w.x,
        y: w.y,
        name: w.n,
        cropPerHour: w.r ?? null,
        market: m && {
          player: m.p,
          village: m.vn,
          x: w.x,
          y: w.y,
          pastedAt: m.t,
          offsetMin: m.o ?? null,
          stock: m.s && {
            warehouse: m.s[0],
            granary: m.s[1],
            resources: m.s.slice(2, 6),
            cropPerHour: m.s[6],
            cropRateKnown: m.s[7] === 1,
          },
          deliveries: m.d.map((d) => ({
            fromPlayer: names[d[0]] ?? '?',
            fromVillage: names[d[1]] ?? '?',
            resources: d.slice(2, 6),
            arrivesAt: m.t + d[6],
          })),
        },
        sent: (w.s ?? []).map((s) => ({
          player: s[0],
          villages: s[1] ? s[1].split('\u0001') : [],
          day: s[2],
          week: s[3],
          total: s[4],
          deliveries: s[5],
          last: s[6],
        })),
      };
    }),
  };
}
