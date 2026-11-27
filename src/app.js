// The page: pasting, the WW cards, sharing. State lives in this browser (localStorage).

import {
  applyPaste,
  cropAt,
  cropTimeline,
  effectiveStock,
  granaryFull,
  packShare,
  senders,
  sentSoFar,
  starvesAt,
  unpackShare,
} from './model.js';
import { parseMarket } from './parse.js';

const STORAGE_KEY = 'ww-crop-tracker:v1';
/** The graph runs at least this far past now (and past the last delivery). */
const AHEAD_SECONDS = 6 * 3600;
/** Discord messages can't be longer than this (without Nitro). */
const DISCORD_LIMIT = 2000;

const $ = (id) => document.getElementById(id);
const now = () => Date.now() / 1000;

/** The WWs saved in this browser. */
let wws = load();
/** A share link's WWs being looked at (null: our own). */
let shared = null;

function load() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    return Array.isArray(data?.wws) ? data.wws : [];
  } catch {
    return [];
  }
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ wws }));
  } catch {
    // Storage blocked (private window): the data lasts until the page is closed.
  }
}

// ---- Formatting -----------------------------------------------------------------------------

const esc = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => Math.round(n).toLocaleString('en-US');

function duration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Server time "HH:MM:SS" (or "DD.MM. HH:MM" with `withDay`) with the page's offset. */
function serverTime(unix, offsetMin, withDay = false) {
  const iso = new Date((unix + (offsetMin ?? 0) * 60) * 1000).toISOString();
  return withDay ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}. ${iso.slice(11, 16)}` : iso.slice(11, 19);
}

function utcLabel(offsetMin) {
  const o = offsetMin ?? 0;
  const abs = Math.abs(o);
  return `UTC${o < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** A countdown span the ticker keeps current. */
const countdown = (unix, past = 'now') => `<span data-countdown="${unix}" data-past="${esc(past)}">${countdownText(unix, past)}</span>`;
const countdownText = (unix, past) => (unix - now() > 0 ? `in ${duration(unix - now())}` : past);

function ago(unix) {
  const s = Math.max(0, now() - unix);
  return s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min ago`;
}

// ---- The graph ------------------------------------------------------------------------------

const W = 640;
const H = 200;
const LEFT = 56;
const RIGHT = 12;
const TOP = 12;
const BOTTOM = 24;

const compact = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${Math.round(n)}`);

function graph(points, granary, at, empty, full, offsetMin) {
  if (points.length < 2 || granary <= 0) {
    return '';
  }
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const span = Math.max(1, t1 - t0);
  const x = (t) => LEFT + ((t - t0) / span) * (W - LEFT - RIGHT);
  const y = (crop) => H - BOTTOM - (crop / granary) * (H - TOP - BOTTOM);
  const line = points.map((p) => `${x(p.t).toFixed(1)},${y(p.crop).toFixed(1)}`).join(' ');
  const area = `${x(t0).toFixed(1)},${y(0)} ${line} ${x(t1).toFixed(1)},${y(0)}`;
  const step = [1, 2, 3, 6, 12, 24].map((h) => h * 3600).find((s) => span / s <= 8) ?? 86_400;
  const offset = (offsetMin ?? 0) * 60;
  let ticks = '';
  for (let t = Math.ceil((t0 + offset) / step) * step - offset; t <= t1; t += step) {
    ticks += `<line class="grid" x1="${x(t)}" x2="${x(t)}" y1="${TOP}" y2="${H - BOTTOM}"/>`;
    ticks += `<text class="label" x="${x(t)}" y="${H - BOTTOM + 16}" text-anchor="middle">${serverTime(t, offsetMin).slice(0, 5)}</text>`;
  }
  for (const f of [0, 0.5, 1]) {
    ticks += `<line class="grid" x1="${LEFT}" x2="${W - RIGHT}" y1="${y(granary * f)}" y2="${y(granary * f)}"/>`;
    ticks += `<text class="label" x="${LEFT - 6}" y="${y(granary * f) + 4}" text-anchor="end">${compact(granary * f)}</text>`;
  }
  const nowX = x(Math.min(Math.max(at, t0), t1));
  const dot = (t, crop, cls) => (t !== null && t >= t0 && t <= t1 ? `<circle class="${cls}" cx="${x(t)}" cy="${y(crop)}" r="5"/>` : '');
  return `<svg class="graph" viewBox="0 0 ${W} ${H}" role="img" aria-label="Crop in the granary over time">
    ${ticks}
    <polygon class="area" points="${area}"/>
    <polyline class="line" points="${line}"/>
    <line class="now" x1="${nowX}" x2="${nowX}" y1="${TOP}" y2="${H - BOTTOM}"/>
    <text class="label" x="${nowX + 4}" y="${TOP + 10}">now</text>
    ${dot(empty, 0, 'dot-empty')}${dot(full, granary, 'dot-full')}
  </svg>`;
}

// ---- The WW cards ---------------------------------------------------------------------------

function card(ww, index, readOnly) {
  const t = now();
  const m = ww.market;
  const offset = m?.offsetMin ?? 0;
  const time = (unix, withDay) => serverTime(unix, offset, withDay);
  let body = '';
  if (!m) {
    body = '<p class="muted">No marketplace paste of this WW yet.</p>';
  } else {
    const stock = effectiveStock(ww);
    const last = m.deliveries.reduce((latest, d) => Math.max(latest, d.arrivesAt), m.pastedAt);
    const points = cropTimeline(ww, Math.max(t, last) + AHEAD_SECONDS);
    const empty = starvesAt(ww);
    const full = granaryFull(ww);
    const cropNow = cropAt(points, t);
    const old = t - m.pastedAt > 3600;
    body += `<div class="facts">
      <span class="${old ? 'warning' : ''}">Pasted ${ago(m.pastedAt)}${m.player ? ` by ${esc(m.player)}` : ''}</span>`;
    if (stock) {
      if (cropNow !== null) {
        body += `<span>Crop now ≈ <span class="mono">${fmt(cropNow)}</span> / ${fmt(stock.granary)}</span>`;
      }
      body += stock.cropRateKnown
        ? `<span class="${stock.cropPerHour < 0 ? 'error' : ''}">${stock.cropPerHour > 0 ? '+' : ''}${fmt(stock.cropPerHour)} crop/h <span class="muted">(${ww.cropPerHour !== null && ww.cropPerHour !== undefined ? 'typed' : 'from the paste'})</span></span>`
        : '<span class="warning">Crop per hour unknown: type it below, or paste with the mouse on the crop</span>';
    } else {
      body += '<span class="warning">The stock (top bar) wasn\'t on the paste: copy the whole page</span>';
    }
    body += `<span class="muted">Server time ${utcLabel(offset)}</span></div>`;
    if (!readOnly) {
      body += `<div class="row">
        <label class="field"><span>Crop per hour (negative: it eats more than it grows)</span>
          <input type="number" step="1" data-rate="${index}" placeholder="e.g. -108378" value="${ww.cropPerHour ?? ''}"/></label>
        <button data-save-rate="${index}">Save</button>
        ${ww.cropPerHour !== null && ww.cropPerHour !== undefined ? `<button class="ghost" data-clear-rate="${index}">Use the paste's</button>` : ''}
      </div>`;
    }
    if (empty !== null) {
      body += `<p class="strong ${empty - t < 3600 ? 'error' : 'warning'}">${
        empty > t ? `Granary empty ${countdown(empty)} (${time(empty)}): troops starve` : `Out of crop since ${time(empty)}: troops are starving`
      }</p>`;
    }
    if (full) {
      body += `<p class="warning">Granary full ${full.at > t ? countdown(full.at) : 'since'} (${time(full.at)})${
        full.lost > 0 ? `, ${fmt(full.lost)} crop won't fit` : ''
      }</p>`;
    }
    if (stock) {
      body += graph(points, stock.granary, t, empty, full?.at ?? null, offset);
    }
    const coming = senders(m, t);
    body += '<h3>Who\'s sending (latest paste)</h3>';
    body += coming.length
      ? `<div class="table-wrap"><table><thead><tr><th>Player</th><th>From</th><th class="num">Crop still coming</th><th class="num">Deliveries</th><th>Next</th><th>Last</th><th class="num" title="Landed since the paste">Arrived</th></tr></thead><tbody>${coming
          .map(
            (s) => `<tr><td class="strong">${esc(s.player)}</td><td class="muted">${esc(s.villages.join(', '))}</td>
              <td class="num mono">${fmt(s.coming)}</td><td class="num">${s.deliveries}</td>
              <td class="mono">${s.next !== null ? `${countdown(s.next, '–')} <span class="muted">(${time(s.next)})</span>` : '–'}</td>
              <td class="mono">${s.last !== null ? time(s.last) : '–'}</td>
              <td class="num mono muted">${s.arrived ? fmt(s.arrived) : '–'}</td></tr>`,
          )
          .join('')}</tbody></table></div>`
      : '<p class="muted">No crop on its way on this paste.</p>';
  }

  const sent = ww.history ? sentSoFar(ww.history, t) : (ww.sent ?? []);
  const total = sent.reduce((sum, s) => sum + s.total, 0);
  const since = ww.history?.length ? ww.history[0].at : null;
  body += `<div class="row"><h3 class="grow">Sent so far</h3>${
    since !== null ? `<span class="muted">since ${time(since, true)} · ${fmt(total)} crop landed in all</span>` : ''
  }${!readOnly && ww.history?.length ? `<button class="ghost small" data-clear-history="${index}">Clear history</button>` : ''}</div>`;
  if (readOnly && ww.sent) {
    body += `<p class="muted">As summed when the link was shared.</p>`;
  }
  body += sent.length
    ? `<div class="table-wrap"><table><thead><tr><th>Player</th><th>From</th><th class="num">Last 24 h</th><th class="num">Last 7 days</th><th class="num">In all</th><th class="num">Deliveries</th><th>Latest</th></tr></thead><tbody>${sent
        .map(
          (s) => `<tr><td class="strong">${esc(s.player)}</td><td class="muted">${esc(s.villages.join(', '))}</td>
            <td class="num mono">${s.day ? fmt(s.day) : '–'}</td><td class="num mono">${s.week ? fmt(s.week) : '–'}</td>
            <td class="num mono strong">${fmt(s.total)}</td><td class="num">${s.deliveries}</td>
            <td class="mono">${s.last ? time(s.last, true) : '–'}</td></tr>`,
        )
        .join('')}</tbody></table></div>`
    : '<p class="muted">Nothing landed yet. Every saved paste records its crop deliveries here; each counts once it lands.</p>';

  return `<section class="card">
    <div class="row"><h2 class="grow">${esc(ww.name)} <span class="muted">(${ww.x}|${ww.y})</span></h2>
      ${readOnly ? '' : `<button class="ghost small" data-rename="${index}">Rename</button><button class="ghost small" data-remove="${index}" title="Stop tracking">✕</button>`}
    </div>${body}</section>`;
}

function render() {
  const list = shared ? shared.wws : wws;
  $('wws').innerHTML = list.length
    ? list.map((ww, i) => card(ww, i, shared !== null)).join('')
    : '<p class="muted" style="text-align:center">No WW yet: paste its marketplace above.</p>';
  $('paste-card').hidden = shared !== null;
  $('shared').innerHTML = shared
    ? `<div class="alert warning row"><span class="grow">You're looking at a share link from ${new Date(shared.sharedAt * 1000).toLocaleString()}.</span>
        <button data-keep-shared>Save to this browser</button><button class="ghost" data-close-shared>Back to my own</button></div>`
    : '';
}

// ---- Actions --------------------------------------------------------------------------------

function result(id, kind, html) {
  $(id).innerHTML = html ? `<div class="alert ${kind}">${html}</div>` : '';
}

$('save').addEventListener('click', () => {
  const text = $('paste').value;
  if (!text.trim()) {
    return;
  }
  const parsed = parseMarket(text, now());
  const typed = $('coords').value.trim().match(/^\(?\s*(-?\d+)\s*[|/ ]\s*(-?\d+)\s*\)?$/);
  const coords = typed ? { x: Number(typed[1]), y: Number(typed[2]) } : null;
  const r = applyPaste(wws, parsed, coords);
  if (r.error) {
    result('paste-result', 'error', esc(r.error));
    return;
  }
  wws = r.wws;
  save();
  $('paste').value = '';
  $('coords').value = '';
  const notes = parsed.warnings.filter((w) => !w.includes('Which village') || !coords).map((w) => `<br><span class="warning">${esc(w)}</span>`);
  result(
    'paste-result',
    'success',
    `${esc(r.ww.name)} ${r.isNew ? 'added' : 'updated'}: ${r.ww.market.deliveries.length} deliveries on the way, ${r.added} new in the history.${notes.join('')}`,
  );
  render();
});

$('wws').addEventListener('click', (event) => {
  const el = event.target.closest('button');
  if (!el) {
    return;
  }
  const d = el.dataset;
  if (d.saveRate !== undefined || d.clearRate !== undefined) {
    const i = Number(d.saveRate ?? d.clearRate);
    const value = d.clearRate !== undefined ? '' : document.querySelector(`[data-rate="${i}"]`).value.trim();
    wws[i] = { ...wws[i], cropPerHour: value === '' || !Number.isFinite(Number(value)) ? null : Math.round(Number(value)) };
  } else if (d.clearHistory !== undefined) {
    const i = Number(d.clearHistory);
    if (!confirm(`Forget who sent crop to ${wws[i].name}? This can't be undone.`)) {
      return;
    }
    wws[i] = { ...wws[i], history: [] };
  } else if (d.rename !== undefined) {
    const i = Number(d.rename);
    const name = prompt('Name of this WW', wws[i].name);
    if (!name?.trim()) {
      return;
    }
    wws[i] = { ...wws[i], name: name.trim().slice(0, 60) };
  } else if (d.remove !== undefined) {
    const i = Number(d.remove);
    if (!confirm(`Stop tracking ${wws[i].name}? Its sending history is forgotten too.`)) {
      return;
    }
    wws = wws.filter((_, j) => j !== i);
  } else {
    return;
  }
  save();
  render();
});

