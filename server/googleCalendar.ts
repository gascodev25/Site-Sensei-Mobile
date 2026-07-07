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
  const slot = slotIndex % MAX_SLOTS;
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
  const rangeEnd = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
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
  getGoogleCalendarEvents(serviceId: number): Promise<{ id: number; serviceId: number; occurrenceDate: string | null; googleEventId: string }[]>;
  saveGoogleCalendarEvent(serviceId: number, occurrenceDate: string | null, googleEventId: string): Promise<void>;
  deleteGoogleCalendarEvents(serviceId: number): Promise<void>;
}

export async function syncServiceToCalendar(
  service: Service,
  clientName: string,
  teamName: string,
  gcalStorage: GCalStorage,
  slotIndex = 0
): Promise<void> {
  try {
    const calendar = getCalendarClient();
    const calendarId = getCalendarId();
    if (!calendar || !calendarId) return;

    const existing = await gcalStorage.getGoogleCalendarEvents(service.id);
    await Promise.all(existing.map(e => deleteCalendarEventById(e.googleEventId)));
    await gcalStorage.deleteGoogleCalendarEvents(service.id);

    if (service.status === 'missed') return;

    const occurrenceDates = getUpcomingOccurrenceDates(service);
    if (occurrenceDates.length === 0) return;

    const completedSet = new Set(
      ((service.completedDates as string[]) || []).map(d => d.substring(0, 10))
    );

    for (const dateStr of occurrenceDates) {
      const isCompleted = completedSet.has(dateStr);
      const googleEventId = await createCalendarEvent(
        calendar, calendarId, service, clientName, teamName, dateStr, isCompleted, slotIndex
      );
      if (googleEventId) {
        await gcalStorage.saveGoogleCalendarEvent(service.id, dateStr, googleEventId);
      }
    }
    console.log(`[GoogleCalendar] Synced service ${service.id} (slot ${slotIndex}) — ${occurrenceDates.length} event(s)`);
  } catch (err) {
    console.error(`[GoogleCalendar] syncServiceToCalendar failed for service ${service.id}:`, err);
  }
}

export async function removeServiceFromCalendar(
  serviceId: number,
  gcalStorage: GCalStorage
): Promise<void> {
  try {
    const calendar = getCalendarClient();
    const calendarId = getCalendarId();
    if (!calendar || !calendarId) return;

    const existing = await gcalStorage.getGoogleCalendarEvents(serviceId);
    await Promise.all(existing.map(e => deleteCalendarEventById(e.googleEventId)));
    await gcalStorage.deleteGoogleCalendarEvents(serviceId);
    console.log(`[GoogleCalendar] Removed ${existing.length} event(s) for service ${serviceId}`);
  } catch (err) {
    console.error(`[GoogleCalendar] removeServiceFromCalendar failed for service ${serviceId}:`, err);
  }
}

export function isGoogleCalendarConfigured(): boolean {
  return !!(
    process.env.GOOGLE_CALENDAR_CREDENTIALS &&
    process.env.GOOGLE_CALENDAR_ID &&
    process.env.GOOGLE_CALENDAR_SYNC_ENABLED === 'true'
  );
}
