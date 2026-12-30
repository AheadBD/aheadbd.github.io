# Brand Pulse — Live Views

One page. All 5 brands. Facebook + YouTube views.

- Page: https://aheadbd.github.io/views/
- Cost: **$0**
- Muse tokens to run it: **0** (GitHub and your browser do the work)
- YouTube: updates every 60 seconds while the page is open (after step B), otherwise every 15 minutes
- Facebook: updates every 15 minutes

Until setup is done, the page shows seed numbers from 2026-12-30 03:23 with a **SEED DATA** badge. That is honest — it never pretends seed numbers are live.

---

## Setup (one time, about 15 minutes)

### A. GitHub Pages (already on — nothing to do)

This page lives in the `views/` folder of the existing `AheadBD/aheadbd.github.io` repo, the same repo as AHEAD. Pages is already enabled for it.

1. Open https://aheadbd.github.io/views/ — you should see the page with the SEED DATA badge.
2. If it says 404, wait 1–2 minutes after the files are pushed, then reload.

### B. YouTube key (free)

1. Open https://console.cloud.google.com/ and sign in with your Google account.
2. Create a new project. Name it anything, for example `brand-pulse`.
3. Go to **APIs & Services → Library**. Search **YouTube Data API v3**. Click **Enable**.
4. Go to **APIs & Services → Credentials → Create credentials → API key**.
5. Click the new key to edit it:
   - **Application restrictions:** Websites. Add: `https://aheadbd.github.io/*`
   - **API restrictions:** Restrict key → tick **YouTube Data API v3** only.
   - Click **Save**.
6. Copy this key (call it the **page key**). Paste it into `views/config.js` in the `AheadBD/aheadbd.github.io` repo, between the quotes: `youtubeApiKey: "PASTE_HERE"`. Commit the change. (This key is safe to show because it only works on your website and only for YouTube reading.)
7. Make a **second** API key the same way (step 4), but this time: **Application restrictions: None**, **API restrictions: YouTube Data API v3 only**. Save. This is the **robot key** — the GitHub robot is not a website, so a website-locked key would not work for it.
8. In GitHub, open the `AheadBD/aheadbd.github.io` repo: **Settings → Secrets and variables → Actions → New repository secret**. Name: `YOUTUBE_API_KEY`. Value: the robot key. Click **Add secret**. Never paste the robot key anywhere else.

Free limit is 10,000 units per day. This page uses about 1 unit per minute while open, and 1 unit per 15 minutes in the background. You will not hit the limit.

### C. Facebook Page tokens (free)

Facebook needs a permission key for each Page. You make them once. They do not expire if you follow these steps in order.

**Never paste any token in chat. Tokens go only into GitHub Secrets.**

1. Open https://developers.facebook.com/ and sign in with your Facebook account.
2. **My Apps → Create App**. Choose type **Business** (or "Other" if Business is not shown). Name it `Brand Pulse`. Create it.
3. Open the **Graph API Explorer**: https://developers.facebook.com/tools/explorer/
4. At the top right, select your new app **Brand Pulse**.
5. Click **Generate Access Token**. Tick these 3 permissions:
   - `pages_show_list`
   - `pages_read_engagement`
   - `read_insights`
6. Click **Generate Access Token** again and approve the Facebook popup. You now have a short token (it dies in about 1 hour — that is normal, next step fixes it).
7. Make it long-lived. You need your **App ID** and **App Secret** from **My Apps → Brand Pulse → Settings → Basic**. Open this address in your browser, replacing the 3 placeholders:

   ```
   https://graph.facebook.com/v21.0/oauth/access_token?grant_type=fb_exchange_token&client_id=YOUR_APP_ID&client_secret=YOUR_APP_SECRET&fb_exchange_token=YOUR_SHORT_TOKEN
   ```

   The page shows a new token. This is your **long token** (about 60 days).
8. Get the 5 Page tokens. Open this address, replacing the placeholder with your long token:

   ```
   https://graph.facebook.com/v21.0/me/accounts?fields=name,access_token&access_token=YOUR_LONG_TOKEN
   ```

   You will see a list with each Page name and its own `access_token`. Page tokens made from a long token **do not expire**.
9. In GitHub, open the `AheadBD/aheadbd.github.io` repo: **Settings → Secrets and variables → Actions → New repository secret**.
   - Name: `FB_PAGE_TOKENS`
   - Value: one line of JSON with the 5 tokens, like this (replace each `TOKEN` with that Page's token from step 8):

   ```json
   {"minmath":"TOKEN","qawlan":"TOKEN","mintory":"TOKEN","minquiz":"TOKEN","featherly":"TOKEN"}
   ```

   | Key | Page |
   |---|---|
   | `minmath` | MinMath |
   | `qawlan` | Qawlan Sadida |
   | `mintory` | Mintory |
   | `minquiz` | MinQuiz |
   | `featherly` | Featherly |

10. Click **Add secret**.

### D. Run it once by hand

1. In GitHub, open the `AheadBD/aheadbd.github.io` repo and click the **Actions** tab.
2. Click **Update views** on the left.
3. Click **Run workflow → Run workflow**.
4. Wait about 30 seconds. Open the run and check the log — it prints a small table with your 5 brands.
5. Open https://aheadbd.github.io/views/ — the badge should now say **LIVE** and the numbers are real.

After that, it runs by itself every 15 minutes. You do nothing.

---

## How it works (simple)

| Part | Who does the work | How often |
|---|---|---|
| YouTube numbers | Your browser asks YouTube directly | Every 60 seconds while page is open |
| Facebook numbers | A free GitHub robot asks Facebook and writes `data.json` | Every 15 minutes |
| Today's gain | The robot saves 1 snapshot per hour in `history.json`; the page compares with midnight | Automatic |
| Muse | Nothing. Muse only built this once | Never |

## If something looks wrong

- **Badge says SEED DATA:** setup is not finished, or the workflow has not run yet. Do step D.
- **Badge says PARTIAL DATA:** only one platform is connected. Check which secret is missing (B or C).
- **Facebook numbers old:** open GitHub **Actions** and look at the last run's log. It says in plain words what failed.
- **A token stops working** (rare — for example after a Facebook password change): repeat step C and update the `FB_PAGE_TOKENS` secret.

## Files

| File | What it is |
|---|---|
| `views/index.html`, `views/style.css`, `views/app.js` | The page |
| `views/config.js` | Where the restricted YouTube key goes |
| `views/brands.json` | The 5 brands: Page IDs, handles, colours |
| `views/data.json` | Latest numbers (written by the robot) |
| `views/history.json` | Hourly snapshots for "today's gain" (written by the robot) |
| `views/scripts/fetch.mjs` | The robot's script |
| `.github/workflows/update-views.yml` | The robot's schedule |
