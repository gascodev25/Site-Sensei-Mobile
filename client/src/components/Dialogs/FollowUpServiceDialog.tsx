import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { z } from "zod";
import { type Service, type ServiceTeam, type Consumable } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { CalendarIcon, Package, Search, X, Plus, ArrowRightCircle } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { format, addDays } from "date-fns";
import { cn } from "@/lib/utils";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";

const followUpSchema = z.object({
  installationDate: z.date({ required_error: "Date is required" }),
  teamId: z.number().optional().nullable(),
  estimatedDuration: z.number().min(1).default(60),
  consumableItems: z.array(z.object({
    id: z.number(),
    quantity: z.number().min(1),
  })).min(1, "At least one consumable is required"),
});

type FollowUpForm = z.infer<typeof followUpSchema>;

interface FollowUpServiceDialogProps {
  parentService: Service & { client?: any; team?: any };
  parentConsumables?: { id: number; name: string; stockCode: string; quantity: number }[];
  onSuccess: () => void;
  onCancel: () => void;
}

export default function FollowUpServiceDialog({
  parentService,
  parentConsumables = [],
  onSuccess,
  onCancel,
}: FollowUpServiceDialogProps) {
  const { toast } = useToast();
  const [consumableSearch, setConsumableSearch] = useState("");

  const { data: teams = [] } = useQuery<ServiceTeam[]>({
    queryKey: ["/api/service-teams"],
  });

  const { data: allConsumables = [] } = useQuery<Consumable[]>({
    queryKey: ["/api/consumables"],
  });

  const tomorrow = addDays(new Date(), 1);
  const nextWeekday = (() => {
    let d = tomorrow;
    while (d.getDay() === 0 || d.getDay() === 6) {
      d = addDays(d, 1);
    }
    return d;
  })();

  const defaultConsumables = parentConsumables.map(c => ({ id: c.id, quantity: c.quantity }));

  const form = useForm<FollowUpForm>({
    resolver: zodResolver(followUpSchema),
    defaultValues: {
      installationDate: nextWeekday,
      teamId: parentService.teamId ?? undefined,
      estimatedDuration: parentService.estimatedDuration ?? 60,
      consumableItems: defaultConsumables,
    },
  });

  const createFollowUpMutation = useMutation({
    mutationFn: async (data: FollowUpForm) => {
      const payload = {
        clientId: parentService.clientId,
        type: "once_off",
        isFollowUp: true,
        parentServiceId: parentService.id,
        installationDate: data.installationDate,
        teamId: data.teamId || null,
        estimatedDuration: data.estimatedDuration,
        status: "scheduled",
        servicePriority: parentService.servicePriority || "Routine",
        serviceTag: parentService.serviceTag || null,
        consumableItems: data.consumableItems,
        equipmentItems: [],
      };
      return await apiRequest("POST", "/api/services", payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/services"] });
      queryClient.invalidateQueries({ queryKey: ["/api/services/followup-counts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/metrics"] });
      toast({
        title: "Follow-up visit scheduled",
        description: "The follow-up visit has been added to the calendar.",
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

  const onSubmit = (data: FollowUpForm) => {
    createFollowUpMutation.mutate(data);
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
        {/* Parent service info banner */}
        <div className="flex items-start gap-3 rounded-lg border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/30 p-3">
          <ArrowRightCircle className="h-5 w-5 text-blue-600 mt-0.5 shrink-0" />
          <div>
            <p className="text-sm font-semibold text-blue-800 dark:text-blue-300">
              Follow-up for: {parentService.client?.name || "Unknown client"}
            </p>
            <p className="text-xs text-blue-600 dark:text-blue-400 mt-0.5">
              Select the missing consumables and a date for the return visit. The original service schedule is not affected.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Date picker */}
          <FormField
            control={form.control}
            name="installationDate"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Visit Date *</FormLabel>
                <Popover>
                  <PopoverTrigger asChild>
                    <FormControl>
                      <Button
                        variant="outline"
                        className={cn(
                          "w-full pl-3 text-left font-normal",
                          !field.value && "text-muted-foreground"
                        )}
                      >
                        {field.value ? format(field.value, "PPP") : <span>Pick a date</span>}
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
                        const today = new Date();
                        today.setHours(0, 0, 0, 0);
                        return date < today || day === 0 || day === 6;
                      }}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
                <FormMessage />
              </FormItem>
            )}
          />

          {/* Team selector */}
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
                    <SelectTrigger>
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

        {/* Estimated duration */}
        <FormField
          control={form.control}
          name="estimatedDuration"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Estimated Duration (minutes)</FormLabel>
              <FormControl>
                <Input
                  type="number"
                  min="1"
                  value={field.value ?? 60}
                  onChange={(e) => field.onChange(parseInt(e.target.value) || 60)}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {/* Consumables */}
        <div className="space-y-4 border-t border-border pt-4">
          <div className="flex items-center space-x-2">
            <Package className="h-5 w-5 text-muted-foreground" />
            <h3 className="text-lg font-medium">Missing Consumables</h3>
            <span className="text-xs text-muted-foreground">(remove items that were already delivered)</span>
          </div>

          <FormField
            control={form.control}
            name="consumableItems"
            render={({ field }) => {
              const selectedIds = new Set((field.value || []).map(c => c.id));
              const selectedFull = allConsumables.filter(c => selectedIds.has(c.id));
              const unselected = allConsumables.filter(c => !selectedIds.has(c.id));
              const filteredUnselected = unselected.filter(c =>
                consumableSearch === "" ||
                c.name.toLowerCase().includes(consumableSearch.toLowerCase()) ||
                c.stockCode?.toLowerCase().includes(consumableSearch.toLowerCase())
              );

              return (
                <FormItem>
                  <FormControl>
                    <div className="space-y-3">
                      {selectedFull.length > 0 ? (
                        <div className="rounded-lg border border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-950/30 p-3 space-y-2">
                          <p className="text-xs font-semibold text-green-700 dark:text-green-400 uppercase tracking-wide">
                            Selected ({selectedFull.length})
                          </p>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {selectedFull.map((item) => {
                              const selEntry = field.value?.find(c => c.id === item.id);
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
                                          field.value?.map(c =>
                                            c.id === item.id ? { ...c, quantity: newQty } : c
                                          ) || []
                                        );
                                      }}
                                      className="w-16 h-7 text-sm"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => field.onChange(field.value?.filter(c => c.id !== item.id) || [])}
                                      className="ml-1 text-muted-foreground hover:text-destructive transition-colors"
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
                        <p className="text-sm text-amber-600 italic">No consumables selected — add at least one missing item.</p>
                      )}

                      <div className="space-y-2">
                        <div className="flex items-center space-x-2">
                          <Plus className="h-4 w-4 text-muted-foreground" />
                          <p className="text-sm font-medium text-muted-foreground">Add consumables</p>
                        </div>
                        <div className="relative">
                          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                          <Input
                            type="text"
                            placeholder="Search consumables..."
                            value={consumableSearch}
                            onChange={(e) => setConsumableSearch(e.target.value)}
                            className="pl-10"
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
                            >
                              <Checkbox
                                checked={false}
                                onCheckedChange={() => field.onChange([...(field.value || []), { id: item.id, quantity: 1 }])}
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

        <div className="flex justify-end space-x-4 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={createFollowUpMutation.isPending}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={createFollowUpMutation.isPending}
          >
            {createFollowUpMutation.isPending ? "Scheduling..." : "Schedule Follow-up Visit"}
          </Button>
        </div>
      </form>
    </Form>
  );
}
