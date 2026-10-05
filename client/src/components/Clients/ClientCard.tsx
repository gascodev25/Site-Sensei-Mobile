import { memo } from "react";
import type { Client } from "@shared/schema";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Edit, Trash2, Mail, MailWarning } from "lucide-react";

export default memo(function ClientCard({
  client, onEdit, onDelete, deleting,
}: {
  client: Client;
  onEdit: (client: Client) => void;
  onDelete: (client: Client) => void;
  deleting: boolean;
}) {
  return (
    <Card className="hover:shadow-md transition-shadow" data-testid={`card-client-${client.id}`}>
      <CardHeader>
        <div className="flex items-start justify-between">
          <div>
            <CardTitle className="text-lg">{client.name}</CardTitle>
            <p className="text-sm text-muted-foreground">{client.addressText}</p>
          </div>
          <div className="flex space-x-1">
            <Button variant="ghost" size="sm" onClick={() => onEdit(client)}
              aria-label={`Edit ${client.name}`} data-testid={`button-edit-${client.id}`}>
              <Edit className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onDelete(client)} disabled={deleting}
              aria-label={`Delete ${client.name}`} data-testid={`button-delete-${client.id}`}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="space-y-2 text-sm">
          {client.contactPerson && <div><span className="font-medium">Contact:</span> {client.contactPerson}</div>}
          {client.phone && <div><span className="font-medium">Phone:</span> {client.phone}</div>}
          {client.email ? (
            <div className="flex items-center gap-1.5">
              <Mail className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="font-medium">Report email:</span> {client.email}
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
              <MailWarning className="h-3.5 w-3.5" />
              <span className="font-medium">Report email missing</span>
            </div>
          )}
          <div><span className="font-medium">City:</span> {client.city || "Not specified"}</div>
          {client.postcode && <div><span className="font-medium">Postcode:</span> {client.postcode}</div>}
        </div>
      </CardContent>
    </Card>
  );
});
