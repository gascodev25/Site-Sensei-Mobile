import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client, FieldReport, Service } from "../shared/schema";
import { fieldReportEmailResendSchema, insertClientSchema } from "../shared/schema";
import {
  buildRawServiceReportMessage,
  getServiceReportMessageId,
  getServiceReportResendMessageId,
  renderClientServiceReport,
  SERVICE_REPORT_SENDER,
} from "../server/serviceReportEmail";
import {
  FIELD_REPORT_EMAIL_STATUSES,
  getDeliveryFailureUpdate,
  getServiceReportBccRecipients,
  queueFieldReportEmail,
  reconcileMissingFieldReportEmails,
  refreshClientReportEmailDeliveries,
} from "../server/fieldReportEmailWorker";
import type { IStorage } from "../server/storage";

const service = {
  id: 42,
  clientId: 7,
  type: "service_contract",
  equipmentItems: [
    { id: 11, quantity: 2, equipment: { name: "DC Basins" } },
    { id: 12, quantity: 1, equipment: { name: "DC Showers" } },
  ],
} as Service;

const client = {
  id: 7,
  name: "Example Client",
  email: "reports@example.com",
  addressText: "1 Test Road",
} as Client;

const fieldReport = {
  id: 99,
  serviceId: 42,
  completionDate: "2026-09-02",
  startedAt: new Date("2026-09-02T06:15:00.000Z"),
  finishedAt: new Date("2026-09-02T07:45:00.000Z"),
  actualConsumables: [
    { id: 1, name: "Hand Soap", plannedQty: 98765, actualQty: 54321 },
  ],
  actualEquipment: [
    { id: 11, name: "DC Basins", plannedQty: 2, actualQty: 4 },
    { id: 12, name: "DC Showers", plannedQty: 1, actualQty: 0 },
  ],
  teamMemberName: "Staff <script>alert(1)</script>",
  teamSignature: "data:image/png;base64,aGVsbG8=",
  clientSignerName: "Client Signer",
  notes: "All work completed.",
  photos: [],
} as FieldReport;

test("client email accepts a valid address, allows blank legacy values, and rejects invalid input", () => {
  const base = {
    name: "Example",
    addressText: "1 Test Road",
    latitude: "-26.2041",
    longitude: "28.0473",
  };

  assert.equal(insertClientSchema.parse({ ...base, email: "client@example.com" }).email, "client@example.com");
  assert.equal(insertClientSchema.parse({ ...base, email: "" }).email, null);
  assert.throws(() => insertClientSchema.parse({ ...base, email: "not-an-email" }));
});

test("manual resend requires a confirmed recipient and generates a distinct message ID", () => {
  const request = fieldReportEmailResendSchema.parse({
    completionDate: fieldReport.completionDate,
    recipientEmail: " reports@example.com ",
  });
  assert.equal(request.recipientEmail, "reports@example.com");
  assert.throws(() => fieldReportEmailResendSchema.parse({
    completionDate: fieldReport.completionDate,
    recipientEmail: "not-an-email",
  }));

  const automaticId = getServiceReportMessageId(service.id, fieldReport.completionDate);
  const resendId = getServiceReportResendMessageId(service.id, fieldReport.completionDate, 6);
  assert.notEqual(resendId, automaticId);
  assert.match(resendId, /-resend-6@smarthygiene\.co\.za$/);
});

