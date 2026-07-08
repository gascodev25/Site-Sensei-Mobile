import { google } from 'googleapis';
import { generateOccurrences } from '@shared/recurrence';
import type { Service } from '@shared/schema';

const SAST_OFFSET_MS = 2 * 60 * 60 * 1000; // UTC+2
const BASE_HOUR = 8; // events start at 08:00 SAST
const SLOT_MINUTES = 15;
const MAX_SLOTS = 40; // 08:00 – 17:45

function toSASTDateStr(d: Date): string {
  const sast = new Date(d.getTime() + SAST_OFFSET_MS);
  const y = sast.getUTCFullYear();
  const m = String(sast.getUTCMonth() + 1).padStart(2, '0');
  const day = String(sast.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function slotToDateTimes(dateStr: string, slotIndex: number): { start: string; end: string } {
  // No wrapping: if a day ever has more than MAX_SLOTS services, the extra
  // events continue past 17:45 rather than overlapping earlier slots.
  const slot = slotIndex;
  const startMins = BASE_HOUR * 60 + slot * SLOT_MINUTES;
  const endMins = startMins + SLOT_MINUTES;
  const fmt = (mins: number) => {
    const h = String(Math.floor(mins / 60)).padStart(2, '0');
    const m = String(mins % 60).padStart(2, '0');
    return `${h}:${m}:00`;
  };
  return {
    start: `${dateStr}T${fmt(startMins)}+02:00`,
    end:   `${dateStr}T${fmt(endMins)}+02:00`,
  };
}

function getCalendarClient() {
  const credStr = process.env.GOOGLE_CALENDAR_CREDENTIALS;
  if (!credStr) return null;
  try {
    const creds = JSON.parse(credStr);
    const auth = new google.auth.JWT({
      email: creds.client_email,
      key: creds.private_key,
      scopes: ['https://www.googleapis.com/auth/calendar'],
    });
    return google.calendar({ version: 'v3', auth });
  } catch {
    return null;
  }
}

function getCalendarId(): string | null {
  return process.env.GOOGLE_CALENDAR_ID || null;
}

function formatEventTitle(service: Service, clientName: string, isCompleted = false): string {
  const tag = service.serviceTag || '';
  const typeLabel = service.type === 'service_contract' ? 'Service'
    : service.type === 'installation' ? 'Installation'
    : 'Service';
  const parts = [clientName, tag, typeLabel].filter(Boolean);
  const base = parts.join(' · ');
  return isCompleted ? `✓ ${base}` : base;
}

function formatEventDescription(service: Service, teamName: string): string {
  const priority = service.servicePriority || 'Routine';
  return [
    `Team: ${teamName}`,
    `Priority: ${priority}`,
    `Service ID: ${service.id}`,
    '',
    'Managed via ACG Works Service System — do not edit directly.',
  ].join('\n');
}

export function getUpcomingOccurrenceDates(service: Service): string[] {
  if (!service.installationDate) return [];

  const recurrencePattern = service.recurrencePattern as { interval?: string; end_date?: string } | null;

  if (!recurrencePattern?.interval) {
    return [toSASTDateStr(new Date(service.installationDate))];
  }

  const now = new Date();
  const endDate = recurrencePattern.end_date ? new Date(recurrencePattern.end_date) : null;
  const rangeEnd = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
  const excludedDates = (service.excludedDates as string[]) || [];

  const occurrences = generateOccurrences(new Date(service.installationDate), recurrencePattern.interval, {
    rangeStart: now,
    rangeEnd,
    endDate,
    excludedDates,
  });

  return occurrences.map(toSASTDateStr);
}

async function createCalendarEvent(
  calendar: any,
  calendarId: string,
  service: Service,
  clientName: string,
  teamName: string,
  dateStr: string,
  isCompleted = false,
  slotIndex = 0
): Promise<string | null> {
  try {
    const { start, end } = slotToDateTimes(dateStr, slotIndex);
    const response = await calendar.events.insert({
      calendarId,
      requestBody: {
        summary: formatEventTitle(service, clientName, isCompleted),
        description: formatEventDescription(service, teamName),
        start: { dateTime: start, timeZone: 'Africa/Johannesburg' },
        end:   { dateTime: end,   timeZone: 'Africa/Johannesburg' },
        extendedProperties: {
          private: { acgServiceId: String(service.id), acgDate: dateStr },
        },
      },
    });
    return response.data.id || null;
  } catch (err) {
    console.error('[GoogleCalendar] Failed to create event:', err);
    return null;
  }
}

export async function deleteCalendarEventById(googleEventId: string): Promise<void> {
  const calendar = getCalendarClient();
  const calendarId = getCalendarId();
  if (!calendar || !calendarId) return;
  try {
    await calendar.events.delete({ calendarId, eventId: googleEventId });
  } catch (err: any) {
    if (err?.code !== 410) {
      console.error('[GoogleCalendar] Failed to delete event:', err);
    }
  }
}

export async function updateCalendarEventById(
  googleEventId: string,
  service: Service,
  clientName: string,
  teamName: string,
  dateStr: string,
  isCompleted = false,
  slotIndex = 0
): Promise<void> {
  const calendar = getCalendarClient();
  const calendarId = getCalendarId();
  if (!calendar || !calendarId) return;
  try {
    const { start, end } = slotToDateTimes(dateStr, slotIndex);
    await calendar.events.update({
      calendarId,
      eventId: googleEventId,
      requestBody: {
        summary: formatEventTitle(service, clientName, isCompleted),
        description: formatEventDescription(service, teamName),
        start: { dateTime: start, timeZone: 'Africa/Johannesburg' },
        end:   { dateTime: end,   timeZone: 'Africa/Johannesburg' },
      },
    });
  } catch (err) {
    console.error('[GoogleCalendar] Failed to update event:', err);
  }
}

export interface GCalStorage {
  getGoogleCalendarEvents(serviceId: number): Promise<{ id: number; serviceId: number; occurrenceDate: string | null; googleEventId: string; slotIndex: number }[]>;
  getGoogleCalendarEventsByDate(occurrenceDate: string): Promise<{ id: number; serviceId: number; googleEventId: string; slotIndex: number; clientName: string }[]>;
  saveGoogleCalendarEvent(serviceId: number, occurrenceDate: string | null, googleEventId: string, slotIndex: number): Promise<void>;
  deleteGoogleCalendarEvents(serviceId: number): Promise<void>;
  deleteAllGoogleCalendarEvents(): Promise<void>;
  updateGoogleCalendarEventSlot(id: number, slotIndex: number): Promise<void>;
}

// Serialize all calendar mutations through a single in-process queue so
// concurrent fire-and-forget syncs can't interleave (which would reintroduce
// duplicates or corrupt slot assignments).
let syncQueue: Promise<unknown> = Promise.resolve();
let fullSyncInProgress = false;

function enqueueSync<T>(fn: () => Promise<T>): Promise<T> {
  const run = syncQueue.then(fn, fn);
  syncQueue = run.catch(() => {});
  return run;
}

export function isFullSyncInProgress(): boolean {
  return fullSyncInProgress;
}

// Delete any calendar events tagged with this service ID that we don't know about
// (orphans from interrupted syncs) — prevents duplicates.
async function deleteTaggedOrphans(
  calendar: any,
  calendarId: string,
  serviceId: number,
  knownEventIds: Set<string>
): Promise<void> {
  try {
    let pageToken: string | undefined;
    do {
      const res = await calendar.events.list({
        calendarId,
        privateExtendedProperty: [`acgServiceId=${serviceId}`],
        maxResults: 250,
        pageToken,
        showDeleted: false,
      });
      for (const ev of res.data.items || []) {
        if (ev.id && !knownEventIds.has(ev.id)) {
          await deleteCalendarEventById(ev.id);
        }
      }
      pageToken = res.data.nextPageToken || undefined;
    } while (pageToken);
  } catch (err) {
    console.error(`[GoogleCalendar] Orphan cleanup failed for service ${serviceId}:`, err);
  }
}

// Re-pack a day's events into contiguous 15-min slots starting at 08:00,
// sorted A–Z by client name. Only patches events whose slot changed.
async function resequenceDate(
  calendar: any,
  calendarId: string,
  dateStr: string,
  gcalStorage: GCalStorage
): Promise<void> {
  const rows = await gcalStorage.getGoogleCalendarEventsByDate(dateStr);
  rows.sort((a, b) => {
    const an = a.clientName.toLowerCase();
    const bn = b.clientName.toLowerCase();
    return an < bn ? -1 : an > bn ? 1 : a.serviceId - b.serviceId;
  });
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.slotIndex === i) continue;
    const { start, end } = slotToDateTimes(dateStr, i);
    try {
      await calendar.events.patch({
        calendarId,
        eventId: row.googleEventId,
        requestBody: {
          start: { dateTime: start, timeZone: 'Africa/Johannesburg' },
          end:   { dateTime: end,   timeZone: 'Africa/Johannesburg' },
        },
      });
      await gcalStorage.updateGoogleCalendarEventSlot(row.id, i);
    } catch (err) {
      console.error(`[GoogleCalendar] Failed to resequence event on ${dateStr}:`, err);
    }
  }
}

