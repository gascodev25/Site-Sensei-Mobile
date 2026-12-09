import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { insertServiceSchema, type Service, type InsertService, type Client, type ServiceTeam, type Equipment, type Consumable } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { CalendarIcon, Repeat, Package, Wrench, Search, X, Plus, ArrowRightCircle, AlertCircle } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";
import FieldReportPanel from "@/components/FieldReportPanel";
import RecurrenceScopeDialog, { type RecurrenceScope } from "@/components/Dialogs/RecurrenceScopeDialog";
import { Badge } from "@/components/ui/badge";
import type { ServiceWithDetails } from "@shared/schema";

interface ServiceFormProps {
  service?: Service;
  initialDate?: Date | null;
  onSuccess: () => void;
  onCancel: () => void;
  onDelete?: () => void;
  onComplete?: () => void;
  onCreateFollowUp?: (service: Service, consumables: { id: number; name: string; stockCode: string; quantity: number }[]) => void;
  onOpenService?: (service: Service) => void;
}

const serviceTypes = [
  { value: "installation", label: "Installation" },
  { value: "service_contract", label: "Service Contract" },
  { value: "once_off", label: "Once-Off" },
];

const servicePriorities = [
  { value: "Routine", label: "Routine" },
  { value: "Urgent", label: "Urgent" },
  { value: "Emergency", label: "Emergency" },
];

const serviceTags = [
  { value: "Hygiene", label: "Hygiene" },
  { value: "Pest Control", label: "Pest Control" },
  { value: "Deep Clean", label: "Deep Clean" },
];

const recurrenceIntervals = [
  { value: "7d", label: "Weekly (7 days)" },
  { value: "14d", label: "Bi-weekly (14 days)" },
  { value: "30d", label: "Monthly (30 days)" },
  { value: "60d", label: "Bi-monthly (60 days)" },
  { value: "90d", label: "Quarterly (90 days)" },
  { value: "180d", label: "Semi-annually (180 days)" },
  { value: "once", label: "Once-off" },
];

