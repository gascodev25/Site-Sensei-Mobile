import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import Header from "@/components/Layout/Header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import HelpCenter from "@/components/HelpCenter";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loader2, Database, AlertTriangle } from "lucide-react";

interface BackupInfo {
  date: string;
  filename: string;
  size: string;
  sizeBytes: number;
}

function useBackupList() {
  return useQuery({
    queryKey: ["/api/admin/backups"],
    queryFn: async () => {
      const res = await fetch("/api/admin/backups");
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || "Failed to load backups");
      }
      return res.json() as Promise<{ backups: BackupInfo[]; totalCount: number; totalSize: string }>;
    },
    enabled: true,
    retry: false,
  });
}

export default function Settings() {
  const { toast } = useToast();
  const { data, isLoading, error } = useBackupList();

  const [selectedBackup, setSelectedBackup] = useState<BackupInfo | null>(null);
  const [confirmStep, setConfirmStep] = useState(1);
  const [confirmText, setConfirmText] = useState("");
  const [isRestoring, setIsRestoring] = useState(false);

  const restoreMutation = useMutation({
    mutationFn: async (date: string) => {
      return await apiRequest("POST", "/api/admin/restore", { date });
    },
    onSuccess: () => {
      setIsRestoring(false);
      setSelectedBackup(null);
      setConfirmStep(1);
      setConfirmText("");
      toast({
        title: "Restore Complete",
        description: "Database restored successfully. The page will now refresh.",
      });
      setTimeout(() => {
        window.location.reload();
      }, 2000);
    },
    onError: (error: any) => {
      setIsRestoring(false);
      toast({
        title: "Restore Failed",
        description: error.message || "An error occurred during the restore process.",
        variant: "destructive",
      });
    },
  });

  const handleRestoreClick = (backup: BackupInfo) => {
    setSelectedBackup(backup);
    setConfirmStep(1);
    setConfirmText("");
  };

  const handleConfirmStep1 = () => {
    setConfirmStep(2);
  };

  const handleConfirmRestore = () => {
    if (!selectedBackup) return;
    setIsRestoring(true);
    restoreMutation.mutate(selectedBackup.date);
  };

  const handleClose = () => {
    setSelectedBackup(null);
    setConfirmStep(1);
    setConfirmText("");
  };

  const backups = data?.backups || [];

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-6 py-8">
        <div className="max-w-3xl">
          <h1 className="text-2xl font-bold mb-6">System Settings</h1>

          <Card className="mb-6">
            <CardContent className="pt-6">
              <HelpCenter />
            </CardContent>
          </Card>

          <Card className="border-red-200">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-red-700">
                <Database className="h-5 w-5" />
                Backup &amp; Restore
              </CardTitle>
            </CardHeader>
            <CardContent>
              {error ? (
                <div className="text-red-600 bg-red-50 p-4 rounded-md">
                  <p className="font-medium">Unable to load backups</p>
                  <p className="text-sm mt-1">{error instanceof Error ? error.message : "Backups directory not found on the server."}</p>
                </div>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground mb-4">
                    Backups are taken nightly at 23:00 SAST. Click a date below to restore the database to that point in time.
                    <span className="font-semibold text-red-600 block mt-1">
                      Warning: a restore replaces all current data. This cannot be undone.
                    </span>
                  </p>

                  {data && (
                    <p className="text-xs text-muted-foreground mb-2">
                      {data.totalCount} backup(s) stored • {data.totalSize} total
                    </p>
                  )}

                  {isLoading ? (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                    </div>
                  ) : backups.length === 0 ? (
                    <div className="text-center py-8 text-muted-foreground text-sm">
                      No backups found. The nightly backup will create the first one after 23:00 SAST.
                    </div>
                  ) : (
                    <div className="border rounded-md overflow-hidden">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Date</TableHead>
                            <TableHead>Size</TableHead>
                            <TableHead className="text-right">Action</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {backups.map((backup) => (
                            <TableRow key={backup.date}>
                              <TableCell className="font-medium">{backup.date}</TableCell>
                              <TableCell className="text-muted-foreground text-sm">{backup.size}</TableCell>
                              <TableCell className="text-right">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700"
                                  onClick={() => handleRestoreClick(backup)}
                                  disabled={isRestoring}
                                >
                                  Restore
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </main>

      {/* Two-step confirmation dialog */}
      <Dialog open={!!selectedBackup} onOpenChange={(open) => !open && handleClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-700">
              <AlertTriangle className="h-5 w-5" />
              {confirmStep === 1 ? "Confirm Restore" : "Final Confirmation"}
            </DialogTitle>
            <DialogDescription>
              {confirmStep === 1 ? (
                <>
                  You are about to restore the database from the backup taken on{" "}
                  <strong className="text-foreground">{selectedBackup?.date}</strong>.
                  <span className="block mt-2 font-medium text-red-600">
                    This will replace all current data with the backup. A safety snapshot of the current state will be taken first.
                  </span>
                </>
              ) : (
                <>Type <strong>RESTORE</strong> below to confirm you understand this cannot be undone.</>
              )}
            </DialogDescription>
          </DialogHeader>

          {confirmStep === 2 && (
            <div className="py-2">
              <Label htmlFor="confirm-text" className="sr-only">Confirmation text</Label>
              <Input
                id="confirm-text"
                placeholder="Type RESTORE to confirm"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                autoFocus
              />
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={handleClose}
              disabled={isRestoring}
            >
              Cancel
            </Button>
            {confirmStep === 1 ? (
              <Button
                variant="destructive"
                onClick={handleConfirmStep1}
              >
                Continue
              </Button>
            ) : (
              <Button
                variant="destructive"
                onClick={handleConfirmRestore}
                disabled={confirmText !== "RESTORE" || isRestoring}
              >
                {isRestoring ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Restoring...
                  </>
                ) : (
                  "Restore Now"
                )}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
