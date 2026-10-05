import { useState, useMemo, useCallback, useDeferredValue } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import Header from "@/components/Layout/Header";
import ClientForm from "@/components/Forms/ClientForm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Card, CardContent } from "@/components/ui/card";
import { Plus, Search, Upload } from "lucide-react";
import type { Client } from "@shared/schema";
import BulkUploadDialog from "@/components/Dialogs/BulkUploadDialog";
import ClientCard from "@/components/Clients/ClientCard";
import { indexClients, searchClientPage } from "@/lib/clientSearch";

const EMPTY_CLIENTS: Client[] = [];

export default function Clients() {
  const [view, setView] = useState({ search: "", page: 1 });
  const deferredView = useDeferredValue(view);
  const searchQuery = view.search;
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [isBulkUploadOpen, setIsBulkUploadOpen] = useState(false);
  const { toast } = useToast();

  const { data: clients = EMPTY_CLIENTS, isLoading, isError, refetch } = useQuery<Client[]>({
    queryKey: ["/api/clients"],
  });

  const deleteClientMutation = useMutation({
    mutationFn: async (clientId: number) => {
      await apiRequest("DELETE", `/api/clients/${clientId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
      toast({
        title: "Success",
        description: "Client deleted successfully",
      });
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const { mutate: deleteClient } = deleteClientMutation;
  const handleDelete = useCallback((client: Client) => {
    if (confirm(`Are you sure you want to delete ${client.name}?`)) {
      deleteClient(client.id);
    }
  }, [deleteClient]);

  const searchIndex = useMemo(() => indexClients(clients), [clients]);
  const results = useMemo(() => searchClientPage(searchIndex, deferredView.search, deferredView.page),
    [searchIndex, deferredView]);
  const filteredClients = results.clients;
  const updating = view !== deferredView;

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <div className="container mx-auto px-6 py-8">
          <div className="animate-pulse">
            <div className="h-8 bg-muted rounded w-32 mb-8"></div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="h-48 bg-muted rounded-lg"></div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Header />
      
      <div className="container mx-auto px-6 py-8">
        {/* Page Header */}
        <div className="flex items-center justify-between mb-8">
          <h1 className="text-3xl font-bold text-foreground">Clients</h1>
          <div className="flex gap-3">
            <Button 
              variant="outline" 
              onClick={() => setIsBulkUploadOpen(true)}
              data-testid="button-bulk-upload-clients"
            >
              <Upload className="h-4 w-4 mr-2" />
              Bulk Upload
            </Button>
            <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
              <DialogTrigger asChild>
                <Button data-testid="button-add-client">
                  <Plus className="h-4 w-4 mr-2" />
                  Add Client
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-2xl">
                <DialogHeader>
                  <DialogTitle>Add New Client</DialogTitle>
                </DialogHeader>
                <ClientForm 
                  onSuccess={() => setIsCreateOpen(false)}
                  onCancel={() => setIsCreateOpen(false)}
                />
              </DialogContent>
            </Dialog>
          </div>
        </div>

        {/* Search */}
        <div className="relative max-w-md mb-8">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
          <Input
            placeholder="Search clients by name, address, email, or city..."
            value={searchQuery}
            onChange={(e) => setView({ search: e.target.value, page: 1 })}
            className="pl-10"
            data-testid="input-search-clients"
          />
        </div>

        <p className="text-sm text-muted-foreground mb-4" role="status" aria-live="polite">
          {updating ? "Updating results…" : `${results.total} ${results.total === 1 ? "client" : "clients"} found`}
        </p>
        {/* Clients Grid */}
        {isError ? (
          <Card><CardContent className="py-8">
            <p role="alert" className="mb-4">Could not load clients.</p>
            <Button onClick={() => refetch()}>Retry</Button>
          </CardContent></Card>
        ) : filteredClients.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12">
              <div className="text-muted-foreground text-center">
                <h3 className="text-lg font-medium mb-2">No clients found</h3>
                <p className="mb-4">
                  {searchQuery ? "Try adjusting your search criteria" : "Get started by adding your first client"}
                </p>
                <Button onClick={() => setIsCreateOpen(true)} data-testid="button-add-first-client">
                  <Plus className="h-4 w-4 mr-2" />
                  Add Client
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" aria-busy={updating}>
            {filteredClients.map((client: Client) => (
              <ClientCard key={client.id} client={client} onEdit={setEditingClient}
                onDelete={handleDelete} deleting={deleteClientMutation.isPending} />
            ))}
          </div>
        )}

        {!isError && results.total > 0 && (
          <nav aria-label="Client results pages" className="flex flex-wrap items-center justify-between gap-4 mt-6">
            <p className="text-sm text-muted-foreground">
              Showing {results.start + 1}–{results.start + filteredClients.length} of {results.total}
            </p>
            <div className="flex items-center gap-3">
              <Button variant="outline" disabled={updating || results.page === 1}
                onClick={() => setView({ search: view.search, page: results.page - 1 })}
                data-testid="button-clients-previous">Previous</Button>
              <span className="text-sm">Page {results.page} of {results.totalPages}</span>
              <Button variant="outline" disabled={updating || results.page === results.totalPages}
                onClick={() => setView({ search: view.search, page: results.page + 1 })}
                data-testid="button-clients-next">Next</Button>
            </div>
          </nav>
        )}

        <Dialog open={!!editingClient} onOpenChange={(open) => { if (!open) setEditingClient(null); }}>
          <DialogContent className="max-w-2xl">
            <DialogHeader><DialogTitle>Edit Client</DialogTitle></DialogHeader>
            {editingClient && <ClientForm key={editingClient.id} client={editingClient}
              onSuccess={() => setEditingClient(null)} onCancel={() => setEditingClient(null)} />}
          </DialogContent>
        </Dialog>

        {/* Bulk Upload Dialog */}
        <BulkUploadDialog
          open={isBulkUploadOpen}
          onOpenChange={setIsBulkUploadOpen}
          entityType="clients"
          onSuccess={() => {
            queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
            toast({
              title: "Success",
              description: "Clients uploaded successfully",
            });
          }}
        />
      </div>
    </div>
  );
}
