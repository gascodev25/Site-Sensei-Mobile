---
name: GCal sync-all reliability
description: Why sync-all silently failed and how to run it reliably on ITEX
---

## Three stacked silent failures

1. **Missing node-fetch peer deps** — `data-uri-to-buffer`, `fetch-blob`, `formdata-polyfill`, `node-domexception`, `web-streams-polyfill` were missing from ITEX `node_modules/`. Every API call threw MODULE_NOT_FOUND, caught by the try/catch, sync reported "0 failed" while creating nothing.

2. **bash `source` strips double-quotes from .env** — `GOOGLE_CALENDAR_CREDENTIALS={"type":...}` arrives in the process as `{type:...}` (invalid JSON). `JSON.parse` throws, caught silently, `getCalendarClient()` returns null, every sync is a no-op. **Fix**: wrap the value in single quotes in `.env`, or use `JSON.stringify(JSON.parse(raw))` in the deploy script to guarantee a valid single-line JSON value stored without bash interpretation.

3. **PM2 kills fire-and-forget during sync** — sync-all runs as a detached async IIFE inside the HTTP request handler. PM2's `max_memory_restart: 500M` fires during the sync (which can push memory to ~200MB+ with googleapis open connections), killing the process mid-way. Result: 95/342 services synced, rest silently dropped.

## How to run a full sync reliably

Write a standalone Node.js script (see `/tmp/gcal_sync.js` pattern) and SCP it to the server, then run with `nohup sudo node /tmp/gcal_sync.js > /tmp/gcal_sync.log 2>&1 &`. This runs outside PM2 and cannot be killed by a PM2 restart.

## Sync window

The `getUpcomingOccurrenceDates` range was changed from 365 days to **90 days** to reduce API calls from ~5,800 to ~1,537 total. This ensures sync-all completes in ~8 minutes (sequential API calls). Re-run monthly or after bulk changes.

**Why:** 365 days × weekly services = 52 events/service × 342 services = ~17,000 API calls. At ~100ms/call that is 28 minutes — long enough for PM2 to restart and kill it.

## GCP requirements (one-time per project)
- Enable Google Calendar API at `console.developers.google.com/apis/api/calendar-json.googleapis.com`
- Add service account email to calendar with **"Make changes to events"** permission
- Google Workspace admin must allow external sharing of secondary calendars (Admin Console → Apps → Google Workspace → Calendar → Sharing settings)