export function syncServiceToCalendar(
  service: Service,
  clientName: string,
  teamName: string,
  gcalStorage: GCalStorage
): Promise<void> {
  return enqueueSync(() => doSyncServiceToCalendar(service, clientName, teamName, gcalStorage));
}

async function doSyncServiceToCalendar(
  service: Service,
  clientName: string,
  teamName: string,
  gcalStorage: GCalStorage
): Promise<void> {
  try {
    const calendar = getCalendarClient();
    const calendarId = getCalendarId();
    if (!calendar || !calendarId) return;

    const existing = await gcalStorage.getGoogleCalendarEvents(service.id);
    const oldDates = existing.map(e => e.occurrenceDate).filter((d): d is string => !!d);
    const knownIds = new Set(existing.map(e => e.googleEventId));
    for (const e of existing) {
      await deleteCalendarEventById(e.googleEventId);
    }
    await gcalStorage.deleteGoogleCalendarEvents(service.id);
    // Duplicate check: remove any tagged events left behind by interrupted syncs
    await deleteTaggedOrphans(calendar, calendarId, service.id, knownIds);

    let newDates: string[] = [];
    if (service.status !== 'missed') {
      newDates = getUpcomingOccurrenceDates(service);
      const completedSet = new Set(
        ((service.completedDates as string[]) || []).map(d => d.substring(0, 10))
      );
      for (const dateStr of newDates) {
        // Append at the end of the day; resequenceDate below fixes ordering
        const onDate = await gcalStorage.getGoogleCalendarEventsByDate(dateStr);
        const slot = onDate.length;
        const isCompleted = completedSet.has(dateStr);
        const googleEventId = await createCalendarEvent(
          calendar, calendarId, service, clientName, teamName, dateStr, isCompleted, slot
        );
        if (googleEventId) {
          await gcalStorage.saveGoogleCalendarEvent(service.id, dateStr, googleEventId, slot);
        }
      }
    }

    // Re-pack every affected day so events stack contiguously from 08:00
    const affectedDates = Array.from(new Set([...oldDates, ...newDates]));
    for (const dateStr of affectedDates) {
      await resequenceDate(calendar, calendarId, dateStr, gcalStorage);
    }
    console.log(`[GoogleCalendar] Synced service ${service.id} — ${newDates.length} event(s), ${affectedDates.length} day(s) resequenced`);
  } catch (err) {
    console.error(`[GoogleCalendar] syncServiceToCalendar failed for service ${service.id}:`, err);
  }
}

