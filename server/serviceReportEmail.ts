import { google } from "googleapis";
import type { Client, FieldReport, Service } from "@shared/schema";

export const SERVICE_REPORT_SENDER = "orders@smarthygiene.co.za";
const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const GMAIL_SETTINGS_SCOPE = "https://www.googleapis.com/auth/gmail.settings.basic";

export type ReportInlineImage = {
  cid: string;
  contentType: string;
  base64: string;
};

export type ClientServiceReport = {
  subject: string;
  html: string;
  inlineImages: ReportInlineImage[];
};

type ReportConsumable = {
  name?: string;
  plannedQty?: number;
  actualQty?: number;
};

type ReportEquipment = {
  id?: number;
  name?: string;
  quantity?: number;
  plannedQty?: number;
  actualQty?: number;
  equipment?: {
    name?: string;
  };
};

type ReportPhoto = {
  dataUrl?: string;
  comment?: string;
  timestamp?: string;
};

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeHeader(value: string): string {
  return value.replace(/[\r\n]/g, " ").trim();
}

function formatReportDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString("en-ZA", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function formatReportTime(value: Date | string | null): string | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleTimeString("en-ZA", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Africa/Johannesburg",
  });
}

function parseDataUrl(dataUrl: string): { contentType: string; base64: string } | null {
  const match = dataUrl.match(/^data:(image\/(?:png|jpe?g|webp));base64,([a-z0-9+/=\s]+)$/i);
  if (!match) return null;
  return {
    contentType: match[1].toLowerCase(),
    base64: match[2].replace(/\s/g, ""),
  };
}

function imageHtml(
  dataUrl: string | undefined,
  cid: string,
  alt: string,
  inlineImages: ReportInlineImage[],
  style: string,
): string {
  if (!dataUrl) return "";
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) return "";
  inlineImages.push({ cid, ...parsed });
  return `<img src="cid:${escapeHtml(cid)}" alt="${escapeHtml(alt)}" style="${style}" />`;
}

