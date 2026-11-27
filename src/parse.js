// Reads a pasted Travian marketplace page ("Send resources" tab, Ctrl+A, Ctrl+C), English
// game interface: the village, its stock and crop per hour, and the deliveries still coming.
//
// The page lists "Incoming deliveries" grouped per sender's merchants
// (`Transport from <village> : <player>` or `Return to <village> : <player>`, then `N×` for
// merchants sent 2 or 3 times), each delivery as four numbers (wood, clay, iron, crop):
// - followed by an `In H:MM:SS at HH:MM` line: still coming;
// - without one: already delivered (✓ in the game), skipped;
// - in a `Return to` group the first timed row is the merchants' trip home, skipped.
// What's left adds up to the game's "Expected total".

/** Invisible direction marks the game puts around numbers. */
const MARKS = /[‎‏‪-‮⁦-⁩﻿]/g;

/** Strips direction marks, turns the unicode minus into "-" and markdown links into their text. */
export function cleanText(raw) {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(MARKS, '')
    .replace(/[−–—]/g, '-')
    .replace(/ /g, ' ');
}

/** "41,040", "41040" or "-1,234" → number; anything else → null. */
export function number(text) {
  const t = text.trim();
  const negative = t.startsWith('-');
  const digits = (negative ? t.slice(1) : t).replace(/[,. ]/g, '');
  if (!digits || !/^\d+$/.test(digits)) {
    return null;
  }
  return negative ? -Number(digits) : Number(digits);
}

/**
 * The numbers of a raw (uncleaned) line whose numbers the game glued together, each between
 * its own direction marks ("‭0‬‭0‬‭0‬‭54,984‬" → [0, 0, 0, 54984]); null unless every piece is one.
 */
function gluedNumbers(rawLine) {
  const pieces = rawLine.split(/[‪-‮]+/).map((p) => p.trim()).filter((p) => p);
  if (pieces.length < 2) {
    return null;
  }
  const numbers = pieces.map((p) => number(cleanText(p)));
  return numbers.every((n) => n !== null) ? numbers : null;
}

