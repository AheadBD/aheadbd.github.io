"use strict";
/* Brand Pulse — zero-Muse-token live views.
   - data.json (written by GitHub Actions every 15 min) is polled every 30s.
   - If config.js has a YouTube API key, YouTube is also polled directly
     every 60s from the browser. Numbers only move to real fetched values. */

const $ = (id) => document.getElementById(id);
const fmt = (n) => (n == null || Number.isNaN(n) ? "—" : Math.round(n).toLocaleString("en-US"));
const signed = (n) => (n == null ? "—" : (n >= 0 ? "+" : "") + fmt(n));

let brands = [];            // from brands.json
let data = null;            // from data.json
let history = [];           // from history.json
let ytDirectOk = false;     // a direct YouTube fetch has succeeded
let lastFetchError = null;
const shown = new Map();    // element id -> currently displayed number

function animateNumber(el, to) {
  if (!el || to == null) return;
  const from = shown.get(el.id);
  shown.set(el.id, to);
  if (from == null || from === to) { el.textContent = fmt(to); return; }
  const start = performance.now(), dur = 700;
  const step = (t) => {
    const p = Math.min(1, (t - start) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = fmt(from + (to - from) * eased);
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* Start of today in Asia/Dhaka (UTC+6, no DST) as a Date. */
function dhakaMidnight() {
  const now = new Date();
  const dhaka = new Date(now.getTime() + 6 * 3600 * 1000);
  const y = dhaka.getUTCFullYear(), m = dhaka.getUTCMonth(), d = dhaka.getUTCDate();
  return new Date(Date.UTC(y, m, d) - 6 * 3600 * 1000);
}

/* Snapshot nearest to Dhaka midnight; null if none within 6 hours of it. */
function baseline() {
  if (!history.length) return null;
  const mid = dhakaMidnight().getTime();
  let best = null, bestDiff = Infinity;
  for (const snap of history) {
    const t = Date.parse(snap.ts);
    if (Number.isNaN(t)) continue;
    const diff = Math.abs(t - mid);
    if (diff < bestDiff) { bestDiff = diff; best = snap; }
  }
  return bestDiff <= 6 * 3600 * 1000 ? best : null;
}

function brandTotal(slug) {
  const b = data && data.brands[slug];
  if (!b) return 0;
  return (b.facebook_views || 0) + (b.youtube_views || 0);
}

function timeHHMM(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Dhaka"
  }).format(new Date(t));
}

function agoText(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "unknown";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 90) return s + "s ago";
  const m = Math.round(s / 60);
  if (m < 90) return m + " min ago";
  return Math.round(m / 60) + "h ago";
}

/* Day-wise growth: gain per Asia/Dhaka calendar day from history snapshots.
   Each day = last snapshot of that Dhaka day minus last snapshot of the
   previous day; the first recorded day counts from its first snapshot.
   The current live total is appended as a snapshot for today, so today's
   bar keeps moving with the normal polling. Zero extra requests. */
function dhakaDayKey(t) {
  const d = new Date(t + 6 * 3600 * 1000);
  return d.getUTCFullYear() + "-" +
    String(d.getUTCMonth() + 1).padStart(2, "0") + "-" +
    String(d.getUTCDate()).padStart(2, "0");
}