$('shared').addEventListener('click', (event) => {
  const el = event.target.closest('button');
  if (!el || !shared) {
    return;
  }
  if (el.dataset.keepShared !== undefined) {
    // Each shared WW: a newer paste replaces ours (our history stays); a new one is added.
    for (const s of shared.wws) {
      const i = wws.findIndex((w) => w.x === s.x && w.y === s.y);
      const market = s.market;
      if (i < 0) {
        wws.push({ x: s.x, y: s.y, name: s.name, cropPerHour: s.cropPerHour, market, history: [] });
      } else if (market && (!wws[i].market || market.pastedAt > wws[i].market.pastedAt)) {
        wws[i] = { ...wws[i], market, cropPerHour: wws[i].cropPerHour ?? s.cropPerHour };
      }
    }
    save();
  }
  shared = null;
  history.replaceState(null, '', location.pathname + location.search);
  render();
});

// ---- Sharing --------------------------------------------------------------------------------

const toBase64Url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64Url = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function compress(json) {
  if (typeof CompressionStream === 'undefined') {
    return `j${toBase64Url(new TextEncoder().encode(json))}`;
  }
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return `z${toBase64Url(new Uint8Array(await new Response(stream).arrayBuffer()))}`;
}

async function decompress(text) {
  const bytes = fromBase64Url(text.slice(1));
  if (text[0] === 'j') {
    return new TextDecoder().decode(bytes);
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

function openShared(data) {
  const unpacked = unpackShare(data);
  if (!unpacked) {
    result('share-result', 'error', 'That share link or file can\'t be read (made with another version?).');
    return;
  }
  shared = unpacked;
  render();
}

$('share-link').addEventListener('click', async () => {
  if (!wws.length) {
    result('share-result', 'warning', 'Nothing to share yet: paste a WW\'s marketplace first.');
    return;
  }
  const link = `${location.origin}${location.pathname}#s=${await compress(JSON.stringify(packShare(wws, Math.floor(now()))))}`;
  try {
    await navigator.clipboard.writeText(link);
    result(
      'share-result',
      link.length > DISCORD_LIMIT ? 'warning' : 'success',
      link.length > DISCORD_LIMIT
        ? `Link copied, but it's ${fmt(link.length)} characters: too long for a Discord message. Use "Download share file" and post the file instead.`
        : `Link copied (${fmt(link.length)} characters): paste it in Discord.`,
    );
  } catch {
    result('share-result', 'warning', `Copy this link: <input readonly value="${esc(link)}" size="40" onclick="this.select()">`);
  }
});

$('share-file').addEventListener('click', () => {
  if (!wws.length) {
    result('share-result', 'warning', 'Nothing to share yet: paste a WW\'s marketplace first.');
    return;
  }
  const blob = new Blob([JSON.stringify(packShare(wws, Math.floor(now())))], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ww-crop-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  result('share-result', 'success', 'Share file downloaded: post it in Discord; leaders open it with "Open share file".');
});

$('open-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) {
    return;
  }
  try {
    openShared(JSON.parse(await file.text()));
  } catch {
    result('share-result', 'error', `${esc(file.name)} isn't a share file.`);
  }
});

// ---- Start ----------------------------------------------------------------------------------

async function openFromHash() {
  const m = location.hash.match(/^#s=(.+)$/);
  if (!m) {
    return;
  }
  try {
    openShared(JSON.parse(await decompress(m[1])));
  } catch {
    result('share-result', 'error', 'That share link is broken (cut off when it was copied?).');
  }
}

window.addEventListener('hashchange', openFromHash);
// Countdowns tick every second; the cards (crop now, the graph's "now") redraw every minute.
setInterval(() => {
  for (const el of document.querySelectorAll('[data-countdown]')) {
    el.textContent = countdownText(Number(el.dataset.countdown), el.dataset.past);
  }
}, 1000);
setInterval(() => {
  if (!document.activeElement?.matches('input, textarea')) {
    render();
  }
}, 60_000);
render();
openFromHash();
