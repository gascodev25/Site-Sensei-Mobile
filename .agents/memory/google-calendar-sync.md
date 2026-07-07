---
name: Google Calendar Sync
description: How the Google Calendar integration works — auth method, secrets, sync triggers, and initial population.
---

# Google Calendar Sync

## Auth method
Service Account JWT (not OAuth). Credentials stored as `GOOGLE_CALENDAR_CREDENTIALS` (full JSON string) and `GOOGLE_CALENDAR_ID` secrets in Replit. Calendar must be shared with the service account email ("Make changes to events").

## Key files
- `server/googleCalendar.ts` — all Google API calls, occurrence generation, sync/remove helpers
- `shared/schema.ts` — `googleCalendarEventIds` table tracks serviceId + occurrenceDate → googleEventId
- `server/storage.ts` — `getGoogleCalendarEvents`, `saveGoogleCalendarEvent`, `deleteGoogleCalendarEvents`
- `server/routes.ts` — fire-and-forget sync after POST/PUT/DELETE/complete/split on services

## Sync triggers
- Create service → sync
- Update service → delete old events + recreate
- Delete service → remove events first, then delete record
- Complete service → resync (marks completed occurrence with ✓ prefix)
- Split service → sync both original (trimmed) and new series

## Recurring services
Uses existing `generateOccurrences()` from `shared/recurrence.ts`. Generates next 12 months of occurrences. Each occurrence = separate Google Calendar event (all-day). Completed occurrences get `✓` prefix.

## Initial sync
`POST /api/google-calendar/sync-all` (superuser/manager only) — iterates all scheduled services and syncs them. Run once after setup.

**Why:** If credentials are absent, `isGoogleCalendarConfigured()` returns false and all sync calls are no-ops — so the app works fine without setup.
