#!/usr/bin/env node
/* Brand Pulse updater — runs in GitHub Actions every 15 minutes.
   No dependencies (Node 20 global fetch). No Muse tokens, $0.
   Secrets (GitHub Actions secrets, never in code, never logged):
     YOUTUBE_API_KEY   - YouTube Data API v3 key
     FB_PAGE_TOKENS    - JSON map: {"minmath":"...","qawlan":"...", ...}
   If a secret is missing, previous values for that platform are kept and
   the script still exits 0, so the workflow is green before setup. */
import { readFile, writeFile, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const GRAPH = "https://graph.facebook.com/v21.0";
const YT = "https://www.googleapis.com/youtube/v3";

async function readJSON(name, fallback) {
  try { return JSON.parse(await readFile(join(ROOT, name), "utf8")); }
  catch { return fallback; }
}

async function writeJSONAtomic(name, value) {
  const tmp = join(ROOT, name + ".tmp");
  await writeFile(tmp, JSON.stringify(value, null, 2) + "\n");
  await rename(tmp, join(ROOT, name));
}

async function getJSON(url, headers) {
  const res = await fetch(url, { headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || body?.error?.errors?.[0]?.message || res.statusText;
    throw new Error("HTTP " + res.status + ": " + msg);
  }
  return body;
}

/* ---------- YouTube ---------- */
async function fetchYouTube(brands, data, key) {
  const idBySlug = {};
  for (const b of brands) {
    idBySlug[b.slug] = b.youtube_channel_id || null;
    if (!idBySlug[b.slug]) {
      const url = `${YT}/channels?part=id&forHandle=${encodeURIComponent(b.youtube_handle)}&key=${encodeURIComponent(key)}`;
      const json = await getJSON(url);
      idBySlug[b.slug] = json.items?.[0]?.id || null;
      if (!idBySlug[b.slug]) console.log(`youtube ${b.slug}: handle not resolved, keeping old values`);
    }
  }
  const slugs = brands.filter((b) => idBySlug[b.slug]).map((b) => b.slug);
  if (!slugs.length) return false;
  const url = `${YT}/channels?part=statistics,contentDetails&id=${slugs.map((s) => idBySlug[s]).join(",")}&key=${encodeURIComponent(key)}`;
  const json = await getJSON(url);
  const byId = {};
  for (const item of json.items || []) byId[item.id] = item;
  let any = false;
  for (const slug of slugs) {
    const item = byId[idBySlug[slug]];
    if (!item) continue;
    const stats = item.statistics || {};
    if (stats.subscriberCount != null) data.brands[slug].subscribers = Number(stats.subscriberCount);
    // Sum per-video views: channel viewCount lags badly (today's video can
    // have 1k views while the channel total barely moves).
    try {
      const uploads = item.contentDetails?.relatedPlaylists?.uploads;
      if (!uploads) throw new Error("no uploads playlist");
      const videoIds = [];
      let pageToken = "";
      for (let page = 0; page < 10; page++) {
        const pUrl = `${YT}/playlistItems?part=contentDetails&playlistId=${encodeURIComponent(uploads)}&maxResults=50` +
          (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "") + `&key=${encodeURIComponent(key)}`;
        const pJson = await getJSON(pUrl);
        for (const it of pJson.items || []) {
          if (it.contentDetails?.videoId) videoIds.push(it.contentDetails.videoId);
        }
        pageToken = pJson.nextPageToken || "";
        if (!pageToken) break;
      }
      let sum = 0, seen = 0;
      for (let i = 0; i < videoIds.length; i += 50) {
        const vUrl = `${YT}/videos?part=statistics&id=${videoIds.slice(i, i + 50).join(",")}&key=${encodeURIComponent(key)}`;
        const vJson = await getJSON(vUrl);
        for (const v of vJson.items || []) {
          if (v.statistics?.viewCount != null) { sum += Number(v.statistics.viewCount); seen++; }
        }
      }
      if (!seen) throw new Error("no video view counts");
      data.brands[slug].youtube_views = sum;
    } catch (e) {
      console.log(`youtube ${slug}: video sum failed (${e.message}), keeping old views`);
      if (stats.viewCount != null && !data.brands[slug].youtube_views) {
        data.brands[slug].youtube_views = Number(stats.viewCount);
      }
    }
    any = true;
  }
  return any;
}

/* ---------- Facebook ---------- */
async function fbSumVideoViews(pageId, token) {
  // Lifetime views summed over the Page's videos.
  let url = `${GRAPH}/${pageId}/videos?fields=views&limit=100`;
  let sum = 0, seen = 0, pages = 0;
  while (url && pages < 10) {
    const json = await getJSON(url, { Authorization: "Bearer " + token });
    for (const v of json.data || []) {
      if (typeof v.views === "number") { sum += v.views; seen++; }
    }
    url = json.paging?.next || null;
    pages++;
  }
  if (!seen) throw new Error("videos edge returned no view counts");
  return sum;
}

async function fbSumPostViews(pageId, token) {
  // Fallback: post_media_view insight summed over recent posts.
  let url = `${GRAPH}/${pageId}/posts?fields=insights.metric(post_media_view)&limit=50`;
  let sum = 0, seen = 0, pages = 0;
  while (url && pages < 6) {
    const json = await getJSON(url, { Authorization: "Bearer " + token });
    for (const post of json.data || []) {
      const val = post.insights?.data?.[0]?.values?.[0]?.value;
      if (typeof val === "number") { sum += val; seen++; }
    }
    url = json.paging?.next || null;
    pages++;
  }
  if (!seen) throw new Error("posts insights returned no view counts");
  return sum;
}

async function fetchFacebookBrand(brand, data, token) {
  let views;
  try {
    views = await fbSumVideoViews(brand.facebook_page_id, token);
  } catch (e) {
    console.log(`facebook ${brand.slug}: videos edge failed (${e.message}), trying posts insights`);
    views = await fbSumPostViews(brand.facebook_page_id, token);
  }
  data.brands[brand.slug].facebook_views = views;
  try {
    const info = await getJSON(
      `${GRAPH}/${brand.facebook_page_id}?fields=followers_count,fan_count`,
      { Authorization: "Bearer " + token }
    );
    const followers = info.followers_count ?? info.fan_count;
    if (typeof followers === "number") data.brands[brand.slug].followers = followers;
  } catch (e) {
    console.log(`facebook ${brand.slug}: followers fetch failed (${e.message}), keeping old value`);
  }
}

/* ---------- Main ---------- */
const { brands } = await readJSON("brands.json", { brands: [] });
const data = await readJSON("data.json", { source: "seed", brands: {} });
let history = await readJSON("history.json", []);
for (const b of brands) {
  data.brands[b.slug] ||= { facebook_views: 0, youtube_views: 0, subscribers: 0, followers: 0 };
}
const before = JSON.stringify(data.brands);

let ytOk = false, fbOkCount = 0;

const ytKey = process.env.YOUTUBE_API_KEY || "";
if (ytKey) {
  try {
    ytOk = await fetchYouTube(brands, data, ytKey);
    if (ytOk) data.youtube_as_of = new Date().toISOString();
  } catch (e) {
    console.log("youtube: fetch failed (" + e.message + "), keeping old values");
  }
} else {
  console.log("youtube: YOUTUBE_API_KEY not set, keeping old values");
}

let fbTokens = {};
try { fbTokens = JSON.parse(process.env.FB_PAGE_TOKENS || "{}"); }
catch { console.log("facebook: FB_PAGE_TOKENS is not valid JSON, keeping old values"); }

for (const brand of brands) {
  const token = fbTokens[brand.slug];
  if (!token) {
    console.log(`facebook ${brand.slug}: no token in FB_PAGE_TOKENS, keeping old values`);
    continue;
  }
  try {
    await fetchFacebookBrand(brand, data, token);
    fbOkCount++;
  } catch (e) {
    console.log(`facebook ${brand.slug}: fetch failed (${e.message}), keeping old values`);
  }
}
if (fbOkCount > 0) data.facebook_as_of = new Date().toISOString();

const fbOk = fbOkCount === brands.length && brands.length > 0;
if (ytOk && fbOk) data.source = "live";
else if (ytOk || fbOkCount > 0) data.source = "partial";
// else: source unchanged (seed stays seed until a real fetch succeeds)

const changed = JSON.stringify(data.brands) !== before;
if (changed || data.source !== "seed") {
  data.updated_at = new Date().toISOString();
  await writeJSONAtomic("data.json", data);
} else {
  console.log("no live data yet — data.json left as seed");
}

/* History: at most one snapshot per hour, only from live/partial data. */
if (ytOk || fbOkCount > 0) {
  const now = Date.now();
  const last = history.length ? Date.parse(history[history.length - 1].ts) : 0;
  if (now - last >= 55 * 60 * 1000) {
    const snap = { ts: new Date(now).toISOString(), total: 0, brands: {} };
    for (const b of brands) {
      const d = data.brands[b.slug];
      const total = (d.facebook_views || 0) + (d.youtube_views || 0);
      snap.brands[b.slug] = { facebook_views: d.facebook_views, youtube_views: d.youtube_views, total };
      snap.total += total;
    }
    history.push(snap);
  }
  const cutoff = now - 35 * 24 * 3600 * 1000;
  history = history.filter((s) => Date.parse(s.ts) >= cutoff);
  await writeJSONAtomic("history.json", history);
}

/* Summary (no secrets, ever). */
console.log("\nBrand            Facebook   YouTube     Total  Subs  Followers");
let grand = 0;
for (const b of brands) {
  const d = data.brands[b.slug];
  const total = (d.facebook_views || 0) + (d.youtube_views || 0);
  grand += total;
  console.log(
    b.name.padEnd(16),
    String(d.facebook_views).padStart(9),
    String(d.youtube_views).padStart(9),
    String(total).padStart(9),
    String(d.subscribers).padStart(5),
    String(d.followers).padStart(9)
  );
}
console.log("ALL 5 TOTAL".padEnd(16), "".padStart(9), "".padStart(9), String(grand).padStart(9));
console.log("source:", data.source);