const SERVER_TIME = /Server time:\s*(\d{1,2}):(\d{2}):(\d{2})(?:\s*\(UTC\s*(?:([+-])\s*(\d{1,2})(?::?(\d{2}))?)?\s*\))?/i;
const GROUP = /^(Transport from|Return to)\s+(.+)$/;
const ARRIVAL = /^In\s+(\d+):(\d{2}):(\d{2})/;
const POPULATION = /^\s*Population:/i;
const COORDS_ONLY = /^\s*\(\s*(-?\d+)\s*\|\s*(-?\d+)\s*\)\s*$/;
const COORDS_START = /^\s*\(\s*-?\d+\s*\|/;
const CROP_RATE = /Production less building upkeep:\s*(-?[\d,. ]+)/i;
const CROP_TIME = /(Empty|Full) in:\s*(\d+):(\d{2}):(\d{2})/i;

/** The server's time zone in minutes from the page's "Server time … (UTC +01:00)", or null. */
export function pageOffsetMin(text) {
  const m = text.match(SERVER_TIME);
  if (!m || (!m[4] && !/\(UTC\s*\)/i.test(m[0]))) {
    return null;
  }
  if (!m[4]) {
    return 0;
  }
  const minutes = Number(m[5]) * 60 + Number(m[6] ?? 0);
  return m[4] === '-' ? -minutes : minutes;
}

/**
 * When the page was copied: the server clock's minutes and seconds nearest to `now` (within half
 * an hour). The hour is left out so a wrong time zone can't shift every arrival by an hour.
 */
function pastedAt(text, now) {
  const m = text.match(SERVER_TIME);
  if (!m) {
    return null;
  }
  const offset = (pageOffsetMin(text) ?? 0) * 60;
  const clock = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  let diff = (((clock - (now + offset)) % 3600) + 3600) % 3600;
  if (diff >= 1800) {
    diff -= 3600;
  }
  return now + diff;
}

/** The sidebar's villages: a name line followed by a coordinates-only line. */
function sidebarVillages(lines) {
  const villages = new Map();
  for (let i = 0; i + 1 < lines.length; i++) {
    const name = lines[i].trim();
    const c = lines[i + 1].match(COORDS_ONLY);
    if (name && c && !COORDS_START.test(name)) {
      villages.set(name, { x: Number(c[1]), y: Number(c[2]) });
    }
  }
  return villages;
}

/**
 * The top bar: the first run of at least 7 number lines, its last 7 being warehouse, wood, clay,
 * iron, granary, crop and crop per hour. null unless they fit their capacities.
 */
function stockOf(lines) {
  let run = [];
  for (const line of lines) {
    const n = number(line);
    if (n !== null) {
      run.push(n);
      continue;
    }
    if (run.length >= 7) {
      break;
    }
    run = [];
  }
  if (run.length < 7) {
    return null;
  }
  const s = run.slice(-7);
  const stock = { warehouse: s[0], granary: s[4], resources: [s[1], s[2], s[3], s[5]], cropPerHour: s[6], cropRateKnown: false };
  const fits = (amount, capacity) => amount >= 0 && amount <= capacity;
  const ok =
    stock.warehouse > 0 &&
    stock.granary > 0 &&
    stock.resources.slice(0, 3).every((r) => fits(r, stock.warehouse)) &&
    fits(stock.resources[3], stock.granary);
  return ok ? stock : null;
}

/**
 * Crop per hour after all upkeep, from the crop tooltip (copied with the mouse on the crop in the
 * top bar): "Production less building upkeep", else from "Empty in" / "Full in". null without it.
 * The top bar's own number leaves troop upkeep out, so it can't tell starving.
 */
function cropRate(text, crop, granary) {
  const rate = text.match(CROP_RATE);
  if (rate && number(rate[1]) !== null) {
    return number(rate[1]);
  }
  const t = text.match(CROP_TIME);
  if (!t) {
    return null;
  }
  const seconds = Number(t[2]) * 3600 + Number(t[3]) * 60 + Number(t[4]);
  if (seconds <= 0) {
    return null;
  }
  return t[1].toLowerCase() === 'empty'
    ? Math.trunc((-crop * 3600) / seconds)
    : Math.trunc(((granary - crop) * 3600) / seconds);
}

/**
 * Parses a pasted marketplace page. `now` in unix seconds.
 * Returns { player, village, x, y, pastedAt, offsetMin, stock, deliveries, warnings, isMarket }
 * with deliveries { fromVillage, fromPlayer, resources: [wood, clay, iron, crop], arrivesAt },
 * in arrival order.
 */
export function parseMarket(raw, now) {
  const text = cleanText(raw);
  const rawLines = raw.replace(/\r\n?/g, '\n').split('\n');
  const lines = text.split('\n').map((l) => l.trim());
  const warnings = [];

  let pasted = pastedAt(text, now);
  if (pasted === null) {
    warnings.push('No "Server time" found: arrivals assume the page was copied just now.');
    pasted = now;
  }
  const popAt = lines.findIndex((l) => POPULATION.test(l));
  const village = popAt >= 1 ? lines[popAt - 1] : '';
  const player = popAt >= 2 ? lines[popAt - 2] : '';
  const position = sidebarVillages(lines).get(village) ?? null;

  const start = lines.findIndex((l) => l.toLowerCase() === 'incoming deliveries');
  const stock = stockOf(start >= 0 ? lines.slice(0, start) : lines);
  if (stock) {
    const rate = cropRate(text, stock.resources[3], stock.granary);
    if (rate !== null) {
      stock.cropPerHour = rate;
      stock.cropRateKnown = true;
    } else {
      warnings.push(
        'The crop per hour after troop upkeep isn\'t on the page. Hold the mouse on the crop in the top bar while pressing Ctrl+A and Ctrl+C (its tooltip shows "Empty in"), or type it in.',
      );
    }
  }

  const deliveries = [];
  if (start < 0) {
    warnings.push('This doesn\'t look like the marketplace. Open Marketplace → Send resources, press Ctrl+A, then Ctrl+C.');
  } else {
    let sender = null;
    let goingHome = false;
    let numbers = [];
    let row = null;
    for (let i = start + 1; i < lines.length; i++) {
      const line = lines[i];
      const lower = line.toLowerCase();
      if (lower === 'expected total' || lower === 'outgoing deliveries') {
        break;
      }
      const g = line.match(GROUP);
      if (g) {
        row = null;
        numbers = [];
        goingHome = g[1] === 'Return to';
        const from = g[2].trim();
        const split = from.lastIndexOf(' : ') >= 0 ? from.lastIndexOf(' : ') : from.lastIndexOf(':');
        sender =
          split >= 0
            ? { village: from.slice(0, split).trim(), player: from.slice(split + (from[split] === ' ' ? 3 : 1)).trim() }
            : { village: from, player: '' };
        continue;
      }
      if (!sender) {
        continue;
      }
      const a = line.match(ARRIVAL);
      if (a) {
        numbers = [];
        const resources = row;
        row = null;
        if (!resources) {
          continue;
        }
        if (goingHome) {
          goingHome = false;
          continue;
        }
        deliveries.push({
          fromVillage: sender.village,
          fromPlayer: sender.player,
          resources,
          arrivesAt: pasted + Number(a[1]) * 3600 + Number(a[2]) * 60 + Number(a[3]),
        });
        continue;
      }
      // Glued numbers first: without their marks "‭0‬‭0‬‭0‬‭54,984‬" would read as one number.
      const glued = gluedNumbers(rawLines[i] ?? '');
      const n = number(line);
      const found = glued ?? (n !== null ? [n] : []);
      for (const value of found) {
        numbers.push(value);
        if (numbers.length === 4) {
          row = numbers;
          numbers = [];
        }
      }
    }
  }
  deliveries.sort((a, b) => a.arrivesAt - b.arrivesAt);

  if (!village || !position) {
    warnings.push('Which village this is wasn\'t found on the page: type the WW\'s coordinates.');
  }
  return {
    player,
    village,
    x: position?.x ?? null,
    y: position?.y ?? null,
    pastedAt: pasted,
    offsetMin: pageOffsetMin(text),
    stock,
    deliveries,
    warnings,
    isMarket: start >= 0,
  };
}