export default function ServiceForm({ service, initialDate, onSuccess, onCancel, onDelete, onComplete, onCreateFollowUp, onOpenService }: ServiceFormProps) {
  const { toast } = useToast();
  const isEditing = !!service;

  const { data: clients = [] } = useQuery<Client[]>({
    queryKey: ["/api/clients"],
  });
  const reportClient = clients.find(client => client.id === service?.clientId);

  const { data: teams = [] } = useQuery<ServiceTeam[]>({
    queryKey: ["/api/service-teams"],
  });

  const { data: equipment = [] } = useQuery<Equipment[]>({
    queryKey: ["/api/equipment"],
  });

  const { data: consumables = [] } = useQuery<Consumable[]>({
    queryKey: ["/api/consumables"],
  });

  // Fetch service with stock items when editing
  const { data: serviceWithStock } = useQuery<any>({
    queryKey: ["/api/services", service?.id],
    enabled: isEditing && !!service?.id,
  });

  // Fetch only the parent when editing an override instead of downloading the
  // entire service history.
  const parentServiceId = service?.originalServiceId ?? (service as any)?.parentServiceId;
  const { data: parentService = null } = useQuery<ServiceWithDetails>({
    queryKey: ["/api/services", parentServiceId],
    enabled: isEditing && !!parentServiceId,
  });

  // Fetch follow-up visits for this service (only when editing)
  const { data: followUps = [] } = useQuery<ServiceWithDetails[]>({
    queryKey: ["/api/services", service?.id, "followups"],
    queryFn: async () => {
      const res = await fetch(`/api/services/${service!.id}/followups`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: isEditing && !!service?.id && !(service as any).isFollowUp,
  });

  const form = useForm<InsertService>({
    resolver: zodResolver(insertServiceSchema),
    defaultValues: {
      clientId: service?.clientId || 0,
      type: service?.type || "installation",
      installationDate: service?.installationDate ? new Date(service.installationDate) : initialDate || undefined,
      teamId: service?.teamId || 0,
      status: service?.status || "scheduled",
      servicePriority: service?.servicePriority || "Routine",
      serviceTag: service?.serviceTag || undefined,
      comments: service?.comments || undefined,
      estimatedDuration: service?.estimatedDuration || 60,
      contractLengthMonths: service?.contractLengthMonths || undefined,
      recurrencePattern: service?.recurrencePattern || null,
      equipmentItems: [],
      consumableItems: [],
    },
  });

  const watchType = form.watch("type");
  const watchInstallationDate = form.watch("installationDate");

  const [equipmentSearch, setEquipmentSearch] = useState("");
  const [consumableSearch, setConsumableSearch] = useState("");
  const [showScopeDialog, setShowScopeDialog] = useState(false);
  const [pendingSubmitData, setPendingSubmitData] = useState<InsertService | null>(null);


  // Update form with loaded equipment and consumables when editing
  useEffect(() => {
    if (serviceWithStock && isEditing) {
      // Set equipment items (only id and quantity for form validation)
      if (serviceWithStock.equipmentItems) {
        const equipmentFormData = serviceWithStock.equipmentItems.map((item: any) => ({
          id: item.id,
          quantity: item.quantity
        }));
        form.setValue("equipmentItems", equipmentFormData);
      }

      // Set consumable items (only id and quantity for form validation)
      if (serviceWithStock.consumableItems) {
        const consumableFormData = serviceWithStock.consumableItems.map((item: any) => ({
          id: item.id,
          quantity: Math.max(1, item.quantity || 1) // Ensure minimum quantity of 1
        }));
        form.setValue("consumableItems", consumableFormData);
      }
    }
  }, [serviceWithStock, isEditing, form]);

  const createServiceMutation = useMutation({
    mutationFn: async (data: InsertService) => {
      // Format the data properly
      const formattedData = {
        ...data,
        installationDate: data.installationDate ? data.installationDate : null,
        recurrencePattern: data.recurrencePattern || null,
      };

      if (isEditing) {
        return await apiRequest("PUT", `/api/services/${service.id}`, formattedData);
      } else {
        return await apiRequest("POST", "/api/services", formattedData);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/services"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/metrics"] });
      toast({
        title: "Success",
        description: `Service ${isEditing ? "updated" : "created"} successfully`,
      });
      onSuccess();
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const splitServiceMutation = useMutation({
    mutationFn: async ({ 
      serviceId, 
      splitDate, 
      newInterval, 
      newEquipmentItems, 
      newConsumableItems,
      newServiceTag,
      newTeamId,
    }: { 
      serviceId: number; 
      splitDate: string; 
      newInterval: string;
      newEquipmentItems?: { id: number; quantity: number }[];
      newConsumableItems?: { id: number; quantity: number }[];
      newServiceTag?: string | null;
      newTeamId?: number;
    }) => {
      return await apiRequest("POST", `/api/services/${serviceId}/split`, { 
        splitDate, 
        newInterval,
        newEquipmentItems,
        newConsumableItems,
        newServiceTag,
        newTeamId,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/services"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/metrics"] });
      queryClient.invalidateQueries({ queryKey: ["/api/warehouse/equipment-inventory"] });
      queryClient.invalidateQueries({ queryKey: ["/api/warehouse/consumables"] });
      queryClient.invalidateQueries({ queryKey: ["/api/warehouse/weekly-forecast"] });
      queryClient.invalidateQueries({ queryKey: ["/api/equipment"] });
      toast({
        title: "Success",
        description: "Service series split successfully. Changes will apply from selected date forward.",
      });
      onSuccess();
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const overrideOccurrenceMutation = useMutation({
    mutationFn: async ({
      serviceId,
      occurrenceDate,
      consumableItems,
      equipmentItems,
      teamId,
    }: {
      serviceId: number;
      occurrenceDate: string;
      consumableItems?: { id: number; quantity: number }[];
      equipmentItems?: { id: number; quantity: number }[];
      teamId?: number;
    }) => {
      return await apiRequest("POST", `/api/services/${serviceId}/override-occurrence`, {
        occurrenceDate,
        consumableItems,
        equipmentItems,
        teamId,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/services"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/metrics"] });
      queryClient.invalidateQueries({ queryKey: ["/api/warehouse/consumables"] });
      toast({
        title: "Success",
        description: "Changes applied to this occurrence only. The rest of the series is unchanged.",
      });
      onSuccess();
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Returns true for genuinely recurring services AND for one-off overrides
  // that belong to a recurring series (originalServiceId set).
  const isPartOfSeries = (s?: Service) => {
    const p = s?.recurrencePattern as { interval?: string } | null;
    return !!p?.interval || !!s?.originalServiceId;
  };

  // True only when the service itself is a one-off override of a recurring series.
  const isOverrideService = (s?: Service) => {
    const p = s?.recurrencePattern as { interval?: string } | null;
    return !!s?.originalServiceId && !p?.interval;
  };

  // Direct update to any service by id (used when updating the parent from an override)
  const directUpdateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: any }) => {
      return await apiRequest("PUT", `/api/services/${id}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/services"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/metrics"] });
      queryClient.invalidateQueries({ queryKey: ["/api/warehouse/consumables"] });
      toast({ title: "Success", description: "Service updated successfully" });
      onSuccess();
    },
    onError: (error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const deleteOverrideMutation = useMutation({
    mutationFn: async (id: number) => {
      return await apiRequest("DELETE", `/api/services/${id}`);
    },
    onError: () => {},
  });

  const getItemsChanged = (data: InsertService) => {
    const originalConsumables = serviceWithStock?.consumableItems?.map((item: any) => ({
      id: item.id,
      quantity: item.quantity
    })) || [];
    const originalEquipment = serviceWithStock?.equipmentItems?.map((item: any) => ({
      id: item.id,
      quantity: item.quantity
    })) || [];
    const newConsumables = data.consumableItems || [];
    const newEquipment = data.equipmentItems || [];

    const consumablesChanged = JSON.stringify(
      [...originalConsumables].sort((a: any, b: any) => a.id - b.id)
    ) !== JSON.stringify(
      [...newConsumables].sort((a: any, b: any) => a.id - b.id)
    );
    const equipmentChanged = JSON.stringify(
      [...originalEquipment].sort((a: any, b: any) => a.id - b.id)
    ) !== JSON.stringify(
      [...newEquipment].sort((a: any, b: any) => a.id - b.id)
    );

    return { consumablesChanged, equipmentChanged, originalConsumables, originalEquipment, newConsumables, newEquipment };
  };

  const handleScopeSelect = (scope: RecurrenceScope) => {
    if (!pendingSubmitData || !service) return;
    setShowScopeDialog(false);

    const data = pendingSubmitData;

    // Use initialDate if provided, fall back to service's installationDate or today
    const effectiveDate = initialDate ?? (service.installationDate ? new Date(service.installationDate) : new Date());
    const year = effectiveDate.getFullYear();
    const month = String(effectiveDate.getMonth() + 1).padStart(2, '0');
    const day = String(effectiveDate.getDate()).padStart(2, '0');
    const occurrenceDate = `${year}-${month}-${day}`;

    const { consumablesChanged, equipmentChanged, newConsumables, newEquipment } = getItemsChanged(data);

    // --- Editing a one-off override that belongs to a recurring series ---
    if (isOverrideService(service)) {
      const parentPattern = parentService?.recurrencePattern as { interval?: string } | null;

      if (scope === "this_event") {
        // Just update this override service directly
        createServiceMutation.mutate(data);
      } else if (scope === "this_and_following") {
        // Split the parent series from this date using the new consumables.
        // Then remove this override (avoid duplicates on the same day).
        splitServiceMutation.mutate(
          {
            serviceId: service.originalServiceId!,
            splitDate: occurrenceDate,
            newInterval: (data.recurrencePattern as any)?.interval || parentPattern?.interval || '30d',
            newServiceTag: data.serviceTag ?? undefined,
            newTeamId: data.teamId,
            newEquipmentItems: newEquipment.length > 0 ? newEquipment : undefined,
            newConsumableItems: newConsumables.length > 0 ? newConsumables : undefined,
          },
          {
            onSuccess: () => {
              // Clean up the now-redundant override so there's no duplicate
              deleteOverrideMutation.mutate(service.id);
            },
          }
        );
      } else {
        // all_events — update the parent series AND this override
        const parentData = { ...data, recurrencePattern: parentService?.recurrencePattern ?? data.recurrencePattern };
        directUpdateMutation.mutate({ id: service.originalServiceId!, data: parentData });
        // Also keep this override in sync
        createServiceMutation.mutate(data);
      }

      setPendingSubmitData(null);
      return;
    }

    // --- Editing a regular recurring service ---
    const originalPattern = service.recurrencePattern as { interval?: string } | null;
    const newPattern = data.recurrencePattern as { interval?: string } | null;
    const originalTag = service.serviceTag ?? null;
    const newTag = data.serviceTag ?? null;
    const tagChanged = originalTag !== newTag;
    const intervalChanged = !!originalPattern?.interval && !!newPattern?.interval && originalPattern.interval !== newPattern.interval;

    if (scope === "this_event") {
      overrideOccurrenceMutation.mutate({
        serviceId: service.id,
        occurrenceDate,
        consumableItems: consumablesChanged ? newConsumables : undefined,
        equipmentItems: equipmentChanged ? newEquipment : undefined,
        teamId: data.teamId,
      });
      if (intervalChanged || tagChanged) {
        const { consumableItems: _c, equipmentItems: _e, ...structuralData } = data as any;
        createServiceMutation.mutate({ ...structuralData } as InsertService);
      }
    } else if (scope === "this_and_following") {
      splitServiceMutation.mutate({
        serviceId: service.id,
        splitDate: occurrenceDate,
        newInterval: (newPattern?.interval || originalPattern?.interval)!,
        newServiceTag: tagChanged ? newTag : undefined,
        newTeamId: data.teamId,
        newEquipmentItems: equipmentChanged ? newEquipment : undefined,
        newConsumableItems: consumablesChanged ? newConsumables : undefined,
      });
    } else {
      // all_events — update the whole series
      createServiceMutation.mutate(data);
    }

    setPendingSubmitData(null);
  };

  const onSubmit = (data: InsertService) => {
    if (isEditing && service && isPartOfSeries(service)) {
      setPendingSubmitData(data);
      setShowScopeDialog(true);
      return;
    }

    createServiceMutation.mutate(data);
  };


  const handleConvertToServiceContract = () => {
    if (watchType === "installation") {
      form.setValue("type", "service_contract");
      form.setValue("contractLengthMonths", 12);
      form.setValue("recurrencePattern", { interval: "30d", end_date: null });
    } else {
      form.setValue("type", "installation");
      form.setValue("contractLengthMonths", undefined);
      form.setValue("recurrencePattern", null);
    }
  };

  const handleCreateFollowUp = () => {
    if (!service || !onCreateFollowUp) return;
    const consumables = (serviceWithStock?.consumableItems || []).map((item: any) => ({
      id: item.id,
      name: item.name || "",
      stockCode: item.stockCode || "",
      quantity: item.quantity || 1,
    }));
    onCreateFollowUp(service, consumables);
  };

  const parentFollowUpService = (service as any)?.isFollowUp && (service as any)?.parentServiceId
    ? parentService
    : null;

  return (
    <div>
    {/* Follow-up indicator banners */}
    {isEditing && (service as any).isFollowUp && (
      <div className="mb-4 rounded-lg border border-purple-200 bg-purple-50 dark:border-purple-800 dark:bg-purple-950/30 px-3 py-2">
        <div className="flex items-start gap-2">
          <ArrowRightCircle className="h-4 w-4 text-purple-600 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <span className="text-sm text-purple-800 dark:text-purple-300 font-medium block">
              Follow-up visit
              {parentFollowUpService && (
                <>
                  {' for '}
                  <span className="font-semibold">
                    {(parentFollowUpService as any).client?.name || 'Unknown client'}
                  </span>
                </>
              )}
            </span>
            {parentFollowUpService && (
              <span className="text-xs text-purple-600 dark:text-purple-400">
                {(parentFollowUpService as any).type === 'service_contract' ? 'Service Contract' :
                 (parentFollowUpService as any).type === 'installation' ? 'Installation' : 'Once-Off'}
                {(parentFollowUpService as any).installationDate && (
                  <> · from {format(new Date((parentFollowUpService as any).installationDate), 'dd MMM yyyy')}</>
                )}
                {(parentFollowUpService as any).team?.name && (
                  <> · {(parentFollowUpService as any).team.name}</>
                )}
              </span>
            )}
          </div>
          {parentFollowUpService && onOpenService && (
            <button
              type="button"
              onClick={() => onOpenService(parentFollowUpService)}
              className="ml-2 text-xs text-purple-700 dark:text-purple-300 underline hover:text-purple-900 dark:hover:text-purple-100 shrink-0"
            >
              View original →
            </button>
          )}
        </div>
      </div>
    )}
    {isEditing && followUps.length > 0 && (
      <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 px-3 py-2">
        <div className="flex items-center gap-2 mb-2">
          <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
          <span className="text-sm text-amber-800 dark:text-amber-300 font-medium">
            {followUps.length === 1 ? "1 follow-up visit" : `${followUps.length} follow-up visits`}
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          {followUps.map((fu) => (
            <div key={fu.id} className="flex items-center justify-between rounded-md bg-white dark:bg-gray-900 border border-amber-100 dark:border-amber-900 px-3 py-2">
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-medium text-amber-800 dark:text-amber-300">
                  {fu.installationDate ? format(new Date(fu.installationDate), 'dd MMM yyyy') : 'Date TBC'}
                </span>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className={`text-xs ${fu.status === 'completed' ? 'text-green-700 dark:text-green-400' : fu.status === 'missed' ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'}`}>
                    {fu.status === 'completed' ? '✓ Completed' : fu.status === 'missed' ? '✗ Missed' : '● Scheduled'}
                  </span>
                  {fu.team?.name && (
                    <span className="text-xs text-muted-foreground">· {fu.team.name}</span>
                  )}
                </div>
              </div>
              {onOpenService && (
                <button
                  type="button"
                  onClick={() => onOpenService(fu)}
                  className="ml-3 text-xs text-amber-700 dark:text-amber-300 underline hover:text-amber-900 dark:hover:text-amber-100 shrink-0"
                >
                  Open →
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    )}
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="clientId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Client *</FormLabel>
                <FormControl>
                  <Select 
                    value={field.value?.toString() ?? undefined} 
                    onValueChange={(value) => field.onChange(parseInt(value))}
                  >
                    <SelectTrigger data-testid="select-client">
                      <SelectValue placeholder="Select client" />
                    </SelectTrigger>
                    <SelectContent>
                      {clients.map((client) => (
                        <SelectItem key={client.id} value={client.id.toString()}>
                          {client.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="type"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Service Type *</FormLabel>
                <FormControl>
                  <div className="flex items-center space-x-2">
                    <Select value={field.value ?? undefined} onValueChange={field.onChange}>
                      <SelectTrigger data-testid="select-service-type">
                        <SelectValue placeholder="Select service type" />
                      </SelectTrigger>
                      <SelectContent>
                        {serviceTypes.map((type) => (
                          <SelectItem key={type.value} value={type.value}>
                            {type.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button 
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleConvertToServiceContract}
                      data-testid="button-convert-service"
                    >
                      <Repeat className="h-4 w-4" />
                    </Button>
                  </div>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="installationDate"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Installation Date *</FormLabel>
                <Popover>
                  <PopoverTrigger asChild>
                    <FormControl>
                      <Button
                        variant="outline"
                        className={cn(
                          "w-full pl-3 text-left font-normal",
                          !field.value && "text-muted-foreground"
                        )}
                        data-testid="button-installation-date"
                      >
                        {field.value ? (
                          format(field.value, "PPP")
                        ) : (
                          <span>Pick a date</span>
                        )}
                        <CalendarIcon className="ml-auto h-4 w-4 opacity-50" />
                      </Button>
                    </FormControl>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={field.value ?? undefined}
                      onSelect={field.onChange}
                      disabled={(date) => {
                        const day = date.getDay();
                        return date < new Date("1900-01-01") || day === 0 || day === 6;
                      }}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="teamId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Service Team</FormLabel>
                <FormControl>
                  <Select 
                    value={field.value?.toString() ?? undefined} 
                    onValueChange={(value) => field.onChange(value ? parseInt(value) : undefined)}
                  >
                    <SelectTrigger data-testid="select-team">
                      <SelectValue placeholder="Select team" />
                    </SelectTrigger>
                    <SelectContent>
                      {teams.map((team) => (
                        <SelectItem key={team.id} value={team.id.toString()}>
                          {team.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="servicePriority"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Priority</FormLabel>
                <FormControl>
                  <Select value={field.value ?? undefined} onValueChange={field.onChange}>
                    <SelectTrigger data-testid="select-priority">
                      <SelectValue placeholder="Select priority" />
                    </SelectTrigger>
                    <SelectContent>
                      {servicePriorities.map((priority) => (
                        <SelectItem key={priority.value} value={priority.value}>
                          {priority.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="estimatedDuration"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Estimated Duration (minutes)</FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    placeholder="60"
                    {...field}
                    value={field.value ?? 60}
                    onChange={(e) => field.onChange(parseInt(e.target.value) || 60)}
                    data-testid="input-duration"
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <FormField
          control={form.control}
          name="serviceTag"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Tag</FormLabel>
              <FormControl>
                <Select value={field.value ?? "none"} onValueChange={(val) => field.onChange(val === "none" ? null : val)}>
                  <SelectTrigger data-testid="select-service-tag">
                    <SelectValue placeholder="Select a tag" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No tag</SelectItem>
                    {serviceTags.map((tag) => (
                      <SelectItem key={tag.value} value={tag.value}>
                        {tag.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="comments"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Comments</FormLabel>
              <FormControl>
                <Textarea
                  placeholder="Add any notes or comments about this service..."
                  className="resize-none"
                  rows={3}
                  {...field}
                  value={field.value ?? ""}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {watchType === "service_contract" && (
          <div className="space-y-4 border-t border-border pt-4">
            <h3 className="text-lg font-medium">Service Contract Details</h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="contractLengthMonths"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Contract Length (months)</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        placeholder="12"
                        {...field}
                        value={field.value ?? ''}
                        onChange={(e) => field.onChange(e.target.value ? parseInt(e.target.value) : undefined)}
                        data-testid="input-contract-length"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="recurrencePattern"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Service Interval</FormLabel>
                    <FormControl>
                      <Select 
                        value={
                          field.value === null || field.value === undefined 
                            ? "once" 
                            : (field.value && typeof field.value === 'object' && 'interval' in field.value) 
                              ? (field.value as any).interval || "once" 
                              : "once"
                        }
                        onValueChange={(value) => {
                          if (value === "once") {
                            field.onChange(null);
                          } else {
                            field.onChange({ 
                              interval: value, 
                              end_date: null 
                            });
                          }
                        }}
                      >
                        <SelectTrigger data-testid="select-recurrence">
                          <SelectValue placeholder="Select service interval" />
                        </SelectTrigger>
                        <SelectContent>
                          {recurrenceIntervals.map((interval) => (
                            <SelectItem key={interval.value} value={interval.value}>
                              {interval.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </div>
        )}

        {/* Equipment Selection */}
        <div className="space-y-4 border-t border-border pt-4">
          <div className="flex items-center space-x-2">
            <Wrench className="h-5 w-5 text-muted-foreground" />
            <h3 className="text-lg font-medium">Required Equipment</h3>
          </div>

          <FormField
            control={form.control}
            name="equipmentItems"
            render={({ field }) => {
              const selectedIds = new Set((field.value || []).map(eq => eq.id));
              const selectedEquipmentFull = equipment.filter(item => selectedIds.has(item.id));
              const unselectedEquipment = equipment.filter(item => !selectedIds.has(item.id));
              const filteredUnselected = unselectedEquipment.filter(item =>
                equipmentSearch === "" ||
                item.name.toLowerCase().includes(equipmentSearch.toLowerCase()) ||
                item.stockCode?.toLowerCase().includes(equipmentSearch.toLowerCase())
              );

              return (
                <FormItem>
                  <FormControl>
                    <div className="space-y-3">
                      {/* Selected items panel */}
                      {selectedEquipmentFull.length > 0 ? (
                        <div className="rounded-lg border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/30 p-3 space-y-2">
                          <p className="text-xs font-semibold text-blue-700 dark:text-blue-400 uppercase tracking-wide">
                            Selected ({selectedEquipmentFull.length})
                          </p>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {selectedEquipmentFull.map((item) => {
                              const selEntry = field.value?.find(eq => eq.id === item.id);
                              return (
                                <div key={item.id} className="flex items-center space-x-2 bg-white dark:bg-gray-900 rounded-md px-3 py-2 border border-blue-100 dark:border-blue-900">
                                  <div className="flex-1 min-w-0">
                                    <p className="font-medium text-sm truncate">{item.name}</p>
                                    <p className="text-xs text-muted-foreground">{item.stockCode}</p>
                                  </div>
                                  <div className="flex items-center space-x-1 shrink-0">
                                    <span className="text-xs text-muted-foreground">Qty:</span>
                                    <Input
                                      type="number"
                                      min="1"
                                      value={selEntry?.quantity || 1}
                                      onChange={(e) => {
                                        const newQty = parseInt(e.target.value) || 1;
                                        field.onChange(
                                          field.value?.map(eq =>
                                            eq.id === item.id ? { ...eq, quantity: newQty } : eq
                                          ) || []
                                        );
                                      }}
                                      className="w-16 h-7 text-sm"
                                      data-testid={`input-equipment-quantity-${item.id}`}
                                    />
                                    <button
                                      type="button"
                                      onClick={() => field.onChange(field.value?.filter(eq => eq.id !== item.id) || [])}
                                      className="ml-1 text-muted-foreground hover:text-destructive transition-colors"
                                      data-testid={`remove-equipment-${item.id}`}
                                    >
                                      <X className="h-4 w-4" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground italic">No equipment selected</p>
                      )}

                      {/* Add more items */}
                      <div className="space-y-2">
                        <div className="flex items-center space-x-2">
                          <Plus className="h-4 w-4 text-muted-foreground" />
                          <p className="text-sm font-medium text-muted-foreground">Add equipment</p>
                        </div>
                        <div className="relative">
                          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                          <Input
                            type="text"
                            placeholder="Search equipment by name or code..."
                            value={equipmentSearch}
                            onChange={(e) => setEquipmentSearch(e.target.value)}
                            className="pl-10"
                            data-testid="input-equipment-search"
                          />
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                          {filteredUnselected.length === 0 && equipmentSearch && (
                            <p className="text-sm text-muted-foreground col-span-2 py-3 text-center">No equipment found matching "{equipmentSearch}"</p>
                          )}
                          {filteredUnselected.length === 0 && !equipmentSearch && (
                            <p className="text-sm text-muted-foreground col-span-2 py-3 text-center">All equipment has been selected</p>
                          )}
                          {filteredUnselected.map((item) => (
                            <div
                              key={item.id}
                              className="flex items-center space-x-3 p-2 border rounded-lg hover:bg-muted/50 cursor-pointer"
                              onClick={() => field.onChange([...(field.value || []), { id: item.id, quantity: 1 }])}
                              data-testid={`add-equipment-${item.id}`}
                            >
                              <Checkbox
                                checked={false}
                                onCheckedChange={() => field.onChange([...(field.value || []), { id: item.id, quantity: 1 }])}
                                data-testid={`checkbox-equipment-${item.id}`}
                              />
                              <div className="flex-1 min-w-0">
                                <p className="font-medium text-sm truncate">{item.name}</p>
                                <p className="text-xs text-muted-foreground">{item.stockCode}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              );
            }}
          />
        </div>

        {/* Consumables Selection */}
        <div className="space-y-4 border-t border-border pt-4">
          <div className="flex items-center space-x-2">
            <Package className="h-5 w-5 text-muted-foreground" />
            <h3 className="text-lg font-medium">Required Consumables</h3>
          </div>

          <FormField
            control={form.control}
            name="consumableItems"
            render={({ field }) => {
              const selectedIds = new Set((field.value || []).map(con => con.id));
              const selectedConsumablesFull = consumables.filter(item => selectedIds.has(item.id));
              const unselectedConsumables = consumables.filter(item => !selectedIds.has(item.id));
              const filteredUnselected = unselectedConsumables.filter(item =>
                consumableSearch === "" ||
                item.name.toLowerCase().includes(consumableSearch.toLowerCase()) ||
                item.stockCode?.toLowerCase().includes(consumableSearch.toLowerCase())
              );

              return (
                <FormItem>
                  <FormControl>
                    <div className="space-y-3">
                      {/* Selected items panel */}
                      {selectedConsumablesFull.length > 0 ? (
                        <div className="rounded-lg border border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-950/30 p-3 space-y-2">
                          <p className="text-xs font-semibold text-green-700 dark:text-green-400 uppercase tracking-wide">
                            Selected ({selectedConsumablesFull.length})
                          </p>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {selectedConsumablesFull.map((item) => {
                              const selEntry = field.value?.find(con => con.id === item.id);
                              return (
                                <div key={item.id} className="flex items-center space-x-2 bg-white dark:bg-gray-900 rounded-md px-3 py-2 border border-green-100 dark:border-green-900">
                                  <div className="flex-1 min-w-0">
                                    <p className="font-medium text-sm truncate">{item.name}</p>
                                    <p className="text-xs text-muted-foreground">{item.stockCode}</p>
                                  </div>
                                  <div className="flex items-center space-x-1 shrink-0">
                                    <span className="text-xs text-muted-foreground">Qty:</span>
                                    <Input
                                      type="number"
                                      min="1"
                                      value={selEntry?.quantity || 1}
                                      onChange={(e) => {
                                        const newQty = parseInt(e.target.value) || 1;
                                        field.onChange(
                                          field.value?.map(con =>
                                            con.id === item.id ? { ...con, quantity: newQty } : con
                                          ) || []
                                        );
                                      }}
                                      className="w-16 h-7 text-sm"
                                      data-testid={`input-consumable-quantity-${item.id}`}
                                    />
                                    <button
                                      type="button"
                                      onClick={() => field.onChange(field.value?.filter(con => con.id !== item.id) || [])}
                                      className="ml-1 text-muted-foreground hover:text-destructive transition-colors"
                                      data-testid={`remove-consumable-${item.id}`}
                                    >
                                      <X className="h-4 w-4" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground italic">No consumables selected</p>
                      )}

                      {/* Add more items */}
                      <div className="space-y-2">
                        <div className="flex items-center space-x-2">
                          <Plus className="h-4 w-4 text-muted-foreground" />
                          <p className="text-sm font-medium text-muted-foreground">Add consumables</p>
                        </div>
                        <div className="relative">
                          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                          <Input
                            type="text"
                            placeholder="Search consumables by name or code..."
                            value={consumableSearch}
                            onChange={(e) => setConsumableSearch(e.target.value)}
                            className="pl-10"
                            data-testid="input-consumable-search"
                          />
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                          {filteredUnselected.length === 0 && consumableSearch && (
                            <p className="text-sm text-muted-foreground col-span-2 py-3 text-center">No consumables found matching "{consumableSearch}"</p>
                          )}
                          {filteredUnselected.length === 0 && !consumableSearch && (
                            <p className="text-sm text-muted-foreground col-span-2 py-3 text-center">All consumables have been selected</p>
                          )}
                          {filteredUnselected.map((item) => (
                            <div
                              key={item.id}
                              className="flex items-center space-x-3 p-2 border rounded-lg hover:bg-muted/50 cursor-pointer"
                              onClick={() => field.onChange([...(field.value || []), { id: item.id, quantity: 1 }])}
                              data-testid={`add-consumable-${item.id}`}
                            >
                              <Checkbox
                                checked={false}
                                onCheckedChange={() => field.onChange([...(field.value || []), { id: item.id, quantity: 1 }])}
                                data-testid={`checkbox-consumable-${item.id}`}
                              />
                              <div className="flex-1 min-w-0">
                                <p className="font-medium text-sm truncate">{item.name}</p>
                                <p className="text-xs text-muted-foreground">{item.stockCode}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              );
            }}
          />
        </div>

        <div className="flex justify-between items-center">
          {isEditing && onCreateFollowUp && !(service as any).isFollowUp && (
            <Button
              type="button"
              variant="outline"
              onClick={handleCreateFollowUp}
              disabled={createServiceMutation.isPending || overrideOccurrenceMutation.isPending || splitServiceMutation.isPending || directUpdateMutation.isPending}
              className="border-purple-300 text-purple-700 hover:bg-purple-50"
              data-testid="button-create-followup"
            >
              <ArrowRightCircle className="h-4 w-4 mr-2" />
              Create Follow-up Visit
            </Button>
          )}
          {(!isEditing || !onCreateFollowUp || (service as any).isFollowUp) && <div />}
          <div className="flex space-x-4">
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={createServiceMutation.isPending || overrideOccurrenceMutation.isPending || splitServiceMutation.isPending || directUpdateMutation.isPending}
            data-testid="button-cancel"
          >
            Cancel
          </Button>
          {isEditing && onDelete && (
            <Button
              type="button"
              variant="destructive"
              onClick={onDelete}
              disabled={createServiceMutation.isPending || overrideOccurrenceMutation.isPending || splitServiceMutation.isPending || directUpdateMutation.isPending}
              data-testid="button-delete"
            >
              Delete
            </Button>
          )}
          {isEditing && onComplete && (
            <Button
              type="button"
              onClick={onComplete}
              disabled={createServiceMutation.isPending || overrideOccurrenceMutation.isPending || splitServiceMutation.isPending || directUpdateMutation.isPending}
              className="bg-green-600 hover:bg-green-700 text-white"
              data-testid="button-complete"
            >
              Complete
            </Button>
          )}
          <Button
            type="submit"
            disabled={createServiceMutation.isPending || overrideOccurrenceMutation.isPending || splitServiceMutation.isPending || directUpdateMutation.isPending}
            data-testid="button-submit"
          >
            {(createServiceMutation.isPending || overrideOccurrenceMutation.isPending || splitServiceMutation.isPending || directUpdateMutation.isPending || deleteOverrideMutation.isPending) ? "Saving..." : isEditing ? "Update" : "Create"}
          </Button>
          </div>
        </div>
      </form>
    </Form>

    {isEditing && service?.id && (
      <FieldReportPanel
        serviceId={service.id}
        occurrenceDate={initialDate ? `${initialDate.getFullYear()}-${String(initialDate.getMonth() + 1).padStart(2, '0')}-${String(initialDate.getDate()).padStart(2, '0')}` : undefined}
        clientName={reportClient?.name}
        clientAddress={reportClient?.addressText}
      />
    )}

    <RecurrenceScopeDialog
      open={showScopeDialog}
      onClose={() => { setShowScopeDialog(false); setPendingSubmitData(null); }}
      onSelect={handleScopeSelect}
      occurrenceDate={(() => {
        const d = initialDate ?? (service?.installationDate ? new Date(service.installationDate) : null);
        return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : undefined;
      })()}
      isPending={overrideOccurrenceMutation.isPending || splitServiceMutation.isPending || createServiceMutation.isPending}
    />
  </div>
  );
}