function renderDaywise(grand) {
  const el = $("daywise-chart");
  if (!el) return;
  const snaps = (history || [])
    .filter((s) => typeof s.total === "number" && !Number.isNaN(Date.parse(s.ts)))
    .map((s) => ({ t: Date.parse(s.ts), total: s.total, brands: s.brands || {} }))
    .sort((a, b) => a.t - b.t);
  // Append live total as today's latest snapshot (per-brand from data.json).
  if (data && data.brands) {
    const liveBrands = {};
    for (const b of brands) {
      const d = data.brands[b.slug] || {};
      liveBrands[b.slug] = { total: (d.facebook_views || 0) + (d.youtube_views || 0) };
    }
    snaps.push({ t: Date.now(), total: grand, brands: liveBrands });
  }
  if (snaps.length < 2) {
    el.innerHTML = `<div class="chart-meta">Collecting history — day-wise bars appear after the first snapshots.</div>`;
    return;
  }
  const brandTotalOf = (snap, slug) => {
    const b = snap.brands && snap.brands[slug];
    if (!b) return null;
    if (typeof b.total === "number") return b.total;
    return (b.facebook_views || 0) + (b.youtube_views || 0);
  };
  // Last snapshot per Dhaka day, in day order.
  const days = [];
  for (const snap of snaps) {
    const key = dhakaDayKey(snap.t);
    if (days.length && days[days.length - 1].key === key) days[days.length - 1].last = snap;
    else days.push({ key, first: snap, last: snap });
  }
  const rows = days.map((day, i) => {
    const from = i === 0 ? day.first : days[i - 1].last;
    const gain = day.last.total - from.total;
    const perBrand = brands.map((b) => {
      const a = brandTotalOf(from, b.slug), c = brandTotalOf(day.last, b.slug);
      return { name: b.name, color: b.color, gain: (a == null || c == null) ? null : c - a };
    }).sort((x, y) => (y.gain || 0) - (x.gain || 0));
    const label = new Intl.DateTimeFormat("en-GB", {
      weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dhaka"
    }).format(new Date(day.last.t));
    return { label, gain, endTotal: day.last.total, perBrand, today: i === days.length - 1 };
  }).reverse(); // newest day first
  const maxGain = Math.max(1, ...rows.map((r) => Math.max(0, r.gain)));
  el.innerHTML = rows.map((r) => {
    const w = Math.max(0, (r.gain / maxGain) * 100);
    const chips = r.perBrand.map((p) =>
      `<span class="dw-chip"><span class="lg" style="background:${p.color}"></span>${p.name} <strong>${signed(p.gain)}</strong></span>`
    ).join("");
    return `<div class="dw-row">
      <div class="dw-head"><span class="dw-date">${r.label}${r.today ? " · so far" : ""}</span>
      <span class="dw-gain">${signed(r.gain)}</span></div>
      <div class="dw-track"><span class="dw-fill" style="width:${w.toFixed(1)}%"></span></div>
      <div class="dw-brands">${chips}</div>
      <div class="dw-end">Day end total: ${fmt(r.endTotal)}</div>
    </div>`;
  }).join("");
}