export function removeServiceFromCalendar(
  serviceId: number,
  gcalStorage: GCalStorage
): Promise<void> {
  return enqueueSync(() => doRemoveServiceFromCalendar(serviceId, gcalStorage));
}

async function doRemoveServiceFromCalendar(
  serviceId: number,
  gcalStorage: GCalStorage
): Promise<void> {
  try {
    const calendar = getCalendarClient();
    const calendarId = getCalendarId();
    if (!calendar || !calendarId) return;

    const existing = await gcalStorage.getGoogleCalendarEvents(serviceId);
    const affectedDates = Array.from(new Set(existing.map(e => e.occurrenceDate).filter((d): d is string => !!d)));
    const knownIds = new Set(existing.map(e => e.googleEventId));
    for (const e of existing) {
      await deleteCalendarEventById(e.googleEventId);
    }
    await gcalStorage.deleteGoogleCalendarEvents(serviceId);
    await deleteTaggedOrphans(calendar, calendarId, serviceId, knownIds);

    // Close up the gaps left on each affected day
    for (const dateStr of affectedDates) {
      await resequenceDate(calendar, calendarId, dateStr, gcalStorage);
    }
    console.log(`[GoogleCalendar] Removed ${existing.length} event(s) for service ${serviceId}`);
  } catch (err) {
    console.error(`[GoogleCalendar] removeServiceFromCalendar failed for service ${serviceId}:`, err);
  }
}

