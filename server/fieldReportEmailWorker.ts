import type { Client, FieldReport, Service } from "@shared/schema";
import type { IStorage } from "./storage";
import {
  getServiceReportMessageId,
  getServiceReportResendMessageId,
  isGoogleWorkspaceEmailConfigured,
  sendClientServiceReport,
  wasClientServiceReportSent,
} from "./serviceReportEmail";

const MAX_ATTEMPTS = 5;
const POLL_INTERVAL_MS = 60_000;

export const FIELD_REPORT_EMAIL_STATUSES = {
  PENDING: "pending",
  SENDING: "sending",
  SENT: "sent",
  RETRYABLE_FAILURE: "retryable_failure",
  FAILED: "failed",
  BLOCKED_MISSING_RECIPIENT: "blocked_missing_recipient",
  BLOCKED_INVALID_RECIPIENT: "blocked_invalid_recipient",
} as const;

export function isValidClientEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export async function getServiceReportBccRecipients(
  storage: IStorage,
  clientEmail: string,
): Promise<string[]> {
  const clientAddress = clientEmail.trim().toLowerCase();
  const recipients = new Set<string>();
  for (const user of await storage.getAllUsers()) {
    const email = user.email?.trim();
    if (
      user.receiveServiceReportCopies
      && email
      && isValidClientEmail(email)
      && email.toLowerCase() !== clientAddress
    ) {
      recipients.add(email.toLowerCase());
    }
  }
  return Array.from(recipients);
}

export async function queueFieldReportEmail(
  storage: IStorage,
  service: Service,
  report: FieldReport,
  client: Client | undefined,
): Promise<void> {
  const recipientEmail = client?.email?.trim() || null;
  let status: string = FIELD_REPORT_EMAIL_STATUSES.PENDING;
  let lastError: string | null = null;

  if (!recipientEmail) {
    status = FIELD_REPORT_EMAIL_STATUSES.BLOCKED_MISSING_RECIPIENT;
    lastError = "Client has no email address";
  } else if (!isValidClientEmail(recipientEmail)) {
    status = FIELD_REPORT_EMAIL_STATUSES.BLOCKED_INVALID_RECIPIENT;
    lastError = "Client email address is invalid";
  }

  await storage.createFieldReportEmailDelivery({
    serviceId: service.id,
    completionDate: report.completionDate,
    recipientEmail,
    status,
    lastError,
  });
}

export async function reconcileMissingFieldReportEmails(
  storage: IStorage,
  limit = 500,
): Promise<number> {
  const reports = await storage.getFieldReportsMissingEmailDelivery(limit);
  for (const report of reports) {
    const service = await storage.getServiceWithStockItems(report.serviceId);
    if (!service) continue;
    const client = await storage.getClient(service.clientId);
    await queueFieldReportEmail(storage, service, report, client);
  }
  return reports.length;
}

export async function refreshClientReportEmailDeliveries(
  storage: IStorage,
  clientId: number,
  email: string | null | undefined,
): Promise<void> {
  const recipientEmail = email?.trim() || null;
  const valid = !!recipientEmail && isValidClientEmail(recipientEmail);
  await storage.refreshUnsentFieldReportEmailDeliveries(
    clientId,
    recipientEmail,
    !recipientEmail
      ? FIELD_REPORT_EMAIL_STATUSES.BLOCKED_MISSING_RECIPIENT
      : valid
        ? FIELD_REPORT_EMAIL_STATUSES.PENDING
        : FIELD_REPORT_EMAIL_STATUSES.BLOCKED_INVALID_RECIPIENT,
    !recipientEmail
      ? "Client has no email address"
      : valid
        ? null
        : "Client email address is invalid",
  );
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 1000);
  return String(error).slice(0, 1000);
}

export function getDeliveryFailureUpdate(
  attempts: number,
  error: unknown,
  now = Date.now(),
) {
  const terminal = attempts >= MAX_ATTEMPTS;
  const retryDelay = Math.min(60 * 60 * 1000, 2 ** attempts * 60_000);
  return {
    status: terminal
      ? FIELD_REPORT_EMAIL_STATUSES.FAILED
      : FIELD_REPORT_EMAIL_STATUSES.RETRYABLE_FAILURE,
    nextAttemptAt: terminal ? null : new Date(now + retryDelay),
    lastError: getErrorMessage(error),
  };
}