export function renderClientServiceReport(
  service: Service & { equipmentItems?: ReportEquipment[] },
  client: Client,
  report: FieldReport,
): ClientServiceReport {
  const reportedEquipment = (report.actualEquipment || []) as ReportEquipment[];
  const equipmentSource = reportedEquipment.length > 0
    ? reportedEquipment.map(item => ({
        name: item.name,
        quantity: item.actualQty,
      }))
    : (service.equipmentItems || []);
  const equipment = equipmentSource
    .map(item => {
      const assignedEquipmentName = "equipment" in item ? item.equipment?.name : undefined;
      return {
        name: String(assignedEquipmentName || item.name || "").trim(),
        quantity: Number(item.quantity ?? 1),
      };
    })
    .filter(item => item.name && Number.isFinite(item.quantity) && item.quantity > 0);
  const consumables = ((report.actualConsumables || []) as ReportConsumable[])
    .map(item => String(item.name || "").trim())
    .filter(Boolean);
  const photos = (report.photos || []) as ReportPhoto[];
  const inlineImages: ReportInlineImage[] = [];
  const startTime = formatReportTime(report.startedAt);
  const finishTime = formatReportTime(report.finishedAt);
  const serviceTimesHtml = [
    startTime ? `<strong>Start time:</strong> ${escapeHtml(startTime)}` : "",
    finishTime ? `<strong>Finish time:</strong> ${escapeHtml(finishTime)}` : "",
  ].filter(Boolean).join("<br>");

  const signatureSections = [
    report.teamSignature
      ? `<section class="signature">
          <h3>Staff member</h3>
          ${report.teamMemberName ? `<p class="signer-name">${escapeHtml(report.teamMemberName)}</p>` : ""}
          ${imageHtml(report.teamSignature, `team-signature-${report.id}`, "Staff signature", inlineImages, "max-width:240px;height:100px;object-fit:contain;")}
        </section>`
      : "",
    report.clientSignature
      ? `<section class="signature">
          <h3>Client representative</h3>
          ${report.clientSignerName ? `<p class="signer-name">${escapeHtml(report.clientSignerName)}</p>` : ""}
          ${imageHtml(report.clientSignature, `client-signature-${report.id}`, "Client signature", inlineImages, "max-width:240px;height:100px;object-fit:contain;")}
        </section>`
      : "",
  ].filter(Boolean).join("");

  const photosHtml = photos.map((photo, index) => {
    const image = imageHtml(
      photo.dataUrl,
      `report-photo-${report.id}-${index}`,
      `Site photo ${index + 1}`,
      inlineImages,
      "width:100%;max-width:220px;height:180px;object-fit:cover;",
    );
    if (!image) return "";
    return `<figure class="photo">${image}${photo.comment ? `<figcaption>${escapeHtml(photo.comment)}</figcaption>` : ""}</figure>`;
  }).filter(Boolean).join("");

  const consumablesHtml = consumables.length > 0
    ? `<section><h2>Consumables used</h2><ul>${consumables.map(name => `<li>${escapeHtml(name)}</li>`).join("")}</ul></section>`
    : "";
  const equipmentHtml = equipment.length > 0
    ? `<section><h2>Equipment serviced</h2><table class="equipment"><thead><tr><th>Equipment</th><th>Quantity</th></tr></thead><tbody>${equipment.map(item => `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.quantity)}</td></tr>`).join("")}</tbody></table></section>`
    : "";
  const signaturesHtml = signatureSections
    ? `<section><h2>Signatures</h2><div class="signatures">${signatureSections}</div></section>`
    : "";
  const notesHtml = report.notes
    ? `<section><h2>Notes</h2><p class="notes">${escapeHtml(report.notes)}</p></section>`
    : "";
  const photosSectionHtml = photosHtml
    ? `<section><h2>Site photos</h2><div class="photos">${photosHtml}</div></section>`
    : "";

  const subject = safeHeader(`Service completion report - ${client.name} - ${formatReportDate(report.completionDate)}`);
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(subject)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #172033; line-height: 1.5; margin: 0; padding: 24px; }
    .container { max-width: 720px; margin: 0 auto; }
    .header { border-bottom: 3px solid #1e40af; padding-bottom: 14px; margin-bottom: 22px; }
    h1 { color: #1e40af; font-size: 24px; margin: 0 0 6px; }
    h2 { color: #334155; font-size: 16px; margin: 24px 0 8px; }
    h3 { color: #64748b; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; margin: 0 0 5px; }
    ul { margin-top: 5px; padding-left: 22px; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; }
    th:last-child, td:last-child { text-align: right; width: 100px; }
    th { color: #64748b; font-size: 12px; font-weight: 600; }
    .meta { color: #64748b; margin: 0; }
    .signatures, .photos { display: flex; flex-wrap: wrap; gap: 22px; }
    .signature { flex: 1 1 240px; }
    .signer-name { margin: 0 0 5px; font-weight: 600; }
    .signature img { border: 1px solid #dbe2ea; border-radius: 5px; background: #fff; }
    .photo { margin: 0; width: 220px; }
    .photo img { border-radius: 5px; display: block; }
    figcaption { color: #64748b; font-size: 12px; margin-top: 4px; }
    .notes { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 5px; padding: 10px 12px; white-space: pre-wrap; }
    .footer { border-top: 1px solid #e2e8f0; color: #94a3b8; font-size: 11px; margin-top: 28px; padding-top: 8px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>Service Completion Report</h1>
      <p class="meta"><strong>Client:</strong> ${escapeHtml(client.name)}<br><strong>Service date:</strong> ${escapeHtml(formatReportDate(report.completionDate))}${serviceTimesHtml ? `<br>${serviceTimesHtml}` : ""}</p>
    </div>
    ${equipmentHtml}
    ${consumablesHtml}
    ${signaturesHtml}
    ${notesHtml}
    ${photosSectionHtml}
    <p class="footer">This report was generated by the ACG Works Service System.</p>
  </div>
</body>
</html>`;

  return { subject, html, inlineImages };
}

function wrapBase64(value: string): string {
  return value.match(/.{1,76}/g)?.join("\r\n") || "";
}

function encodeSubject(subject: string): string {
  return `=?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`;
}

export function buildRawServiceReportMessage(
  to: string,
  report: ClientServiceReport,
  messageId?: string,
  bcc: string[] = [],
): string {
  const boundary = "service-report-related";
  const htmlBase64 = wrapBase64(Buffer.from(report.html, "utf8").toString("base64"));
  const parts = [
    `From: ${SERVICE_REPORT_SENDER}`,
    `To: ${safeHeader(to)}`,
    ...(bcc.length > 0 ? [`Bcc: ${bcc.map(safeHeader).join(", ")}`] : []),
    `Subject: ${encodeSubject(report.subject)}`,
    ...(messageId ? [`Message-ID: <${safeHeader(messageId)}>`] : []),
    "MIME-Version: 1.0",
    `Content-Type: multipart/related; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    htmlBase64,
    ...report.inlineImages.flatMap(image => [
      "",
      `--${boundary}`,
      `Content-Type: ${image.contentType}`,
      `Content-ID: <${image.cid}>`,
      "Content-Disposition: inline",
      "Content-Transfer-Encoding: base64",
      "",
      wrapBase64(image.base64),
    ]),
    "",
    `--${boundary}--`,
  ];

  return Buffer.from(parts.join("\r\n"), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function getWorkspaceCredentials(): { client_email: string; private_key: string } | null {
  const raw = process.env.GOOGLE_WORKSPACE_CREDENTIALS || process.env.GOOGLE_CALENDAR_CREDENTIALS;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed.client_email || !parsed.private_key) return null;
    return {
      client_email: parsed.client_email,
      private_key: String(parsed.private_key).replace(/\\n/g, "\n"),
    };
  } catch {
    return null;
  }
}

export function isGoogleWorkspaceEmailConfigured(): boolean {
  return process.env.GOOGLE_WORKSPACE_EMAIL_ENABLED === "true" && !!getWorkspaceCredentials();
}

export function getServiceReportMessageId(serviceId: number, completionDate: string): string {
  const safeDate = completionDate.replace(/[^0-9-]/g, "");
  return `sitesensei-service-${serviceId}-${safeDate}@smarthygiene.co.za`;
}

export function getServiceReportResendMessageId(
  serviceId: number,
  completionDate: string,
  attemptNumber: number,
): string {
  const safeDate = completionDate.replace(/[^0-9-]/g, "");
  return `sitesensei-service-${serviceId}-${safeDate}-resend-${attemptNumber}@smarthygiene.co.za`;
}

function getGmailClient() {
  const credentials = getWorkspaceCredentials();
  if (!credentials) {
    throw new Error("Google Workspace email credentials are not configured");
  }
  const auth = new google.auth.JWT({
    email: credentials.client_email,
    key: credentials.private_key,
    subject: SERVICE_REPORT_SENDER,
    scopes: [GMAIL_SEND_SCOPE, GMAIL_READONLY_SCOPE, GMAIL_SETTINGS_SCOPE],
  });
  return google.gmail({ version: "v1", auth });
}

export async function wasClientServiceReportSent(messageId: string): Promise<string | null> {
  const gmail = getGmailClient();
  const result = await gmail.users.messages.list({
    userId: "me",
    q: `in:sent rfc822msgid:${messageId}`,
    maxResults: 1,
  });
  return result.data.messages?.[0]?.id || null;
}

export async function verifyGoogleWorkspaceEmailAccess(): Promise<boolean> {
  const emailAddress = await getGoogleWorkspaceEmailAddress();
  if (emailAddress?.toLowerCase() === SERVICE_REPORT_SENDER) return true;
  const sendAsAddresses = await getGoogleWorkspaceSendAsAddresses();
  return sendAsAddresses.some(address => address.toLowerCase() === SERVICE_REPORT_SENDER);
}

export async function getGoogleWorkspaceEmailAddress(): Promise<string | null> {
  const gmail = getGmailClient();
  const result = await gmail.users.getProfile({ userId: "me" });
  return result.data.emailAddress || null;
}

export async function getGoogleWorkspaceSendAsAddresses(): Promise<string[]> {
  const gmail = getGmailClient();
  const sendAs = await gmail.users.settings.sendAs.list({ userId: "me" });
  return (sendAs.data.sendAs || [])
    .map(identity => identity.sendAsEmail)
    .filter((address): address is string => !!address);
}

export async function sendClientServiceReport(
  to: string,
  service: Service,
  client: Client,
  report: FieldReport,
  messageId = getServiceReportMessageId(service.id, report.completionDate),
  bcc: string[] = [],
): Promise<string | null> {
  const gmail = getGmailClient();
  const rendered = renderClientServiceReport(service, client, report);
  const raw = buildRawServiceReportMessage(to, rendered, messageId, bcc);

  const result = await gmail.users.messages.send({
    userId: "me",
    requestBody: { raw },
  });
  return result.data.id || null;
}