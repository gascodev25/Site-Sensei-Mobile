import { useState, useEffect, useCallback } from "react";
import { startOfMonth, endOfMonth, startOfWeek, endOfWeek, startOfDay, endOfDay, subMonths, addMonths, subWeeks, addWeeks, subDays, addDays, format, isWithinInterval, parseISO } from "date-fns";
import { generateOccurrences } from "@shared/recurrence";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import Header from "@/components/Layout/Header";
import ServiceForm from "@/components/Forms/ServiceForm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Search, Edit, Trash2, Calendar, Clock, User, MapPin, List, Wrench, Package, Repeat, ChevronDown, CheckCircle, AlertTriangle, ArrowRightCircle, FileText } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar as CalendarPicker } from "@/components/ui/calendar";
import type { ServiceWithDetails, ServiceTeam, Service } from "@shared/schema";
import ServiceCalendar from "@/components/ServiceCalendar";
import RecurringServiceMoveDialog from "@/components/Dialogs/RecurringServiceMoveDialog";
import ServiceCompletionDialog from "@/components/Dialogs/ServiceCompletionDialog";
import FollowUpServiceDialog from "@/components/Dialogs/FollowUpServiceDialog";
import FieldReportPanel from "@/components/FieldReportPanel";

type PaginatedServicesResponse = {
  services: ServiceWithDetails[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export default function Services() {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTeamId, setSelectedTeamId] = useState<string>("all");
  const [selectedTag, setSelectedTag] = useState<string>("all");
  const [showFollowUpOnly, setShowFollowUpOnly] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("followup") === "true";
  });
  const [activeTab, setActiveTab] = useState("list");
  const [activeModal, setActiveModal] = useState<string | null>(null);
  const [listDateView, setListDateView] = useState<'month' | 'week' | 'day'>('month');
  const [listCurrentDate, setListCurrentDate] = useState(new Date());
  const [calendarPopoverOpen, setCalendarPopoverOpen] = useState(false);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingService, setEditingService] = useState<ServiceWithDetails | null>(null);
  const [viewingReport, setViewingReport] = useState<{
    serviceId: number;
    clientName: string;
    occurrenceDate: string;
  } | null>(null);
  const [preSelectedDate, setPreSelectedDate] = useState<Date | null>(null);
  const [selectedServiceDate, setSelectedServiceDate] = useState<Date | null>(null); // Track which date was clicked
  const [listPage, setListPage] = useState(1);
  const [calendarRange, setCalendarRange] = useState(() => ({
    start: startOfMonth(new Date()),
    end: endOfMonth(new Date()),
  }));
  const [recurringMoveDialog, setRecurringMoveDialog] = useState<{
    open: boolean;
    service: ServiceWithDetails | null;
    originalDate: Date | null;
    newDate: Date | null;
  }>({
    open: false,
    service: null,
    originalDate: null,
    newDate: null,
  });
  const [completionDialog, setCompletionDialog] = useState<{
    open: boolean;
    service: ServiceWithDetails | null;
    completionDate?: Date;
  }>({
    open: false,
    service: null,
    completionDate: undefined,
  });
  const [followUpDialog, setFollowUpDialog] = useState<{
    open: boolean;
    parentService: ServiceWithDetails | null;
    parentConsumables: { id: number; name: string; stockCode: string; quantity: number }[];
  }>({
    open: false,
    parentService: null,
    parentConsumables: [],
  });
  const { toast } = useToast();

  // Match the calendar's full-tile status colours in list view.
  const getStatusTileColor = (status: string) => {
    const statusColors = {
      scheduled: "!bg-amber-100 !border-amber-400 !text-amber-900",
      completed: "!bg-green-100 !border-green-400 !text-green-900",
      missed: "!bg-red-100 !border-red-400 !text-red-900",
      in_progress: "!bg-blue-100 !border-blue-400 !text-blue-900",
    };
    return statusColors[status as keyof typeof statusColors] || "!bg-gray-100 !border-gray-400 !text-gray-900";
  };

  const { data: teams = [] } = useQuery<ServiceTeam[]>({
    queryKey: ["/api/service-teams"],
  });

  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearchQuery(searchQuery), 250);
    return () => window.clearTimeout(timeout);
  }, [searchQuery]);

  const listDateRange = listDateView === 'month'
    ? { start: startOfMonth(listCurrentDate), end: endOfMonth(listCurrentDate) }
    : listDateView === 'week'
      ? { start: startOfWeek(listCurrentDate, { weekStartsOn: 1 }), end: endOfWeek(listCurrentDate, { weekStartsOn: 1 }) }
      : { start: startOfDay(listCurrentDate), end: endOfDay(listCurrentDate) };

  useEffect(() => {
    setListPage(1);
  }, [debouncedSearchQuery, selectedTeamId, selectedTag, showFollowUpOnly, listDateView, listCurrentDate]);

  const buildServiceListUrl = (
    range: { start: Date; end: Date },
    page: number,
    pageSize: number,
    includeStockSummary: boolean,
    applyListFilters = true,
  ) => {
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
      startDate: range.start.toISOString(),
      endDate: range.end.toISOString(),
      includeStockSummary: String(includeStockSummary),
    });
    if (applyListFilters) {
      if (debouncedSearchQuery.trim()) params.set("search", debouncedSearchQuery.trim());
      if (selectedTeamId !== "all") params.set("teamId", selectedTeamId);
      if (selectedTag !== "all") params.set("tag", selectedTag);
      if (showFollowUpOnly) params.set("followUpOnly", "true");
    }
    return `/api/services?${params.toString()}`;
  };

  const { data: servicesResult, isLoading: isListLoading } = useQuery<PaginatedServicesResponse>({
    queryKey: [
      "/api/services",
      "list",
      listPage,
      debouncedSearchQuery,
      selectedTeamId,
      selectedTag,
      showFollowUpOnly,
      listDateRange.start.toISOString(),
      listDateRange.end.toISOString(),
    ],
    queryFn: async () => {
      const res = await fetch(buildServiceListUrl(listDateRange, listPage, 24, true), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch services");
      return res.json();
    },
    // Preserve the list (and, importantly, the focused search input) while a
    // new filtered page is fetched. Without placeholder data, each debounced
    // keystroke replaces the whole page with the loading skeleton.
    placeholderData: (previousData) => previousData,
  });
  const services = servicesResult?.services || [];
  useEffect(() => {
    if (servicesResult && servicesResult.totalPages > 0 && listPage > servicesResult.totalPages) {
      setListPage(servicesResult.totalPages);
    }
  }, [servicesResult, listPage]);

  const { data: calendarResult, isLoading: isCalendarLoading } = useQuery<PaginatedServicesResponse>({
    queryKey: [
      "/api/services",
      "calendar",
      calendarRange.start.toISOString(),
      calendarRange.end.toISOString(),
    ],
    queryFn: async () => {
      const res = await fetch(buildServiceListUrl(calendarRange, 1, 100, false, false), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch calendar services");
      return res.json();
    },
    enabled: activeTab === "calendar",
  });
  const calendarServices = calendarResult?.services || [];
  const displayedServices = activeTab === "calendar" ? calendarServices : services;
  const isLoading = isListLoading || (activeTab === "calendar" && isCalendarLoading);
  const handleCalendarRangeChange = useCallback((start: Date, end: Date) => {
    setCalendarRange({ start, end });
  }, []);

  const serviceIds = displayedServices.map(s => s.id);
  const { data: fieldReportFlags = [] } = useQuery<{ serviceId: number; hasAdjustments: boolean; needsFollowUp: boolean; completionDate: string }[]>({
    queryKey: ["/api/field-reports/batch", serviceIds.join(",")],
    queryFn: async () => {
      if (serviceIds.length === 0) return [];
      const res = await fetch(`/api/field-reports/batch?serviceIds=${serviceIds.join(",")}`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: serviceIds.length > 0,
    staleTime: 30000,
  });

  const { data: followUpCountsRaw = [] } = useQuery<{ parentServiceId: number; count: number }[]>({
    queryKey: ["/api/services/followup-counts", serviceIds.join(",")],
    queryFn: async () => {
      if (serviceIds.length === 0) return [];
      const res = await fetch(`/api/services/followup-counts?serviceIds=${serviceIds.join(",")}`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: serviceIds.length > 0,
    staleTime: 30000,
  });

  const followUpCounts = new Map<number, number>(
    followUpCountsRaw.map(r => [r.parentServiceId, r.count])
  );

  const adjustedOccurrences = new Map<string, boolean>(
    fieldReportFlags
      .filter(f => f.hasAdjustments)
      .map(f => [`${f.serviceId}:${f.completionDate}`, true])
  );

  const followUpOccurrences = new Map<string, boolean>(
    fieldReportFlags
      .filter(f => f.needsFollowUp)
      .map(f => [`${f.serviceId}:${f.completionDate}`, true])
  );

  const servicesWithPendingFollowUps = new Set<number>(
    followUpCountsRaw.filter(r => r.count > 0).map(r => r.parentServiceId)
  );

  const deleteServiceMutation = useMutation({
    mutationFn: async (serviceId: number) => {
      await apiRequest("DELETE", `/api/services/${serviceId}`);
    },
    onSuccess: () => {
      // Force refetch all service-related queries
      queryClient.invalidateQueries({ queryKey: ["/api/services"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/metrics"] });
      queryClient.refetchQueries({ queryKey: ["/api/services"] });
      toast({
        title: "Success",
        description: "Service deleted successfully",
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

  const updateServiceMutation = useMutation({
    mutationFn: async ({ serviceId, data }: { serviceId: number; data: Partial<ServiceWithDetails> }) => {
      await apiRequest("PUT", `/api/services/${serviceId}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/services"] });
      queryClient.refetchQueries({ queryKey: ["/api/services"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/metrics"] });
      toast({
        title: "Success",
        description: "Service rescheduled successfully",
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

  const createIndividualServiceMutation = useMutation({
    mutationFn: async (serviceData: Partial<ServiceWithDetails>) => {
      return await apiRequest("POST", "/api/services", serviceData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/services"] });
      queryClient.refetchQueries({ queryKey: ["/api/services"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/metrics"] });
      toast({
        title: "Success",
        description: "Individual service created successfully",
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

  const completeServiceMutation = useMutation({
    mutationFn: async ({ serviceId, data }: { serviceId: number; data: any }) => {
      return await apiRequest("POST", `/api/services/${serviceId}/complete`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/services"] });
      queryClient.refetchQueries({ queryKey: ["/api/services"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/metrics"] });
      queryClient.invalidateQueries({ queryKey: ["/api/warehouse/equipment-inventory"] });
      queryClient.invalidateQueries({ queryKey: ["/api/warehouse/consumables"] });
      queryClient.invalidateQueries({ queryKey: ["/api/warehouse/weekly-forecast"] });
      queryClient.invalidateQueries({ queryKey: ["/api/equipment"] });
      queryClient.invalidateQueries({ queryKey: ["/api/consumables"] });
      setCompletionDialog({ open: false, service: null });
      setEditingService(null);
      toast({
        title: "Success",
        description: "Service completed successfully",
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

  const uncompleteServiceMutation = useMutation({
    mutationFn: async ({ serviceId, occurrenceDate }: { serviceId: number; occurrenceDate?: string }) => {
      return await apiRequest("POST", `/api/services/${serviceId}/uncomplete`, { occurrenceDate });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/services"] });
      queryClient.refetchQueries({ queryKey: ["/api/services"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/metrics"] });
      queryClient.invalidateQueries({ queryKey: ["/api/warehouse/consumables"] });
      queryClient.invalidateQueries({ queryKey: ["/api/consumables"] });
      toast({
        title: "Completion Reverted",
        description: "Service has been marked as scheduled again.",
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

  const handleDelete = (service: ServiceWithDetails) => {
    if (confirm(`Are you sure you want to delete this service for ${service.client?.name}?`)) {
      deleteServiceMutation.mutate(service.id);
    }
  };

  const handleServiceClick = (service: ServiceWithDetails, clickedDate?: Date) => {
    setEditingService(service);
    setSelectedServiceDate(clickedDate || null); // Store the clicked date
  };

  const handleCreateFollowUp = (parentService: Service, consumables: { id: number; name: string; stockCode: string; quantity: number }[]) => {
    setEditingService(null);
    setFollowUpDialog({
      open: true,
      parentService: parentService as ServiceWithDetails,
      parentConsumables: consumables,
    });
  };

  const handleServiceComplete = (service: ServiceWithDetails, dateOverride?: Date) => {
    // Use explicit date override, selected calendar date, or today
    const completionDate = dateOverride || selectedServiceDate || new Date();
    // Every service type must confirm actual usage before stock is updated.
    setCompletionDialog({ open: true, service, completionDate });
  };

  const handleServiceMove = (serviceId: number, newDate: Date, draggedFromDate?: Date) => {
    const service = displayedServices.find(s => s.id === serviceId);
    if (!service) return;

    // Check if this is a recurring service
    const isRecurring = service.recurrencePattern && 
      service.recurrencePattern !== null && 
      typeof service.recurrencePattern === 'object' &&
      (service.recurrencePattern as any).interval;

    if (isRecurring && draggedFromDate) {
      // Show dialog for recurring service
      setRecurringMoveDialog({
        open: true,
        service,
        originalDate: draggedFromDate,
        newDate,
      });
    } else {
      // Handle non-recurring service or direct move
      updateServiceMutation.mutate({ 
        serviceId, 
        data: { installationDate: newDate }
      });
    }
  };

  const handleDateClick = (date: Date) => {
    setPreSelectedDate(date);
    setIsCreateOpen(true);
  };

  const handleMoveThisOnly = async () => {
    const { service, originalDate, newDate } = recurringMoveDialog;
    if (!service || !newDate || !originalDate) return;

    // Create a new individual service for this specific date
    const individualServiceData = {
      clientId: service.clientId,
      type: service.type,
      installationDate: newDate,
      teamId: service.teamId,
      status: service.status,
      servicePriority: service.servicePriority,
      estimatedDuration: service.estimatedDuration,
      // Remove recurrence pattern - this is a one-time service
      recurrencePattern: null,
      contractLengthMonths: null,
    };

    // Add the original date to the recurring service's excluded dates
    const currentExcludedDates = (service.excludedDates as string[]) || [];
    const originalDateString = `${originalDate.getFullYear()}-${String(originalDate.getMonth() + 1).padStart(2, '0')}-${String(originalDate.getDate()).padStart(2, '0')}`;
    const updatedExcludedDates = [...currentExcludedDates, originalDateString];

    try {
      // Create individual service and update original service to exclude the moved date
      await Promise.all([
        createIndividualServiceMutation.mutateAsync(individualServiceData),
        updateServiceMutation.mutateAsync({
          serviceId: service.id,
          data: { excludedDates: updatedExcludedDates }
        })
      ]);
    } catch (error) {
      console.error('Error in handleMoveThisOnly:', error);
    }
    
    setRecurringMoveDialog({ open: false, service: null, originalDate: null, newDate: null });
  };

  const handleMoveAllFuture = () => {
    const { service, newDate } = recurringMoveDialog;
    if (!service || !newDate) return;

    // Update the base service's installation date
    updateServiceMutation.mutate({
      serviceId: service.id,
      data: { installationDate: newDate }
    });
    setRecurringMoveDialog({ open: false, service: null, originalDate: null, newDate: null });
  };

  // List view date navigation
  const navigateListPrevious = () => {
    if (listDateView === 'month') setListCurrentDate(d => subMonths(d, 1));
    else if (listDateView === 'week') setListCurrentDate(d => subWeeks(d, 1));
    else setListCurrentDate(d => subDays(d, 1));
  };

  const navigateListNext = () => {
    if (listDateView === 'month') setListCurrentDate(d => addMonths(d, 1));
    else if (listDateView === 'week') setListCurrentDate(d => addWeeks(d, 1));
    else setListCurrentDate(d => addDays(d, 1));
  };

  const getListDateRange = () => {
    if (listDateView === 'month') return { start: startOfMonth(listCurrentDate), end: endOfMonth(listCurrentDate) };
    if (listDateView === 'week') return { start: startOfWeek(listCurrentDate, { weekStartsOn: 1 }), end: endOfWeek(listCurrentDate, { weekStartsOn: 1 }) };
    return { start: startOfDay(listCurrentDate), end: endOfDay(listCurrentDate) };
  };

  const getListPeriodLabel = () => {
    if (listDateView === 'month') return format(listCurrentDate, 'MMMM yyyy');
    if (listDateView === 'week') {
      const start = startOfWeek(listCurrentDate);
      const end = endOfWeek(listCurrentDate);
      return `${format(start, 'MMM d')} – ${format(end, 'MMM d, yyyy')}`;
    }
    return format(listCurrentDate, 'MMMM d, yyyy');
  };

  // Keep occurrence expansion client-side because recurrence rules include
  // excluded and completed dates that are stored as JSON.
  const filteredServices = services.filter(service => {
    const searchLower = searchQuery.toLowerCase();
    const matchesSearch = (
      (service.client?.name.toLowerCase().includes(searchLower)) ||
      (service.client?.addressText?.toLowerCase().includes(searchLower)) ||
      (service.type?.toLowerCase().includes(searchLower)) ||
      (service.status?.toLowerCase().includes(searchLower)) ||
      (service.servicePriority?.toLowerCase().includes(searchLower)) ||
      (service.team?.name.toLowerCase().includes(searchLower)) ||
      (service.client?.contactPerson?.toLowerCase().includes(searchLower))
    );
    
    const matchesTeam = selectedTeamId === "all" || service.teamId?.toString() === selectedTeamId;
    const matchesTag = selectedTag === "all" || service.serviceTag === selectedTag;

    const dateRange = getListDateRange();
    const serviceDate = service.installationDate
      ? (typeof service.installationDate === 'string' ? parseISO(service.installationDate) : service.installationDate)
      : null;

    let matchesDateRange = false;
    if (serviceDate) {
      const recurrencePattern = service.recurrencePattern as { interval?: string; end_date?: string } | null;
      if (recurrencePattern && recurrencePattern.interval) {
        const excludedDates = (service.excludedDates as string[]) || [];
        const recurrenceEnd = recurrencePattern.end_date ? parseISO(recurrencePattern.end_date) : null;
        const occurrences = generateOccurrences(serviceDate, recurrencePattern.interval, {
          rangeStart: dateRange.start,
          rangeEnd: dateRange.end,
          endDate: recurrenceEnd,
          excludedDates,
        });
        matchesDateRange = occurrences.length > 0;
      } else {
        matchesDateRange = isWithinInterval(serviceDate, { start: dateRange.start, end: dateRange.end });
      }
    }

    // Follow-up filtering is applied by the paginated API before the page is
    // returned. Re-filtering here would hide report-flagged services until the
    // separate badge queries finish loading.
    return matchesSearch && matchesTeam && matchesTag && matchesDateRange;
  });

  // Expand filtered services into individual occurrence rows (matches calendar view)
  const expandedOccurrences: { service: ServiceWithDetails; occurrenceDate: Date }[] = [];
  {
    const dateRange = getListDateRange();
    for (const service of filteredServices) {
      const serviceDate = service.installationDate
        ? (typeof service.installationDate === 'string' ? parseISO(service.installationDate) : service.installationDate)
        : null;
      if (!serviceDate) continue;
      const recurrencePattern = service.recurrencePattern as { interval?: string; end_date?: string } | null;
      if (recurrencePattern && recurrencePattern.interval) {
        const excludedDates = (service.excludedDates as string[]) || [];
        const recurrenceEnd = recurrencePattern.end_date ? parseISO(recurrencePattern.end_date) : null;
        const occurrences = generateOccurrences(serviceDate, recurrencePattern.interval, {
          rangeStart: dateRange.start,
          rangeEnd: dateRange.end,
          endDate: recurrenceEnd,
          excludedDates,
        });
        for (const occ of occurrences) {
          expandedOccurrences.push({ service, occurrenceDate: occ });
        }
      } else {
        expandedOccurrences.push({ service, occurrenceDate: serviceDate });
      }
    }
    expandedOccurrences.sort((a, b) => a.occurrenceDate.getTime() - b.occurrenceDate.getTime());
  }

  const getEffectiveStatus = (service: ServiceWithDetails, occurrenceDate: Date): string => {
    const dateStr = format(occurrenceDate, 'yyyy-MM-dd');
    if (service.completedDates && Array.isArray(service.completedDates) && service.completedDates.includes(dateStr)) {
      return 'completed';
    }
    // Only apply service-level 'completed' status to occurrences of non-recurring services.
    // For recurring services, each occurrence is completed individually via completedDates —
    // a stale status='completed' on the record must not cascade to future occurrences.
    const hasRecurrence = service.recurrencePattern && (service.recurrencePattern as any)?.interval;
    if (service.status === 'completed' && !hasRecurrence) return 'completed';
    if (startOfDay(occurrenceDate) < startOfDay(new Date())) return 'missed';
    return service.status || 'scheduled';
  };

  // For a recurring occurrence, use the occurrence date itself as the completion date
  // (since that's the date added to completedDates). Fall back to service.completedAt for one-offs.
  const getOccurrenceCompletedDate = (service: ServiceWithDetails, occurrenceDate: Date): Date | null => {
    const dateStr = format(occurrenceDate, 'yyyy-MM-dd');
    if (service.completedDates && Array.isArray(service.completedDates) && service.completedDates.includes(dateStr)) {
      return occurrenceDate;
    }
    return service.completedAt ? new Date(service.completedAt) : null;
  };

  const getStatusBadge = (service: ServiceWithDetails, occurrenceDate?: Date) => {
    const status = occurrenceDate
      ? getEffectiveStatus(service, occurrenceDate)
      : (service.status || 'scheduled');
    
    const statusColors = {
      scheduled: "bg-amber-100 border-amber-400 text-amber-800",
      completed: "bg-green-100 border-green-400 text-green-800", 
      missed: "bg-red-100 border-red-400 text-red-800",
      in_progress: "bg-blue-100 border-blue-400 text-blue-800"
    };
    
    return (
      <Badge className={statusColors[status as keyof typeof statusColors] || "bg-gray-100 border-gray-400 text-gray-800"}>
        {status.replace('_', ' ').toUpperCase()}
      </Badge>
    );
  };

  const isServiceCompleted = (service: ServiceWithDetails, occurrenceDate?: Date): boolean => {
    if (occurrenceDate) {
      return getEffectiveStatus(service, occurrenceDate) === 'completed';
    }
    return service.status === 'completed';
  };

  const calculateDaysUntilExpiry = (service: ServiceWithDetails): number => {
    if (!service.createdAt || !service.contractLengthMonths) return -1;
    const createdDate = new Date(service.createdAt);
    const contractEndDate = new Date(createdDate);
    contractEndDate.setMonth(contractEndDate.getMonth() + service.contractLengthMonths);
    const now = new Date();
    return Math.ceil((contractEndDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  };

  const formatDate = (dateString: string | Date | null) => {
    if (!dateString) return "Not scheduled";
    return new Date(dateString).toLocaleDateString('en-ZA', {
      day: '2-digit',
      month: 'short', 
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <div className="container mx-auto px-6 py-8">
          <div className="animate-pulse">
            <div className="h-8 bg-muted rounded w-48 mb-8"></div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="h-64 bg-muted rounded-lg"></div>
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
          <h1 className="text-3xl font-bold text-foreground">Services Management</h1>
          <Dialog open={isCreateOpen} onOpenChange={(open) => {
            setIsCreateOpen(open);
            if (!open) {
              setPreSelectedDate(null);
            }
          }}>
            <DialogTrigger asChild>
              <Button data-testid="button-add-service">
                <Plus className="h-4 w-4 mr-2" />
                Schedule Service
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Schedule New Service</DialogTitle>
              </DialogHeader>
              <ServiceForm
                initialDate={preSelectedDate}
                onSuccess={() => {
                  setIsCreateOpen(false);
                  setEditingService(null);
                  setPreSelectedDate(null);
                }}
                onCancel={() => {
                  setIsCreateOpen(false);
                  setEditingService(null);
                  setPreSelectedDate(null);
                }}
              />
            </DialogContent>
          </Dialog>
        </div>

        {/* Tabs Interface */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <div className="flex items-center justify-between mb-8">
            <TabsList className="grid w-fit grid-cols-2">
              <TabsTrigger value="list" className="flex items-center gap-2">
                <List className="h-4 w-4" />
                List View
              </TabsTrigger>
              <TabsTrigger value="calendar" className="flex items-center gap-2">
                <Calendar className="h-4 w-4" />
                Calendar View
              </TabsTrigger>
            </TabsList>

            {/* Search and Filters - show on list view only */}
            {activeTab === "list" && (
              <div className="flex items-center gap-4">
                <Select value={selectedTag} onValueChange={setSelectedTag}>
                  <SelectTrigger className="w-[180px]" data-testid="select-tag-filter">
                    <SelectValue placeholder="All Tags" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Tags</SelectItem>
                    <SelectItem value="Hygiene">Hygiene</SelectItem>
                    <SelectItem value="Pest Control">Pest Control</SelectItem>
                    <SelectItem value="Deep Clean">Deep Clean</SelectItem>
                  </SelectContent>
                </Select>

                <Select value={selectedTeamId} onValueChange={setSelectedTeamId}>
                  <SelectTrigger className="w-[200px]" data-testid="select-team-filter">
                    <SelectValue placeholder="All Teams" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Teams</SelectItem>
                    {teams.map((team) => (
                      <SelectItem key={team.id} value={team.id.toString()}>
                        {team.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                
                <div className="relative max-w-md">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
                  <Input
                    placeholder="Search services by client, status, or type..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-10"
                    data-testid="input-search-services"
                  />
                </div>

                <div className="flex items-center gap-1 border rounded-md">
                  <Button
                    variant={listDateView === 'month' ? 'default' : 'ghost'}
                    size="sm"
                    className="rounded-r-none"
                    onClick={() => setListDateView('month')}
                  >
                    Month
                  </Button>
                  <Button
                    variant={listDateView === 'week' ? 'default' : 'ghost'}
                    size="sm"
                    className="rounded-none border-x"
                    onClick={() => setListDateView('week')}
                  >
                    Week
                  </Button>
                  <Button
                    variant={listDateView === 'day' ? 'default' : 'ghost'}
                    size="sm"
                    className="rounded-l-none"
                    onClick={() => setListDateView('day')}
                  >
                    Day
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* List View Tab Content */}
          <TabsContent value="list" className="space-y-8">
            {/* Follow-up filter banner */}
            {showFollowUpOnly && (
              <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
                <div className="flex items-center gap-2 text-amber-800">
                  <ArrowRightCircle className="h-4 w-4" />
                  <span className="text-sm font-medium">Showing only services with pending follow-ups ({servicesResult?.total ?? servicesWithPendingFollowUps.size})</span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-amber-700 hover:text-amber-900 hover:bg-amber-100 h-7 px-2"
                  onClick={() => {
                    setShowFollowUpOnly(false);
                    const url = new URL(window.location.href);
                    url.searchParams.delete("followup");
                    window.history.replaceState({}, "", url.toString());
                  }}
                >
                  Clear filter
                </Button>
              </div>
            )}
            {/* Date Navigation */}
            <div className="flex items-center gap-3">
              <Button variant="outline" size="icon" onClick={navigateListPrevious} className="h-8 w-8">
                {"<"}
              </Button>

              <Popover open={calendarPopoverOpen} onOpenChange={setCalendarPopoverOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className="font-semibold text-base min-w-[180px] justify-center gap-1"
                  >
                    {getListPeriodLabel()}
                    <ChevronDown className="h-4 w-4 opacity-60" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <CalendarPicker
                    mode="single"
                    selected={listCurrentDate}
                    onSelect={(date) => {
                      if (date) {
                        setListCurrentDate(date);
                        setListDateView('day');
                        setCalendarPopoverOpen(false);
                      }
                    }}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>

              <Button variant="outline" size="icon" onClick={navigateListNext} className="h-8 w-8">
                {">"}
              </Button>
            </div>

            {/* Service Stats Cards */}
            <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
              <Card className="cursor-pointer hover:shadow-md transition-all active:scale-[0.98]" onClick={() => setActiveModal("all-services")}>
                <CardContent className="p-4">
                  <div className="flex items-center space-x-2">
                    <Calendar className="h-4 w-4 text-blue-600" />
                    <div>
                      <p className="text-sm font-medium text-muted-foreground">
                        {listDateView === 'day' ? "Today's Services" : listDateView === 'week' ? "This Week's Services" : "This Month's Services"}
                      </p>
                      <p className="text-2xl font-bold text-blue-600">
                        {expandedOccurrences.length}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
              
              <Card className="cursor-pointer hover:shadow-md transition-all active:scale-[0.98]" onClick={() => setActiveModal("completed")}>
                <CardContent className="p-4">
                  <div className="flex items-center space-x-2">
                    <Clock className="h-4 w-4 text-green-600" />
                    <div>
                      <p className="text-sm font-medium text-muted-foreground">Completed</p>
                      <p className="text-2xl font-bold text-green-600">
                        {expandedOccurrences.filter(({ service, occurrenceDate }) => getEffectiveStatus(service, occurrenceDate) === 'completed').length}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
              
              <Card className="cursor-pointer hover:shadow-md transition-all active:scale-[0.98]" onClick={() => setActiveModal("scheduled")}>
                <CardContent className="p-4">
                  <div className="flex items-center space-x-2">
                    <Calendar className="h-4 w-4 text-orange-600" />
                    <div>
                      <p className="text-sm font-medium text-muted-foreground">Scheduled</p>
                      <p className="text-2xl font-bold text-orange-600">
                        {expandedOccurrences.filter(({ service, occurrenceDate }) => getEffectiveStatus(service, occurrenceDate) === 'scheduled').length}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
              
              <Card className="cursor-pointer hover:shadow-md transition-all active:scale-[0.98]" onClick={() => setActiveModal("missed")}>
                <CardContent className="p-4">
                  <div className="flex items-center space-x-2">
                    <Clock className="h-4 w-4 text-red-600" />
                    <div>
                      <p className="text-sm font-medium text-muted-foreground">Missed</p>
                      <p className="text-2xl font-bold text-red-600">
                        {expandedOccurrences.filter(({ service, occurrenceDate }) => getEffectiveStatus(service, occurrenceDate) === 'missed').length}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="cursor-pointer hover:shadow-md transition-all active:scale-[0.98]" onClick={() => setActiveModal("contract-alerts")}>
                <CardContent className="p-4">
                  <div className="flex items-center space-x-2">
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    <div>
                      <p className="text-sm font-medium text-muted-foreground">Contract Alerts</p>
                      <p className="text-2xl font-bold text-amber-600">
                        {services.filter(s => s.type === 'service_contract' && s.contractLengthMonths && calculateDaysUntilExpiry(s) <= 90 && calculateDaysUntilExpiry(s) > 0).length}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Stat tile modal */}
            <Dialog open={activeModal !== null} onOpenChange={() => setActiveModal(null)}>
              <DialogContent className="max-w-3xl max-h-[80vh] flex flex-col">
                <DialogHeader>
                  <DialogTitle>
                    {activeModal === "all-services" && (listDateView === 'day' ? "Today's Services" : listDateView === 'week' ? "This Week's Services" : "This Month's Services")}
                    {activeModal === "completed" && "Completed Services"}
                    {activeModal === "scheduled" && "Scheduled Services"}
                    {activeModal === "missed" && "Missed Services"}
                    {activeModal === "contract-alerts" && "Contract Alerts"}
                  </DialogTitle>
                </DialogHeader>
                <div className="mt-2 overflow-y-auto flex-1">
                  {activeModal === "contract-alerts" ? (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Client</TableHead>
                          <TableHead>Contract Length</TableHead>
                          <TableHead>Expires In</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {services
                          .filter(s => s.type === 'service_contract' && s.contractLengthMonths && calculateDaysUntilExpiry(s) <= 90 && calculateDaysUntilExpiry(s) > 0)
                          .sort((a, b) => calculateDaysUntilExpiry(a) - calculateDaysUntilExpiry(b))
                          .map((service) => {
                            const daysLeft = calculateDaysUntilExpiry(service);
                            return (
                              <TableRow key={service.id} className="cursor-pointer hover:!bg-blue-50 dark:hover:!bg-blue-950 transition-colors" onClick={() => { setActiveModal(null); setEditingService(service); }}>
                                <TableCell className="font-medium">{service.client?.name || 'Unknown'}</TableCell>
                                <TableCell>{service.contractLengthMonths} months</TableCell>
                                <TableCell>{daysLeft} days</TableCell>
                                <TableCell>
                                  <Badge className={daysLeft <= 30 ? 'bg-red-100 border-red-400 text-red-800' : 'bg-amber-100 border-amber-400 text-amber-800'}>
                                    {daysLeft <= 30 ? 'Critical' : 'Warning'}
                                  </Badge>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        {services.filter(s => s.type === 'service_contract' && s.contractLengthMonths && calculateDaysUntilExpiry(s) <= 90 && calculateDaysUntilExpiry(s) > 0).length === 0 && (
                          <TableRow><TableCell colSpan={4} className="text-center py-6 text-muted-foreground">No contracts expiring soon</TableCell></TableRow>
                        )}
                      </TableBody>
                    </Table>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Client</TableHead>
                          <TableHead>Service Type</TableHead>
                          <TableHead>Date</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {expandedOccurrences
                          .filter(({ service, occurrenceDate }) => {
                            if (activeModal === "all-services") return true;
                            return getEffectiveStatus(service, occurrenceDate) === activeModal;
                          })
                          .map(({ service, occurrenceDate }) => (
                            <TableRow
                              key={`${service.id}-${occurrenceDate.toISOString()}`}
                              className="cursor-pointer hover:!bg-blue-50 dark:hover:!bg-blue-950 transition-colors"
                              onClick={() => { setActiveModal(null); setSelectedServiceDate(occurrenceDate); setEditingService(service); }}
                            >
                              <TableCell className="font-medium">{service.client?.name || 'Unknown'}</TableCell>
                              <TableCell className="capitalize">{service.type?.replace(/_/g, ' ')}</TableCell>
                              <TableCell>{format(occurrenceDate, 'dd MMM yyyy')}</TableCell>
                              <TableCell>
                                <Badge variant={getEffectiveStatus(service, occurrenceDate) === 'completed' ? 'default' : 'outline'}>
                                  {getEffectiveStatus(service, occurrenceDate)}
                                </Badge>
                              </TableCell>
                            </TableRow>
                          ))}
                        {expandedOccurrences.filter(({ service, occurrenceDate }) =>
                          activeModal === "all-services" || getEffectiveStatus(service, occurrenceDate) === activeModal
                        ).length === 0 && (
                          <TableRow><TableCell colSpan={4} className="text-center py-6 text-muted-foreground">No services found</TableCell></TableRow>
                        )}
                      </TableBody>
                    </Table>
                  )}
                </div>
              </DialogContent>
            </Dialog>

            {/* Services Grid */}
            {expandedOccurrences.length === 0 ? (
              <Card>
                <CardContent className="flex flex-col items-center justify-center py-12">
                  <div className="text-muted-foreground text-center">
                    <Calendar className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
                    <h3 className="text-lg font-medium mb-2">No services found</h3>
                    <p className="mb-4">
                      {searchQuery ? "Try adjusting your search criteria" : "Get started by scheduling your first service"}
                    </p>
                    <Button onClick={() => setIsCreateOpen(true)} data-testid="button-add-first-service">
                      <Plus className="h-4 w-4 mr-2" />
                      Schedule Service
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {expandedOccurrences.map(({ service, occurrenceDate }) => (
                  <Card
                    key={`${service.id}-${occurrenceDate.toISOString()}`}
                    className={`hover:shadow-md transition-shadow cursor-pointer hover:ring-2 hover:ring-blue-300 dark:hover:ring-blue-700 ${getStatusTileColor(getEffectiveStatus(service, occurrenceDate))}`}
                    data-testid={`card-service-${service.id}`}
                    onClick={() => {
                      setSelectedServiceDate(occurrenceDate);
                      setEditingService(service);
                    }}
                  >
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <div className="flex items-center flex-wrap gap-1.5 mb-2">
                            <CardTitle className="text-lg">{service.client?.name || 'Unknown Client'}</CardTitle>
                            {(service as any).isFollowUp && (
                              <Badge className="bg-purple-100 border-purple-400 text-purple-800 text-xs shrink-0">
                                <ArrowRightCircle className="h-3 w-3 mr-1" />
                                Follow-up
                              </Badge>
                            )}
                            {adjustedOccurrences.has(`${service.id}:${format(occurrenceDate, 'yyyy-MM-dd')}`) && (
                              <Badge className="bg-orange-100 border-orange-400 text-orange-800 text-xs shrink-0">
                                <AlertTriangle className="h-3 w-3 mr-1" />
                                Adjusted
                              </Badge>
                            )}
                            {followUpOccurrences.has(`${service.id}:${format(occurrenceDate, 'yyyy-MM-dd')}`) && (
                              <Badge className="bg-blue-100 border-blue-400 text-blue-800 text-xs shrink-0">
                                <ArrowRightCircle className="h-3 w-3 mr-1" />
                                Follow-up needed
                              </Badge>
                            )}
                            {(() => {
                              const cnt = followUpCounts.get(service.id);
                              if (!cnt) return null;
                              return (
                                <Badge className="bg-amber-100 border-amber-400 text-amber-800 text-xs shrink-0">
                                  <ArrowRightCircle className="h-3 w-3 mr-1" />
                                  {cnt} follow-up{cnt !== 1 ? 's' : ''}
                                </Badge>
                              );
                            })()}
                          </div>
                          <div className="flex items-center text-sm text-muted-foreground mb-1">
                            <MapPin className="h-3 w-3 mr-1" />
                            <span>{service.client?.addressText || service.client?.city || 'Location not specified'}</span>
                          </div>
                          <div className="grid grid-cols-[12px_96px_minmax(0,1fr)] items-center gap-x-1 text-sm text-muted-foreground">
                            <Calendar className="h-3 w-3" />
                            <span className="font-medium text-foreground/70 whitespace-nowrap">Scheduled:</span>
                            <span className="whitespace-nowrap">{format(occurrenceDate, 'dd MMM yyyy')}</span>
                          </div>
                          {getEffectiveStatus(service, occurrenceDate) === 'completed' && (() => {
                            const completedOn = getOccurrenceCompletedDate(service, occurrenceDate);
                            return completedOn ? (
                              <div className="grid grid-cols-[12px_96px_minmax(0,1fr)] items-center gap-x-1 text-sm text-green-600 mt-0.5">
                                <CheckCircle className="h-3 w-3" />
                                <span className="font-medium whitespace-nowrap">Completed:</span>
                                <span className="whitespace-nowrap">{completedOn.toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                              </div>
                            ) : null;
                          })()}
                        </div>
                        <div className="flex space-x-1">
                          {getEffectiveStatus(service, occurrenceDate) === 'completed' && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setViewingReport({
                                    serviceId: service.id,
                                    clientName: service.client?.name || 'Unknown Client',
                                    occurrenceDate: format(occurrenceDate, 'yyyy-MM-dd'),
                                  });
                                }}
                                title="View field report"
                                aria-label={`View report for ${service.client?.name || 'service'} on ${format(occurrenceDate, 'dd MMM yyyy')}`}
                                data-testid={`button-view-report-${service.id}-${format(occurrenceDate, 'yyyy-MM-dd')}`}
                              >
                                <FileText className="h-4 w-4" />
                              </Button>
                            )}
                          <Button
                            variant="ghost"
                            size="sm"
                            className={isServiceCompleted(service, occurrenceDate)
                              ? "text-green-600 hover:text-red-600 hover:bg-red-50"
                              : "text-black hover:text-gray-700 hover:bg-gray-100"}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isServiceCompleted(service, occurrenceDate)) {
                                if (confirm(`Unmark this service as completed for ${service.client?.name}? Consumable stock will be restored.`)) {
                                  const dateStr = occurrenceDate ? format(occurrenceDate, 'yyyy-MM-dd') : undefined;
                                  uncompleteServiceMutation.mutate({ serviceId: service.id, occurrenceDate: dateStr });
                                }
                              } else {
                                handleServiceComplete(service, occurrenceDate);
                              }
                            }}
                            disabled={completeServiceMutation.isPending || uncompleteServiceMutation.isPending}
                            title={isServiceCompleted(service, occurrenceDate) ? "Click to revert completion" : "Mark as complete"}
                            data-testid={`button-complete-${service.id}`}
                          >
                            <CheckCircle className="h-4 w-4" />
                          </Button>
                          <Button 
                            variant="ghost" 
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedServiceDate(null);
                              setEditingService(service);
                            }}
                            data-testid={`button-edit-${service.id}`}
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button 
                            variant="ghost" 
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(service);
                            }}
                            disabled={deleteServiceMutation.isPending}
                            data-testid={`button-delete-${service.id}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2 text-sm">
                        <div>
                          <span className="font-medium">Type:</span> {service.type?.replace('_', ' ') || 'Not specified'}
                        </div>
                        {service.team && (
                          <div className="flex items-center">
                            <User className="h-3 w-3 mr-1" />
                            <span className="font-medium">Team:</span> 
                            <span className="ml-1">{service.team.name}</span>
                          </div>
                        )}
                        <div>
                          <span className="font-medium">Priority:</span> {service.servicePriority || 'Routine'}
                        </div>
                        {service.serviceTag && (
                          <div className="flex items-center">
                            <Badge
                              className={
                                service.serviceTag === "Hygiene"
                                  ? "bg-blue-100 text-blue-800 border-blue-300"
                                  : service.serviceTag === "Pest Control"
                                  ? "bg-orange-100 text-orange-800 border-orange-300"
                                  : "bg-green-100 text-green-800 border-green-300"
                              }
                              variant="outline"
                            >
                              {service.serviceTag}
                            </Badge>
                          </div>
                        )}
                        {service.estimatedDuration && (
                          <div className="flex items-center">
                            <Clock className="h-3 w-3 mr-1" />
                            <span className="font-medium">Duration:</span> 
                            <span className="ml-1">{service.estimatedDuration} minutes</span>
                          </div>
                        )}
                        {service.contractLengthMonths && (
                          <div>
                            <span className="font-medium">Contract:</span> {service.contractLengthMonths} months
                          </div>
                        )}
                        {(service.recurrencePattern as any)?.interval && (
                          <div className="flex items-center">
                            <Repeat className="h-3 w-3 mr-1" />
                            <span className="font-medium">Frequency:</span>
                            <span className="ml-1">
                              {(() => {
                                const interval = (service.recurrencePattern as any).interval;
                                const labels: Record<string, string> = { '7d': 'Weekly', '14d': 'Bi-weekly', '30d': 'Monthly', '60d': 'Bi-monthly', '90d': 'Quarterly', '180d': 'Semi-annually' };
                                return labels[interval] || `Every ${interval}`;
                              })()}
                            </span>
                          </div>
                        )}
                        {(service as any).stockSummary?.equipmentNames?.length > 0 && (
                          <div className="flex items-start mt-1">
                            <Wrench className="h-3 w-3 mr-1 mt-0.5 shrink-0" />
                            <div>
                              <span className="font-medium">Equipment:</span>
                              <span className="ml-1 text-muted-foreground">
                                {(service as any).stockSummary.equipmentNames.slice(0, 3).join(', ')}
                                {(service as any).stockSummary.equipmentNames.length > 3 && ` +${(service as any).stockSummary.equipmentNames.length - 3} more`}
                              </span>
                            </div>
                          </div>
                        )}
                        {(service as any).stockSummary?.consumableNames?.length > 0 && (
                          <div className="flex items-start mt-1">
                            <Package className="h-3 w-3 mr-1 mt-0.5 shrink-0" />
                            <div>
                              <span className="font-medium">Consumables:</span>
                              <span className="ml-1 text-muted-foreground">
                                {(service as any).stockSummary.consumableNames.slice(0, 3).join(', ')}
                                {(service as any).stockSummary.consumableNames.length > 3 && ` +${(service as any).stockSummary.consumableNames.length - 3} more`}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
            {servicesResult && servicesResult.totalPages > 1 && (
              <div className="flex items-center justify-between border-t pt-4">
                <p className="text-sm text-muted-foreground">
                  Page {servicesResult.page} of {servicesResult.totalPages} · {servicesResult.total} services in this period
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setListPage(page => Math.max(1, page - 1))}
                    disabled={listPage <= 1 || isListLoading}
                    data-testid="button-previous-services-page"
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setListPage(page => Math.min(servicesResult.totalPages, page + 1))}
                    disabled={listPage >= servicesResult.totalPages || isListLoading}
                    data-testid="button-next-services-page"
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </TabsContent>

          {/* Calendar View Tab Content */}
          <TabsContent value="calendar" className="space-y-6">
            <ServiceCalendar
              services={calendarServices}
              onServiceClick={handleServiceClick}
              onServiceMove={handleServiceMove}
              onDateClick={handleDateClick}
              onComplete={(service, date) => handleServiceComplete(service, date)}
              adjustedOccurrences={adjustedOccurrences}
              followUpOccurrences={followUpOccurrences}
              followUpCounts={followUpCounts}
              onViewRangeChange={handleCalendarRangeChange}
            />
          </TabsContent>
        </Tabs>

        {/* Edit Service Dialog */}
        <Dialog open={!!editingService} onOpenChange={(open) => {
          if (!open) {
            setEditingService(null);
            setSelectedServiceDate(null);
          }
        }}>
          <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Edit Service</DialogTitle>
            </DialogHeader>
            {editingService && (
              <ServiceForm
                service={editingService}
                initialDate={selectedServiceDate}
                onSuccess={() => {
                  setEditingService(null);
                  setSelectedServiceDate(null);
                  setIsCreateOpen(false);
                }}
                onCancel={() => {
                  setEditingService(null);
                  setSelectedServiceDate(null);
                  setIsCreateOpen(false);
                }}
                onDelete={() => handleDelete(editingService)}
                onComplete={() => handleServiceComplete(editingService)}
                onCreateFollowUp={handleCreateFollowUp}
                onOpenService={(s) => {
                  setEditingService(null);
                  setTimeout(() => setEditingService(s as ServiceWithDetails), 50);
                }}
              />
            )}
          </DialogContent>
        </Dialog>

        <Dialog open={viewingReport !== null} onOpenChange={(open) => !open && setViewingReport(null)}>
          <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Field Report</DialogTitle>
            </DialogHeader>
            {viewingReport && (
              <FieldReportPanel
                serviceId={viewingReport.serviceId}
                occurrenceDate={viewingReport.occurrenceDate}
                defaultExpanded
                clientName={viewingReport.clientName}
              />
            )}
          </DialogContent>
        </Dialog>

        {/* Follow-up Visit Dialog */}
        <Dialog open={followUpDialog.open} onOpenChange={(open) => {
          if (!open) setFollowUpDialog({ open: false, parentService: null, parentConsumables: [] });
        }}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ArrowRightCircle className="h-5 w-5 text-purple-600" />
                Schedule Follow-up Visit
              </DialogTitle>
            </DialogHeader>
            {followUpDialog.parentService && (
              <FollowUpServiceDialog
                parentService={followUpDialog.parentService}
                parentConsumables={followUpDialog.parentConsumables}
                onSuccess={() => {
                  setFollowUpDialog({ open: false, parentService: null, parentConsumables: [] });
                }}
                onCancel={() => {
                  setFollowUpDialog({ open: false, parentService: null, parentConsumables: [] });
                }}
              />
            )}
          </DialogContent>
        </Dialog>

        {/* Recurring Service Move Dialog */}
        <RecurringServiceMoveDialog
          open={recurringMoveDialog.open}
          onOpenChange={(open) => 
            !open && setRecurringMoveDialog({ open: false, service: null, originalDate: null, newDate: null })
          }
          service={recurringMoveDialog.service}
          originalDate={recurringMoveDialog.originalDate}
          newDate={recurringMoveDialog.newDate}
          onMoveThisOnly={handleMoveThisOnly}
          onMoveAllFuture={handleMoveAllFuture}
        />

        {/* Service Completion Dialog */}
        <ServiceCompletionDialog
          open={completionDialog.open}
          onOpenChange={(open) => 
            !open && setCompletionDialog({ open: false, service: null, completionDate: undefined })
          }
          service={completionDialog.service}
          completionDate={completionDialog.completionDate}
          onComplete={() => {
            queryClient.invalidateQueries({ queryKey: ["/api/services"] });
            queryClient.invalidateQueries({ queryKey: ["/api/dashboard/metrics"] });
            setEditingService(null);
          }}
        />
      </div>
    </div>
  );
}