import { google } from 'googleapis';
import { generateOccurrences } from '@shared/recurrence';
import type { Service } from '@shared/schema';

const SAST_OFFSET_MS = 2 * 60 * 60 * 1000; // UTC+2

function toSASTDateStr(d: Date): string {
  const sast = new Date(d.getTime() + SAST_OFFSET_MS);
  const y = sast.getUTCFullYear();
  const m = String(sast.getUTCMonth() + 1).padStart(2, '0');
  const day = String(sast.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function nextDateStr(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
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
  const base = tag ? `${clientName} — ${tag} ${typeLabel}` : `${clientName} — ${typeLabel}`;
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
  isCompleted = false
): Promise<string | null> {
  try {
    const response = await calendar.events.insert({
      calendarId,
      requestBody: {
        summary: formatEventTitle(service, clientName, isCompleted),
        description: formatEventDescription(service, teamName),
        start: { date: dateStr },
        end: { date: nextDateStr(dateStr) },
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
  isCompleted = false
): Promise<void> {
  const calendar = getCalendarClient();
  const calendarId = getCalendarId();
  if (!calendar || !calendarId) return;
  try {
    await calendar.events.update({
      calendarId,
      eventId: googleEventId,
      requestBody: {
        summary: formatEventTitle(service, clientName, isCompleted),
        description: formatEventDescription(service, teamName),
        start: { date: dateStr },
        end: { date: nextDateStr(dateStr) },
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
  gcalStorage: GCalStorage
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
        calendar, calendarId, service, clientName, teamName, dateStr, isCompleted
      );
      if (googleEventId) {
        await gcalStorage.saveGoogleCalendarEvent(service.id, dateStr, googleEventId);
      }
    }
    console.log(`[GoogleCalendar] Synced service ${service.id} — ${occurrenceDates.length} event(s)`);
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