// Full re-sync: wipes the entire calendar (removes duplicates/orphans), then
// rebuilds day by day with contiguous 15-min slots sorted A–Z by client.
export function syncAllServicesToCalendar(
  items: Array<{ service: Service; clientName: string; teamName: string }>,
  gcalStorage: GCalStorage
): Promise<{ wiped: number; created: number; days: number }> {
  if (fullSyncInProgress) {
    return Promise.reject(new Error('A full calendar sync is already in progress'));
  }
  fullSyncInProgress = true;
  return enqueueSync(() =>
    doSyncAllServicesToCalendar(items, gcalStorage).finally(() => {
      fullSyncInProgress = false;
    })
  );
}

async function doSyncAllServicesToCalendar(
  items: Array<{ service: Service; clientName: string; teamName: string }>,
  gcalStorage: GCalStorage
): Promise<{ wiped: number; created: number; days: number }> {
  const calendar = getCalendarClient();
  const calendarId = getCalendarId();
  if (!calendar || !calendarId) return { wiped: 0, created: 0, days: 0 };

  // 1. Collect every event currently in the calendar, then delete them all
  const allEventIds: string[] = [];
  let pageToken: string | undefined;
  do {
    const res = await calendar.events.list({
      calendarId,
      maxResults: 2500,
      pageToken,
      showDeleted: false,
      singleEvents: true,
    });
    for (const ev of res.data.items || []) {
      if (ev.id) allEventIds.push(ev.id);
    }
    pageToken = res.data.nextPageToken || undefined;
  } while (pageToken);

  let wiped = 0;
  for (const id of allEventIds) {
    await deleteCalendarEventById(id);
    wiped++;
    if (wiped % 50 === 0) {
      console.log(`[GoogleCalendar] Wiped ${wiped}/${allEventIds.length} old events`);
      await new Promise(r => setTimeout(r, 200));
    }
  }
  await gcalStorage.deleteAllGoogleCalendarEvents();
  console.log(`[GoogleCalendar] Calendar wiped: ${wiped} events removed`);

  // 2. Build map of date -> occurrences
  const dayMap = new Map<string, Array<{ service: Service; clientName: string; teamName: string; isCompleted: boolean }>>();
  for (const { service, clientName, teamName } of items) {
    const completedSet = new Set(
      ((service.completedDates as string[]) || []).map(d => d.substring(0, 10))
    );
    for (const dateStr of getUpcomingOccurrenceDates(service)) {
      if (!dayMap.has(dateStr)) dayMap.set(dateStr, []);
      dayMap.get(dateStr)!.push({ service, clientName, teamName, isCompleted: completedSet.has(dateStr) });
    }
  }

  // 3. Create events day by day, A–Z, contiguous slots from 08:00
  let created = 0;
  const dates = Array.from(dayMap.keys()).sort();
  for (const dateStr of dates) {
    const entries = dayMap.get(dateStr)!;
    entries.sort((a, b) => {
      const an = a.clientName.toLowerCase();
      const bn = b.clientName.toLowerCase();
      return an < bn ? -1 : an > bn ? 1 : a.service.id - b.service.id;
    });
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const googleEventId = await createCalendarEvent(
        calendar, calendarId, e.service, e.clientName, e.teamName, dateStr, e.isCompleted, i
      );
      if (googleEventId) {
        await gcalStorage.saveGoogleCalendarEvent(e.service.id, dateStr, googleEventId, i);
        created++;
      }
    }
    console.log(`[GoogleCalendar] ${dateStr}: ${entries.length} events created`);
    await new Promise(r => setTimeout(r, 100));
  }

  return { wiped, created, days: dates.length };
}

export function isGoogleCalendarConfigured(): boolean {
  return !!(
    process.env.GOOGLE_CALENDAR_CREDENTIALS &&
    process.env.GOOGLE_CALENDAR_ID &&
    process.env.GOOGLE_CALENDAR_SYNC_ENABLED === 'true'
  );
}