export async function processPendingFieldReportEmails(
  storage: IStorage,
  limit = 10,
): Promise<number> {
  if (!isGoogleWorkspaceEmailConfigured()) return 0;

  const pending = await storage.getPendingFieldReportEmailDeliveries(limit);
  let processed = 0;

  for (const delivery of pending) {
    const claimed = await storage.claimFieldReportEmailDelivery(delivery.id);
    if (!claimed) continue;
    processed++;

    try {
      if (!claimed.recipientEmail || !isValidClientEmail(claimed.recipientEmail)) {
        await storage.updateFieldReportEmailDelivery(claimed.id, {
          status: claimed.recipientEmail
            ? FIELD_REPORT_EMAIL_STATUSES.BLOCKED_INVALID_RECIPIENT
            : FIELD_REPORT_EMAIL_STATUSES.BLOCKED_MISSING_RECIPIENT,
          lastError: claimed.recipientEmail
            ? "Client email address is invalid"
            : "Client has no email address",
          nextAttemptAt: null,
        });
        continue;
      }

      const service = await storage.getServiceWithStockItems(claimed.serviceId);
      const report = await storage.getFieldReport(claimed.serviceId, claimed.completionDate);
      const client = service ? await storage.getClient(service.clientId) : undefined;
      if (!service || !report || !client) {
        throw new Error("Service, client, or field report could not be found");
      }

      const stableMessageId = getServiceReportMessageId(service.id, report.completionDate);
      if (claimed.attempts > 1) {
        const existingProviderId = await wasClientServiceReportSent(stableMessageId);
        if (existingProviderId) {
          await storage.updateFieldReportEmailDelivery(claimed.id, {
            status: FIELD_REPORT_EMAIL_STATUSES.SENT,
            sentAt: new Date(),
            providerMessageId: existingProviderId,
            nextAttemptAt: null,
            lastError: null,
          });
          continue;
        }
      }

      const bcc = await getServiceReportBccRecipients(storage, claimed.recipientEmail);
      const providerMessageId = await sendClientServiceReport(
        claimed.recipientEmail,
        service,
        client,
        report,
        stableMessageId,
        bcc,
      );
      await storage.updateFieldReportEmailDelivery(claimed.id, {
        status: FIELD_REPORT_EMAIL_STATUSES.SENT,
        sentAt: new Date(),
        providerMessageId,
        nextAttemptAt: null,
        lastError: null,
      });
      console.log(`[FieldReportEmail] Sent report for service ${claimed.serviceId} (${claimed.completionDate})`);
    } catch (error) {
      const attempts = claimed.attempts ?? 1;
      const terminal = attempts >= MAX_ATTEMPTS;
      await storage.updateFieldReportEmailDelivery(
        claimed.id,
        getDeliveryFailureUpdate(attempts, error),
      );
      console.error(
        `[FieldReportEmail] ${terminal ? "Failed permanently" : "Will retry"} report for service ${claimed.serviceId}:`,
        error,
      );
    }
  }

  return processed;
}

export async function resendFieldReportEmail(
  storage: IStorage,
  deliveryId: number,
  recipientEmail: string,
): Promise<void> {
  if (!isGoogleWorkspaceEmailConfigured()) {
    throw new Error("Google Workspace email is not configured");
  }

  const claimed = await storage.claimFieldReportEmailDeliveryForResend(deliveryId, recipientEmail);
  if (!claimed) {
    throw new Error("This report is no longer eligible for a resend");
  }

  try {
    if (!claimed.recipientEmail || !isValidClientEmail(claimed.recipientEmail)) {
      throw new Error("The confirmed recipient email address is invalid");
    }

    const service = await storage.getServiceWithStockItems(claimed.serviceId);
    const report = await storage.getFieldReport(claimed.serviceId, claimed.completionDate);
    const client = service ? await storage.getClient(service.clientId) : undefined;
    const currentRecipient = client?.email?.trim() || null;
    if (!service || !report || !client) {
      throw new Error("Service, client, or field report could not be found");
    }
    if (!currentRecipient || currentRecipient.toLowerCase() !== claimed.recipientEmail.toLowerCase()) {
      throw new Error("The client recipient changed before the resend could be sent");
    }

    const bcc = await getServiceReportBccRecipients(storage, claimed.recipientEmail);
    const providerMessageId = await sendClientServiceReport(
      claimed.recipientEmail,
      service,
      client,
      report,
      getServiceReportResendMessageId(service.id, report.completionDate, claimed.attempts),
      bcc,
    );
    await storage.updateFieldReportEmailDelivery(claimed.id, {
      status: FIELD_REPORT_EMAIL_STATUSES.SENT,
      sentAt: new Date(),
      providerMessageId,
      nextAttemptAt: null,
      lastError: null,
    });
    console.log(`[FieldReportEmail] Resent report for service ${claimed.serviceId} (${claimed.completionDate})`);
  } catch (error) {
    await storage.updateFieldReportEmailDelivery(
      claimed.id,
      getDeliveryFailureUpdate(claimed.attempts ?? 1, error),
    );
    console.error(
      `[FieldReportEmail] Resend failed for service ${claimed.serviceId} (${claimed.completionDate}):`,
      error,
    );
    throw error;
  }
}

let workerStarted = false;

export function startFieldReportEmailWorker(storage: IStorage): void {
  if (workerStarted) return;
  workerStarted = true;

  const run = () => {
    reconcileMissingFieldReportEmails(storage)
      .then(() => processPendingFieldReportEmails(storage))
      .catch(error => {
        console.error("[FieldReportEmail] Worker cycle failed:", error);
      });
  };

  run();
  const timer = setInterval(run, POLL_INTERVAL_MS);
  timer.unref();
}