function renderCharts(sorted, grand, fbTotal, ytTotal, base) {
  // Growth line: history snapshots + current total.
  const pts = (history || [])
    .filter((s) => typeof s.total === "number" && !Number.isNaN(Date.parse(s.ts)))
    .map((s) => ({ t: Date.parse(s.ts), v: s.total }));
  pts.push({ t: Date.now(), v: grand });
  pts.sort((a, b) => a.t - b.t);
  const growthEl = $("growth-chart");
  if (pts.length >= 2) {
    const W = 640, H = 190, padL = 8, padR = 8, padT = 14, padB = 10;
    const t0 = pts[0].t, t1 = Math.max(pts[pts.length - 1].t, t0 + 1);
    let vMin = Math.min(...pts.map((p) => p.v)), vMax = Math.max(...pts.map((p) => p.v));
    if (vMax === vMin) { vMax += 1; vMin -= 1; }
    const span = vMax - vMin;
    vMin -= span * 0.12; vMax += span * 0.12;
    const X = (t) => padL + ((t - t0) / (t1 - t0)) * (W - padL - padR);
    const Y = (v) => padT + (1 - (v - vMin) / (vMax - vMin)) * (H - padT - padB);
    const line = pts.map((p) => X(p.t).toFixed(1) + "," + Y(p.v).toFixed(1)).join(" ");
    const area = padL + "," + (H - padB) + " " + line + " " + (W - padR) + "," + (H - padB);
    const dots = pts.map((p) =>
      `<circle cx="${X(p.t).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="3.5" fill="#3fb950"><title>${fmt(p.v)}</title></circle>`).join("");
    growthEl.innerHTML =
      `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Total views growth chart">` +
      `<polygon points="${area}" fill="rgba(63,185,80,.16)"></polygon>` +
      `<polyline points="${line}" fill="none" stroke="#3fb950" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"></polyline>` +
      dots + `</svg>`;
    const day = (t) => new Intl.DateTimeFormat("en-GB", {
      day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Dhaka"
    }).format(new Date(t));
    $("growth-meta").innerHTML =
      `<span>${day(t0)} · ${fmt(pts[0].v)}</span>` +
      `<span>${signed(grand - pts[0].v)} since then</span>` +
      `<span>Now · ${fmt(grand)}</span>`;
  } else {
    growthEl.innerHTML = `<div class="chart-meta">Collecting history — the line appears after the first snapshots.</div>`;
    $("growth-meta").textContent = "";
  }

  // Today by brand: stacked Facebook / YouTube gain bars.
  const rows = sorted.map((b) => {
    const d = data.brands[b.slug] || {};
    const bb = base && base.brands && base.brands[b.slug];
    const fbGain = bb ? (d.facebook_views || 0) - (bb.facebook_views || 0) : 0;
    const ytGain = bb ? (d.youtube_views || 0) - (bb.youtube_views || 0) : 0;
    return { name: b.name, fbGain, ytGain, gain: fbGain + ytGain };
  }).sort((a, b) => b.gain - a.gain);
  const maxGain = Math.max(1, ...rows.map((r) => Math.max(0, r.gain)));
  $("today-chart").innerHTML = base ? rows.map((r) => {
    const fbW = Math.max(0, (r.fbGain / maxGain) * 100);
    const ytW = Math.max(0, (r.ytGain / maxGain) * 100);
    return `<div class="today-row"><span class="today-name">${r.name}</span>` +
      `<span class="today-track"><span class="fb" style="width:${fbW.toFixed(1)}%"></span>` +
      `<span class="yt" style="width:${ytW.toFixed(1)}%"></span></span>` +
      `<span class="today-val">${signed(r.gain)}</span></div>`;
  }).join("") : `<div class="chart-meta">No baseline for today yet.</div>`;

  // Facebook vs YouTube donut.
  const total = Math.max(1, fbTotal + ytTotal);
  const fbPct = (fbTotal / total) * 100;
  $("split-chart").innerHTML =
    `<div class="donut-wrap">` +
    `<div class="donut" role="img" aria-label="Facebook ${fbPct.toFixed(1)} percent, YouTube ${(100 - fbPct).toFixed(1)} percent" ` +
    `style="background:conic-gradient(#4ea8de 0 ${fbPct.toFixed(2)}%, #f85149 ${fbPct.toFixed(2)}% 100%)"></div>` +
    `<div class="donut-legend">` +
    `<span><span class="lg fb"></span>Facebook<strong>${fmt(fbTotal)} · ${fbPct.toFixed(1)}%</strong></span>` +
    `<span><span class="lg yt"></span>YouTube<strong>${fmt(ytTotal)} · ${(100 - fbPct).toFixed(1)}%</strong></span>` +
    `</div></div>`;

  renderDaywise(grand);
}

