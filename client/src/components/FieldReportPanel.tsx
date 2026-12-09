import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { ChevronDown, ChevronUp, AlertTriangle, Camera, FileText, User, CheckCircle, Printer, CalendarClock, MailCheck, MailWarning, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import type { FieldReport } from "@shared/schema";

interface FieldReportPanelProps {
  serviceId: number;
  occurrenceDate?: string;
  defaultExpanded?: boolean;
  clientName?: string;
  clientAddress?: string;
}

type ReportEquipmentItem = {
  id: number;
  name: string;
  plannedQty: number;
  actualQty: number;
};

type ServiceWithEquipment = {
  equipmentItems?: {
    id: number;
    quantity: number;
    equipment?: { name?: string | null } | null;
  }[];
};

function escapeReportHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeReportImage(dataUrl: string | null | undefined): string | null {
  if (!dataUrl) return null;
  return /^data:image\/(?:png|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i.test(dataUrl)
    ? dataUrl
    : null;
}

export function printFieldReport(
  report: FieldReport,
  clientName?: string,
  occurrenceDate?: string,
  fallbackEquipment: ReportEquipmentItem[] = [],
  targetWindow?: Window | null,
  clientAddress?: string,
) {
  const recordedEquipment = (report.actualEquipment as ReportEquipmentItem[] | null) ?? [];
  const equipment = recordedEquipment.length > 0 ? recordedEquipment : fallbackEquipment;
  const consumables = (report.actualConsumables as {
    id: number; name: string; plannedQty: number; actualQty: number;
  }[]) ?? [];

  const photos = (report.photos as {
    dataUrl: string; comment: string; timestamp: string;
  }[]) ?? [];

  const reportDate = occurrenceDate ?? report.completionDate;
  const companyAddress = "699 Rubenstein Drive, Moreleta Park, 0181, Pretoria";
  const logoUrl = `${window.location.origin}/acg-works-logo.png`;
  const formattedDate = reportDate
    ? new Date(reportDate + "T00:00:00").toLocaleDateString("en-ZA", { day: "2-digit", month: "long", year: "numeric" })
    : "—";

  const consumablesHtml = consumables.length > 0 ? `
    <h3 style="font-size:14px;font-weight:600;color:#374151;margin:20px 0 8px;">Consumables Used</h3>
    <ul style="font-size:13px;margin:0;padding-left:22px;">
      ${consumables.map(c => `<li style="padding:3px 0;">${escapeReportHtml(c.name)}</li>`).join("")}
    </ul>` : "";

  const equipmentHtml = equipment.length > 0 ? `
    <h3 style="font-size:14px;font-weight:600;color:#374151;margin:20px 0 8px;">Equipment Serviced</h3>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead>
        <tr>
          <th style="text-align:left;padding:7px 10px;border-bottom:1px solid #d1d5db;color:#6b7280;">Equipment</th>
          <th style="text-align:right;padding:7px 10px;border-bottom:1px solid #d1d5db;color:#6b7280;">Planned</th>
          <th style="text-align:right;padding:7px 10px;border-bottom:1px solid #d1d5db;color:#6b7280;">Actual</th>
        </tr>
      </thead>
      <tbody>
        ${equipment.map(item => {
          const adjusted = item.actualQty !== item.plannedQty;
          return `<tr${adjusted ? ` style="background:#fff7ed;"` : ""}>
            <td style="padding:7px 10px;border-bottom:1px solid #e5e7eb;">${escapeReportHtml(item.name)}</td>
            <td style="text-align:right;padding:7px 10px;border-bottom:1px solid #e5e7eb;">${escapeReportHtml(item.plannedQty)}</td>
            <td style="text-align:right;padding:7px 10px;border-bottom:1px solid #e5e7eb;${adjusted ? "color:#c2410c;font-weight:600;" : ""}">${escapeReportHtml(item.actualQty)}</td>
          </tr>`;
        }).join("")}
      </tbody>
    </table>` : "";

  const teamSignature = safeReportImage(report.teamSignature);
  const clientSignature = safeReportImage(report.clientSignature);
  const sigsHtml = (teamSignature || clientSignature) ? `
    <h3 style="font-size:14px;font-weight:600;color:#374151;margin:20px 0 8px;">Signatures</h3>
    <div style="display:flex;gap:24px;">
      ${teamSignature ? `<div style="flex:1;">
        <p style="font-size:12px;color:#6b7280;margin-bottom:4px;font-weight:600;">TEAM MEMBER</p>
        ${report.teamMemberName ? `<p style="font-size:13px;color:#111827;margin:0 0 4px;">${escapeReportHtml(report.teamMemberName)}</p>` : ""}
        <div style="border:1px solid #e5e7eb;border-radius:6px;padding:4px;background:#fff;max-width:200px;">
          <img src="${teamSignature}" alt="Team signature" style="width:100%;height:80px;object-fit:contain;" />
        </div>
      </div>` : ""}
      ${clientSignature ? `<div style="flex:1;">
        <p style="font-size:12px;color:#6b7280;margin-bottom:4px;font-weight:600;">CLIENT</p>
        ${report.clientSignerName ? `<p style="font-size:13px;color:#111827;margin:0 0 4px;">${escapeReportHtml(report.clientSignerName)}</p>` : ""}
        <div style="border:1px solid #e5e7eb;border-radius:6px;padding:4px;background:#fff;max-width:200px;">
          <img src="${clientSignature}" alt="Client signature" style="width:100%;height:80px;object-fit:contain;" />
        </div>
      </div>` : ""}
    </div>` : "";

  const photosHtml = photos.length > 0 ? `
    <h3 style="font-size:14px;font-weight:600;color:#374151;margin:20px 0 8px;">Site Photos (${photos.length})</h3>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;">
      ${photos.map((p, i) => {
        const image = safeReportImage(p.dataUrl);
        if (!image) return "";
        return `
        <div style="border:1px solid #e5e7eb;border-radius:6px;overflow:hidden;">
          <img src="${image}" alt="Photo ${i + 1}" style="width:100%;aspect-ratio:1;object-fit:cover;" />
          ${p.comment ? `<p style="font-size:11px;color:#374151;padding:4px 6px;margin:0;background:#f9fafb;">${escapeReportHtml(p.comment)}</p>` : ""}
          <p style="font-size:10px;color:#9ca3af;padding:2px 6px 4px;margin:0;background:#f9fafb;">
            ${new Date(p.timestamp).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" })}
          </p>
        </div>`;
      }).join("")}
    </div>` : "";

  const notesHtml = report.notes ? `
    <h3 style="font-size:14px;font-weight:600;color:#374151;margin:20px 0 8px;">Notes</h3>
    <p style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;padding:10px 14px;font-size:13px;color:#374151;margin:0;white-space:pre-wrap;">${escapeReportHtml(report.notes)}</p>` : "";

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Service Report — ${escapeReportHtml(clientName ?? "Client")} — ${escapeReportHtml(formattedDate)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #111827; padding: 32px; max-width: 780px; margin: 0 auto; }
    @media print { body { padding: 16px; } }
  </style>
</head>
<body>
  <div style="display:flex;align-items:center;justify-content:space-between;gap:20px;border-bottom:2px solid #1e40af;padding-bottom:14px;margin-bottom:16px;">
    <div>
      <h1 style="font-size:21px;font-weight:700;color:#1e40af;margin:0;">ACG Works</h1>
      <p style="color:#4b5563;font-size:12px;margin:4px 0 0;">${escapeReportHtml(companyAddress)}</p>
    </div>
    <img src="${escapeReportHtml(logoUrl)}" alt="ACG Works logo" style="width:160px;max-height:76px;object-fit:contain;" />
  </div>
  <div style="margin-bottom:18px;">
    <h2 style="font-size:19px;font-weight:700;color:#1e40af;margin:0 0 6px;">Service Completion Report</h2>
    <p style="color:#4b5563;font-size:13px;margin:0;">
      ${clientName ? `Client: <strong>${escapeReportHtml(clientName)}</strong>` : ""}
      ${clientAddress ? `${clientName ? "<br />" : ""}Address: <strong>${escapeReportHtml(clientAddress)}</strong>` : ""}
      ${(clientName || clientAddress) ? "<br />" : ""}
      Date: <strong>${escapeReportHtml(formattedDate)}</strong>
    </p>
  </div>
  ${equipmentHtml}
  ${consumablesHtml}
  ${sigsHtml}
  ${notesHtml}
  ${photosHtml}
  <p style="margin-top:32px;font-size:11px;color:#9ca3af;border-top:1px solid #e5e7eb;padding-top:8px;">
    Generated ${new Date().toLocaleString("en-ZA")}
  </p>
  <script>window.onload = function(){ window.print(); }<\/script>
</body>
</html>`;

  const win = targetWindow ?? window.open("", "_blank");
  if (win) {
    win.document.write(html);
    win.document.close();
  }
}

type FieldReportWithEmailDelivery = FieldReport & {
  currentRecipientEmail?: string | null;
  emailDelivery?: {
    id: number;
    status: string;
    recipientEmail: string | null;
    attempts: number;
    sentAt: string | null;
    lastError: string | null;
  } | null;
};

export default function FieldReportPanel({ serviceId, occurrenceDate, defaultExpanded = false, clientName, clientAddress }: FieldReportPanelProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [expandedPhotos, setExpandedPhotos] = useState(false);
  const [resendDialogOpen, setResendDialogOpen] = useState(false);
  const { user } = useAuth();
  const { toast } = useToast();
  const userRoles = (user as { roles?: string } | undefined)?.roles || "";
  const isManager = userRoles.includes("superuser") || userRoles.includes("manager");

  const url = occurrenceDate
    ? `/api/field-reports/${serviceId}?date=${occurrenceDate}`
    : `/api/field-reports/${serviceId}`;

  const { data: report, isLoading, isError } = useQuery<FieldReportWithEmailDelivery | null>({
    queryKey: ["/api/field-reports", serviceId, occurrenceDate ?? "latest"],
    queryFn: async (): Promise<FieldReportWithEmailDelivery | null> => {
      const res = await fetch(url, { credentials: "include" });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("Failed to fetch field report");
      return res.json() as Promise<FieldReportWithEmailDelivery>;
    },
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });

  const recordedEquipment = (report?.actualEquipment as ReportEquipmentItem[] | null) ?? [];
  const { data: serviceWithEquipment } = useQuery<ServiceWithEquipment>({
    queryKey: ["/api/services", serviceId, "field-report-equipment"],
    queryFn: async () => {
      const res = await fetch(`/api/services/${serviceId}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch service equipment");
      return res.json() as Promise<ServiceWithEquipment>;
    },
    enabled: !!report && recordedEquipment.length === 0,
    retry: false,
  });

  const resendMutation = useMutation({
    mutationFn: async () => {
      if (!report?.currentRecipientEmail || !report.emailDelivery) {
        throw new Error("A current recipient email address is required");
      }
      const response = await apiRequest(
        "POST",
        `/api/field-reports/${serviceId}/resend-email`,
        {
          completionDate: report.completionDate,
          recipientEmail: report.currentRecipientEmail,
        },
      );
      return response.json();
    },
    onSuccess: () => {
      setResendDialogOpen(false);
      queryClient.invalidateQueries({
        queryKey: ["/api/field-reports", serviceId, occurrenceDate ?? "latest"],
      });
      toast({
        title: "Service report resent",
        description: `The report was sent to ${report?.currentRecipientEmail}.`,
      });
    },
    onError: (error) => {
      queryClient.invalidateQueries({
        queryKey: ["/api/field-reports", serviceId, occurrenceDate ?? "latest"],
      });
      toast({
        title: "Resend failed",
        description: error instanceof Error ? error.message : "The service report could not be resent.",
        variant: "destructive",
      });
    },
  });

  if (isLoading) {
    return (
      <div className="border-t border-border pt-4 mt-4">
        <div className="h-4 bg-muted rounded w-36 animate-pulse" />
      </div>
    );
  }

  if (isError) {
    return null;
  }

  if (!report) {
    return (
      <div className="border-t border-border pt-4 mt-4">
        <p className="text-sm text-muted-foreground">
          No mobile field report is saved for this visit. Completing a service in the web app does not create a mobile field report.
        </p>
      </div>
    );
  }

  const consumables = (report.actualConsumables as {
    id: number;
    name: string;
    plannedQty: number;
    actualQty: number;
  }[]) ?? [];

  const fallbackEquipment = (serviceWithEquipment?.equipmentItems ?? [])
    .map(item => ({
      id: item.id,
      name: String(item.equipment?.name ?? "").trim(),
      plannedQty: Number(item.quantity ?? 0),
      actualQty: Number(item.quantity ?? 0),
    }))
    .filter(item => item.name);
  const equipment = recordedEquipment.length > 0 ? recordedEquipment : fallbackEquipment;

  const photos = (report.photos as {
    dataUrl: string;
    comment: string;
    timestamp: string;
  }[]) ?? [];

  const emailStatus = report.emailDelivery?.status;
  const canResend = isManager
    && !!report.emailDelivery
    && ["failed", "blocked_missing_recipient", "blocked_invalid_recipient"].includes(emailStatus || "")
    && !!report.currentRecipientEmail;
  const emailStatusLabel = emailStatus?.startsWith("blocked")
    ? "Blocked"
    : emailStatus === "failed"
      ? "Failed"
      : emailStatus === "sent"
        ? "Sent"
        : "Pending";

  const completedAt = (() => {
    const ts = report.createdAt ?? report.updatedAt;
    if (!ts) {
      return new Date(report.completionDate).toLocaleDateString("en-ZA", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
    return new Date(ts).toLocaleString("en-ZA", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  })();

  return (
    <div className="border-t border-border pt-4 mt-4">
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          className="flex items-center gap-2 px-0 hover:bg-transparent"
          onClick={() => setExpanded(v => !v)}
        >
          <FileText className="h-4 w-4 text-muted-foreground" />
          <span className="font-semibold text-sm">Field Report</span>
          {report.hasAdjustments && (
            <Badge className="bg-orange-100 border-orange-400 text-orange-800 text-xs">
              <AlertTriangle className="h-3 w-3 mr-1" />
              Adjusted
            </Badge>
          )}
          {report.needsFollowUp && (
            <Badge className="bg-blue-100 border-blue-400 text-blue-800 text-xs">
              <CalendarClock className="h-3 w-3 mr-1" />
              Follow-up needed
            </Badge>
          )}
          {report.emailDelivery?.status === "sent" && (
            <Badge className="bg-green-100 border-green-400 text-green-800 text-xs">
              <MailCheck className="h-3 w-3 mr-1" />
              Emailed
            </Badge>
          )}
          {report.emailDelivery && report.emailDelivery.status !== "sent" && (
            <Badge className="bg-amber-100 border-amber-400 text-amber-800 text-xs">
              <MailWarning className="h-3 w-3 mr-1" />
              Email {report.emailDelivery.status.startsWith("blocked")
                ? "blocked"
                : report.emailDelivery.status === "failed"
                  ? "failed"
                  : "pending"}
            </Badge>
          )}
          <span className="text-xs text-muted-foreground ml-1">{completedAt}</span>
          {!occurrenceDate && (
            <span className="text-xs text-muted-foreground italic">(latest)</span>
          )}
          {expanded ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
        </Button>

        <Button
          variant="outline"
          size="sm"
          className="flex items-center gap-1.5 h-7 text-xs"
          onClick={() => printFieldReport(report, clientName, occurrenceDate, fallbackEquipment, undefined, clientAddress)}
          title="Print or save report as PDF"
        >
          <Printer className="h-3.5 w-3.5" />
          Download
        </Button>
      </div>

      {expanded && (
        <div className="mt-3 space-y-5">
          {equipment.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-2 flex items-center gap-1">
                Equipment Serviced
                {equipment.some(item => item.actualQty !== item.plannedQty) && (
                  <span className="text-orange-600 font-normal normal-case">(differences highlighted)</span>
                )}
              </h4>
              <div className="space-y-2">
                {equipment.map(item => {
                  const diff = item.actualQty - item.plannedQty;
                  const hasChange = diff !== 0;
                  return (
                    <div
                      key={item.id}
                      className={`flex items-center justify-between rounded-md px-3 py-2 text-sm border ${
                        hasChange
                          ? "bg-orange-50 border-orange-200 dark:bg-orange-950 dark:border-orange-800"
                          : "bg-muted/30 border-border"
                      }`}
                    >
                      <span className="font-medium">{item.name}</span>
                      <div className="flex items-center gap-3 text-xs">
                        <span className="text-muted-foreground">
                          Planned: <span className="font-semibold text-foreground">{item.plannedQty}</span>
                        </span>
                        <span className="text-muted-foreground">
                          Actual: <span className={`font-semibold ${hasChange ? "text-orange-700" : "text-foreground"}`}>{item.actualQty}</span>
                        </span>
                        {hasChange && (
                          <Badge className="bg-orange-100 text-orange-800 border-orange-300 text-xs">
                            {diff > 0 ? `+${diff}` : diff}
                          </Badge>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {consumables.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-2 flex items-center gap-1">
                Consumables Used
                {report.hasAdjustments && (
                  <span className="text-orange-600 font-normal normal-case">(differences highlighted)</span>
                )}
              </h4>
              <div className="space-y-2">
                {consumables.map(c => {
                  const diff = c.actualQty - c.plannedQty;
                  const hasChange = diff !== 0;
                  return (
                    <div
                      key={c.id}
                      className={`flex items-center justify-between rounded-md px-3 py-2 text-sm border ${
                        hasChange
                          ? "bg-orange-50 border-orange-200 dark:bg-orange-950 dark:border-orange-800"
                          : "bg-muted/30 border-border"
                      }`}
                    >
                      <span className="font-medium">{c.name}</span>
                      <div className="flex items-center gap-3 text-xs">
                        <span className="text-muted-foreground">
                          Planned: <span className="font-semibold text-foreground">{c.plannedQty}</span>
                        </span>
                        <span className="text-muted-foreground">
                          Actual: <span className={`font-semibold ${hasChange ? "text-orange-700" : "text-foreground"}`}>{c.actualQty}</span>
                        </span>
                        {hasChange && (
                          <Badge className="bg-orange-100 text-orange-800 border-orange-300 text-xs">
                            {diff > 0 ? `+${diff}` : diff}
                          </Badge>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            {report.teamSignature && (
              <div>
                <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-2 flex items-center gap-1">
                  <User className="h-3 w-3" />
                  Team Signature
                </h4>
                {report.teamMemberName && (
                  <p className="text-sm text-foreground mb-1">{report.teamMemberName}</p>
                )}
                <div className="border rounded-md overflow-hidden bg-white dark:bg-neutral-900">
                  <img
                    src={report.teamSignature}
                    alt="Team member signature"
                    className="w-full h-24 object-contain"
                  />
                </div>
              </div>
            )}
            {report.clientSignature && (
              <div>
                <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-2 flex items-center gap-1">
                  <CheckCircle className="h-3 w-3" />
                  Client Signature
                </h4>
                {report.clientSignerName && (
                  <p className="text-sm text-foreground mb-1">{report.clientSignerName}</p>
                )}
                <div className="border rounded-md overflow-hidden bg-white dark:bg-neutral-900">
                  <img
                    src={report.clientSignature}
                    alt="Client signature"
                    className="w-full h-24 object-contain"
                  />
                </div>
              </div>
            )}
          </div>

          {photos.length > 0 && (
            <div>
              <button
                className="text-xs font-semibold uppercase text-muted-foreground mb-2 flex items-center gap-1 hover:text-foreground transition-colors"
                onClick={() => setExpandedPhotos(v => !v)}
              >
                <Camera className="h-3 w-3" />
                Site Photos ({photos.length})
                {expandedPhotos ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </button>
              {expandedPhotos && (
                <div className="grid grid-cols-3 gap-2">
                  {photos.map((p, i) => (
                    <div key={i} className="relative group rounded-md overflow-hidden border border-border bg-muted">
                      <img
                        src={p.dataUrl}
                        alt={p.comment || `Photo ${i + 1}`}
                        className="w-full aspect-square object-cover"
                      />
                      {p.comment && (
                        <div className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-xs px-1.5 py-1 line-clamp-2">
                          {p.comment}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {report.notes && (
            <div>
              <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-1">Notes</h4>
              <p className="text-sm text-foreground bg-muted/30 rounded-md px-3 py-2 border border-border">
                {report.notes}
              </p>
            </div>
          )}

          {report.emailDelivery && (
            <div className="rounded-md border border-border bg-muted/20 px-3 py-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-semibold">Client email delivery</p>
                  <p className="text-muted-foreground">
                    Status: <span className="font-medium text-foreground">{emailStatusLabel}</span>
                  </p>
                  <p className="text-muted-foreground">
                    Destination:{" "}
                    <span className="font-medium text-foreground">
                      {report.currentRecipientEmail || "No valid recipient configured"}
                    </span>
                  </p>
                  {report.emailDelivery.lastError && (
                    <p className="text-xs text-destructive">
                      Last error: {report.emailDelivery.lastError}
                    </p>
                  )}
                </div>

                {canResend && (
                  <AlertDialog open={resendDialogOpen} onOpenChange={setResendDialogOpen}>
                    <AlertDialogTrigger asChild>
                      <Button variant="outline" size="sm" className="shrink-0">
                        <RefreshCw className="h-3.5 w-3.5" />
                        Resend report
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Resend service report?</AlertDialogTitle>
                        <AlertDialogDescription>
                          This will send a new copy of this report to{" "}
                          <span className="font-semibold text-foreground">{report.currentRecipientEmail}</span>.
                          Confirm that this is the current client email address before sending.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel disabled={resendMutation.isPending}>Cancel</AlertDialogCancel>
                        <AlertDialogAction asChild>
                          <Button
                            disabled={resendMutation.isPending}
                            onClick={(event) => {
                              event.preventDefault();
                              resendMutation.mutate();
                            }}
                          >
                            {resendMutation.isPending ? "Sending..." : "Confirm and send"}
                          </Button>
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