test("client-facing service report lists consumable names without quantities", () => {
  const rendered = renderClientServiceReport(service, client, fieldReport);

  assert.match(rendered.html, /Equipment serviced/);
  assert.match(rendered.html, /DC Basins/);
  assert.match(rendered.html, /<td>4<\/td>/);
  assert.doesNotMatch(rendered.html, /DC Showers/);
  assert.match(rendered.html, /Hand Soap/);
  assert.match(rendered.html, /Start time:<\/strong> 08:15/);
  assert.match(rendered.html, /Finish time:<\/strong> 09:45/);
  assert.doesNotMatch(rendered.html, /98765|54321|Planned|Actual|Difference/);
  assert.doesNotMatch(rendered.html, /<script>/);
  assert.match(rendered.html, /Staff &lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  const messageId = getServiceReportMessageId(service.id, fieldReport.completionDate);
  const raw = buildRawServiceReportMessage(
    client.email!,
    rendered,
    messageId,
    ["manager@example.com", "ops@example.com"],
  );
  const mime = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  assert.match(mime, new RegExp(`From: ${SERVICE_REPORT_SENDER}`));
  assert.match(mime, /To: reports@example.com/);
  assert.match(mime, /Bcc: manager@example.com, ops@example.com/);
  assert.match(mime, new RegExp(`Message-ID: <${messageId}>`));
});

test("legacy reports without equipment quantities use the service assignment", () => {
  const rendered = renderClientServiceReport(
    service,
    client,
    { ...fieldReport, actualEquipment: [] },
  );

  assert.match(rendered.html, /DC Basins/);
  assert.match(rendered.html, /DC Showers/);
  assert.match(rendered.html, /<td>2<\/td>/);
  assert.match(rendered.html, /<td>1<\/td>/);
});

test("report copy recipients include only selected valid users and hide the client address", async () => {
  const storage = {
    getAllUsers: async () => [
      { email: "manager@example.com", receiveServiceReportCopies: true },
      { email: "MANAGER@example.com", receiveServiceReportCopies: true },
      { email: "reports@example.com", receiveServiceReportCopies: true },
      { email: "not-an-email", receiveServiceReportCopies: true },
      { email: "other@example.com", receiveServiceReportCopies: false },
    ],
  } as unknown as IStorage;

  assert.deepEqual(
    await getServiceReportBccRecipients(storage, "reports@example.com"),
    ["manager@example.com"],
  );
});

test("email delivery is unique per service occurrence and records missing recipients", async () => {
  const deliveries = new Map<string, any>();
  const storage = {
    async createFieldReportEmailDelivery(delivery: any) {
      const key = `${delivery.serviceId}:${delivery.completionDate}`;
      if (deliveries.has(key)) return undefined;
      deliveries.set(key, delivery);
      return delivery;
    },
  } as unknown as IStorage;

  await queueFieldReportEmail(storage, service, fieldReport, client);
  await queueFieldReportEmail(storage, service, fieldReport, client);
  assert.equal(deliveries.size, 1);
  assert.equal(deliveries.values().next().value.status, FIELD_REPORT_EMAIL_STATUSES.PENDING);

  const secondReport = { ...fieldReport, completionDate: "2026-09-03" };
  await queueFieldReportEmail(storage, service, secondReport, { ...client, email: null });
  assert.equal(deliveries.size, 2);
  assert.equal(
    deliveries.get("42:2026-09-03").status,
    FIELD_REPORT_EMAIL_STATUSES.BLOCKED_MISSING_RECIPIENT,
  );
});

test("delivery failures retry with a delay and stop after the maximum attempt", () => {
  const retry = getDeliveryFailureUpdate(1, new Error("temporary"), 1_000);
  assert.equal(retry.status, FIELD_REPORT_EMAIL_STATUSES.RETRYABLE_FAILURE);
  assert.equal(retry.nextAttemptAt?.getTime(), 121_000);
  assert.equal(retry.lastError, "temporary");

  const terminal = getDeliveryFailureUpdate(5, new Error("permanent"), 1_000);
  assert.equal(terminal.status, FIELD_REPORT_EMAIL_STATUSES.FAILED);
  assert.equal(terminal.nextAttemptAt, null);
});

test("startup reconciliation queues reports missing an outbox record", async () => {
  const created: any[] = [];
  const storage = {
    async getFieldReportsMissingEmailDelivery() {
      return [fieldReport];
    },
    async getServiceWithStockItems() {
      return service;
    },
    async getClient() {
      return client;
    },
    async createFieldReportEmailDelivery(delivery: any) {
      created.push(delivery);
      return delivery;
    },
  } as unknown as IStorage;

  assert.equal(await reconcileMissingFieldReportEmails(storage), 1);
  assert.equal(created.length, 1);
  assert.equal(created[0].status, FIELD_REPORT_EMAIL_STATUSES.PENDING);
});

test("adding a client email reactivates blocked and failed deliveries", async () => {
  let update: any = null;
  const storage = {
    async refreshUnsentFieldReportEmailDeliveries(
      clientId: number,
      recipientEmail: string | null,
      status: string,
      lastError: string | null,
    ) {
      update = { clientId, recipientEmail, status, lastError };
    },
  } as unknown as IStorage;

  await refreshClientReportEmailDeliveries(storage, 7, "new@example.com");
  assert.deepEqual(update, {
    clientId: 7,
    recipientEmail: "new@example.com",
    status: FIELD_REPORT_EMAIL_STATUSES.PENDING,
    lastError: null,
  });
});