function render() {
  if (!brands.length || !data) return;
  const sorted = [...brands].sort((a, b) => brandTotal(b.slug) - brandTotal(a.slug));
  const grand = sorted.reduce((s, b) => s + brandTotal(b.slug), 0);
  const fbTotal = sorted.reduce((s, b) => s + (data.brands[b.slug]?.facebook_views || 0), 0);
  const ytTotal = sorted.reduce((s, b) => s + (data.brands[b.slug]?.youtube_views || 0), 0);
  const base = baseline();

  animateNumber($("grand-total"), grand);
  $("fb-total").textContent = fmt(fbTotal);
  $("yt-total").textContent = fmt(ytTotal);

  const gainEl = $("today-gain");
  if (base && typeof base.total === "number") {
    const gain = grand - base.total;
    const baseFb = Object.values(base.brands || {}).reduce((s, x) => s + (x.facebook_views || 0), 0);
    const baseYt = Object.values(base.brands || {}).reduce((s, x) => s + (x.youtube_views || 0), 0);
    gainEl.textContent = "Today: " + signed(gain) +
      " (Facebook " + signed(fbTotal - baseFb) + " · YouTube " + signed(ytTotal - baseYt) + ")";
    gainEl.className = gain > 0 ? "positive" : "";
  } else {
    gainEl.textContent = "Today: —";
    gainEl.className = "";
  }

  const left = Math.max(0, 100000 - grand);
  $("to-100k").textContent = left > 0 ? fmt(left) + " to 100,000" : "100,000 reached";
  const pct = Math.min(100, (grand / 100000) * 100);
  $("progress-fill").style.width = pct.toFixed(2) + "%";
  $("progress").setAttribute("aria-valuenow", String(Math.min(grand, 100000)));

  // Honesty stamps + badge
  $("freshness").textContent =
    "YouTube updated " + agoText(data.youtube_as_of) +
    " · Facebook as of " + timeHHMM(data.facebook_as_of);
  const badge = $("badge");
  if (data.source === "live" || ytDirectOk) {
    badge.textContent = data.source === "live" ? "LIVE" : "LIVE · YOUTUBE";
    badge.className = "badge live";
  } else if (data.source === "partial") {
    badge.textContent = "PARTIAL DATA";
    badge.className = "badge partial";
  } else {
    badge.textContent = "SEED DATA";
    badge.className = "badge seed";
  }

  const stale = $("stale");
  const fbAgeMin = (Date.now() - Date.parse(data.facebook_as_of)) / 60000;
  if (lastFetchError) {
    stale.textContent = "Could not refresh just now — showing last known numbers.";
    stale.hidden = false;
    $("live-dot").className = "dot stale-dot";
  } else if (data.source !== "seed" && fbAgeMin > 60) {
    stale.textContent = "Facebook numbers are over an hour old — the 15-minute updater may be delayed.";
    stale.hidden = false;
    $("live-dot").className = "dot";
  } else {
    stale.hidden = true;
    $("live-dot").className = "dot";
  }

  renderCharts(sorted, grand, fbTotal, ytTotal, base);

  // Race bars
  const max = Math.max(1, ...sorted.map((b) => brandTotal(b.slug)));
  $("race").innerHTML = sorted.map((b) => {
    const total = brandTotal(b.slug);
    return `<div class="race-row">
      <span class="race-name">${b.name}</span>
      <span class="race-track"><span class="race-fill" style="display:block;background:${b.color};width:${((total / max) * 100).toFixed(1)}%"></span></span>
      <span class="race-total">${fmt(total)}</span>
    </div>`;
  }).join("");

  // Brand cards
  $("cards").innerHTML = sorted.map((b, i) => {
    const d = data.brands[b.slug] || {};
    const total = brandTotal(b.slug);
    const fbPct = total > 0 ? ((d.facebook_views || 0) / total) * 100 : 50;
    let today = "";
    const baseBrand = base && base.brands && base.brands[b.slug];
    if (baseBrand && typeof baseBrand.total === "number") {
      today = "Today " + signed(total - baseBrand.total) +
        " · FB " + signed((d.facebook_views || 0) - (baseBrand.facebook_views || 0)) +
        " · YT " + signed((d.youtube_views || 0) - (baseBrand.youtube_views || 0));
    }
    return `<article class="card" style="--brand:${b.color}">
      <div class="card-head">
        <span class="card-name">${b.name}</span>
        <span class="card-rank">#${i + 1}</span>
      </div>
      <div class="card-total" id="total-${b.slug}">${fmt(total)}</div>
      <div class="card-today">${today}</div>
      <div class="share" title="Facebook vs YouTube share">
        <span class="fb" style="width:${fbPct.toFixed(1)}%"></span>
        <span class="yt" style="width:${(100 - fbPct).toFixed(1)}%"></span>
      </div>
      <div class="card-grid">
        <span class="k">Facebook views</span><span class="v">${fmt(d.facebook_views)}</span>
        <span class="k">YouTube views</span><span class="v">${fmt(d.youtube_views)}</span>
        <span class="k">Subscribers</span><span class="v">${fmt(d.subscribers)}</span>
        <span class="k">Followers</span><span class="v">${fmt(d.followers)}</span>
      </div>
    </article>`;
  }).join("");
  for (const b of sorted) animateNumber($("total-" + b.slug), brandTotal(b.slug));
}

async function fetchJSON(url) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(url + " HTTP " + res.status);
  return res.json();
}

async function refreshData() {
  try {
    const bust = "?t=" + Date.now();
    const [freshData, freshHistory] = await Promise.all([
      fetchJSON("data.json" + bust),
      fetchJSON("history.json" + bust).catch(() => history)
    ]);
    // Never let a 15-min data.json overwrite fresher direct YouTube numbers.
    if (ytDirectOk && data && Date.parse(data.youtube_as_of) > Date.parse(freshData.youtube_as_of)) {
      for (const b of brands) {
        if (freshData.brands[b.slug] && data.brands[b.slug]) {
          freshData.brands[b.slug].youtube_views = data.brands[b.slug].youtube_views;
          freshData.brands[b.slug].subscribers = data.brands[b.slug].subscribers;
        }
      }
      freshData.youtube_as_of = data.youtube_as_of;
    }
    data = freshData;
    history = Array.isArray(freshHistory) ? freshHistory : history;
    lastFetchError = null;
  } catch (e) {
    lastFetchError = e; // keep last numbers on screen
  }
  render();
}

/* Direct YouTube polling (only when a restricted key is set in config.js). */
async function refreshYouTubeDirect() {
  const key = (window.BRAND_PULSE_CONFIG || {}).youtubeApiKey;
  if (!key || !brands.length || !data) return;
  try {
    const cached = JSON.parse(localStorage.getItem("bp-channel-ids") || "{}");
    const idBySlug = {};
    for (const b of brands) {
      idBySlug[b.slug] = b.youtube_channel_id || cached[b.slug] || null;
    }
    // Resolve unknown handles once, then cache them.
    for (const b of brands) {
      if (idBySlug[b.slug]) continue;
      const url = "https://www.googleapis.com/youtube/v3/channels?part=id&forHandle=" +
        encodeURIComponent(b.youtube_handle) + "&key=" + encodeURIComponent(key);
      const res = await fetch(url);
      if (!res.ok) throw new Error("YouTube resolve HTTP " + res.status);
      const json = await res.json();
      const id = json.items && json.items[0] && json.items[0].id;
      if (id) { idBySlug[b.slug] = id; cached[b.slug] = id; }
    }
    localStorage.setItem("bp-channel-ids", JSON.stringify(cached));

    const slugs = brands.filter((b) => idBySlug[b.slug]).map((b) => b.slug);
    if (!slugs.length) return;
    // Sum per-video views: channel viewCount lags badly (today's video can
    // have 1k views while the channel total barely moves).
    const ytGet = async (path) => {
      const r = await fetch("https://www.googleapis.com/youtube/v3/" + path + "&key=" + encodeURIComponent(key));
      if (!r.ok) throw new Error("YouTube HTTP " + r.status);
      return r.json();
    };
    const json = await ytGet("channels?part=statistics,contentDetails&id=" +
      slugs.map((s) => idBySlug[s]).join(","));
    const byId = {};
    for (const item of json.items || []) byId[item.id] = item;
    let any = false;
    for (const slug of slugs) {
      const item = byId[idBySlug[slug]];
      if (!item || !data.brands[slug]) continue;
      const stats = item.statistics || {};
      if (stats.subscriberCount != null) data.brands[slug].subscribers = Number(stats.subscriberCount);
      try {
        const uploads = item.contentDetails && item.contentDetails.relatedPlaylists &&
          item.contentDetails.relatedPlaylists.uploads;
        if (!uploads) throw new Error("no uploads playlist");
        const videoIds = [];
        let pageToken = "";
        for (let page = 0; page < 10; page++) {
          const pJson = await ytGet("playlistItems?part=contentDetails&playlistId=" +
            encodeURIComponent(uploads) + "&maxResults=50" +
            (pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : ""));
          for (const it of pJson.items || []) {
            if (it.contentDetails && it.contentDetails.videoId) videoIds.push(it.contentDetails.videoId);
          }
          pageToken = pJson.nextPageToken || "";
          if (!pageToken) break;
        }
        let sum = 0, seen = 0;
        for (let i = 0; i < videoIds.length; i += 50) {
          const vJson = await ytGet("videos?part=statistics&id=" + videoIds.slice(i, i + 50).join(","));
          for (const v of vJson.items || []) {
            if (v.statistics && v.statistics.viewCount != null) { sum += Number(v.statistics.viewCount); seen++; }
          }
        }
        if (seen) data.brands[slug].youtube_views = sum;
      } catch (e) { /* keep last views for this brand */ }
      any = true;
    }
    if (any) {
      data.youtube_as_of = new Date().toISOString();
      ytDirectOk = true;
      lastFetchError = null;
    }
  } catch (e) {
    lastFetchError = e; // keep last numbers; data.json path still works
  }
  render();
}

async function init() {
  try {
    const cfg = await fetchJSON("brands.json");
    brands = cfg.brands || [];
  } catch (e) {
    lastFetchError = e;
    $("freshness").textContent = "Could not load brands.json";
    return;
  }
  await refreshData();
  refreshYouTubeDirect();
  setInterval(refreshData, 30000);
  setInterval(refreshYouTubeDirect, 180000); // per-video sum costs more quota
  setInterval(render, 15000); // keep "Xs ago" honest between fetches
}

init();
