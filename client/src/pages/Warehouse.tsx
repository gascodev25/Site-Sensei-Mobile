import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { Package, AlertTriangle, TrendingUp, Download, RotateCcw, CalendarIcon } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { format, addDays } from "date-fns";
import { cn } from "@/lib/utils";
import Header from "@/components/Layout/Header";
import * as XLSX from "xlsx";

export default function Warehouse() {
  const { toast } = useToast();
  const [activeModal, setActiveModal] = useState<string | null>(null);
  const [forecastStartDate, setForecastStartDate] = useState<Date>(new Date());
  const [forecastView, setForecastView] = useState<'monthly' | 'weekly' | 'daily'>('weekly');
  const [selectedTeamId, setSelectedTeamId] = useState<number | null>(null);

  // Fetch equipment inventory summary with stock calculations
  const { data: equipmentInventory, isLoading: isLoadingEquipmentInventory } = useQuery<{
    id: number;
    name: string;
    stockCode: string;
    currentStock: number;
    minStockLevel: number;
    inFieldCount: number;
    inWarehouseCount: number;
    price: string | null;
  }[]>({
    queryKey: ['/api/warehouse/equipment-inventory'],
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 30_000,
  });

  // Fetch all equipment items with client info
  const { data: equipmentItems, isLoading: isLoadingEquipmentItems } = useQuery<any[]>({
    queryKey: ['/api/equipment', { withClientInfo: true }],
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 30_000,
    queryFn: async () => {
      const response = await fetch('/api/equipment?withClientInfo=true');
      if (!response.ok) throw new Error('Failed to fetch equipment');
      return response.json();
    },
  });

  // Fetch consumables
  const { data: consumables, isLoading: isLoadingConsumables } = useQuery<any[]>({
    queryKey: ['/api/warehouse/consumables'],
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 30_000,
  });

  // Fetch service teams for filter
  const { data: serviceTeams } = useQuery<any[]>({
    queryKey: ['/api/service-teams'],
  });

  // Fetch weekly forecast with selected start date and team filter
  const { data: weeklyForecast, isLoading: isLoadingForecast } = useQuery<any[]>({
    queryKey: ['/api/warehouse/weekly-forecast', forecastStartDate.toISOString().split('T')[0], selectedTeamId],
    queryFn: async () => {
      const params = new URLSearchParams({
        startDate: forecastStartDate.toISOString().split('T')[0]
      });
      if (selectedTeamId) {
        params.append('teamId', selectedTeamId.toString());
      }
      const response = await fetch(`/api/warehouse/weekly-forecast?${params}`);
      if (!response.ok) throw new Error('Failed to fetch forecast');
      return response.json();
    },
    enabled: forecastView === 'weekly',
  });

  // Fetch daily forecast with selected start date and team filter
  const { data: dailyForecast, isLoading: isLoadingDailyForecast } = useQuery<any[]>({
    queryKey: ['/api/warehouse/daily-forecast', forecastStartDate.toISOString().split('T')[0], selectedTeamId],
    queryFn: async () => {
      const params = new URLSearchParams({
        startDate: forecastStartDate.toISOString().split('T')[0]
      });
      if (selectedTeamId) {
        params.append('teamId', selectedTeamId.toString());
      }
      const response = await fetch(`/api/warehouse/daily-forecast?${params}`);
      if (!response.ok) throw new Error('Failed to fetch daily forecast');
      return response.json();
    },
    enabled: forecastView === 'daily' || forecastView === 'monthly',
  });

  // Return stock mutation
  const returnStockMutation = useMutation({
    mutationFn: async (id: number) => {
      return await apiRequest(`/api/warehouse/return-stock/${id}`, 'POST');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/warehouse/equipment-inventory'] });
      queryClient.invalidateQueries({ queryKey: ['/api/warehouse/consumables'] });
      queryClient.invalidateQueries({ queryKey: ['/api/warehouse/weekly-forecast'] });
      toast({
        title: "Stock returned",
        description: "Stock item has been marked as returned",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to return stock item",
        variant: "destructive",
      });
    },
  });

  // Calculate totals for equipment using stock-level calculations
  const equipmentTotals = {
    total: equipmentInventory?.reduce((sum, item) => sum + item.currentStock, 0) || 0,
    inWarehouse: equipmentInventory?.reduce((sum, item) => sum + item.inWarehouseCount, 0) || 0,
    inField: equipmentInventory?.reduce((sum, item) => sum + item.inFieldCount, 0) || 0,
  };

  // Calculate low stock items
  const lowStockItems = consumables?.filter(c => (c.currentStock || 0) < (c.minStockLevel || 0)) || [];

  const monthlyForecast = (dailyForecast || []).reduce((totals: any[], day: any) => {
    day.consumables.forEach((item: any) => {
      const existing = totals.find((total) => total.id === item.id);
      if (existing) {
        existing.requiredQuantity += item.requiredQuantity;
        existing.deficit = Math.max(0, existing.requiredQuantity - existing.currentStock);
      } else {
        totals.push({
          id: item.id,
          name: item.name,
          stockCode: item.stockCode,
          requiredQuantity: item.requiredQuantity,
          currentStock: item.currentStock,
          deficit: item.deficit,
        });
      }
    });
    return totals;
  }, []);

  // Export functions
  const exportToCSV = (data: any[], filename: string) => {
    if (!data || data.length === 0) return;

    const headers = Object.keys(data[0]).join(',');
    const rows = data.map(item => Object.values(item).map(value => {
      const cell = String(value ?? '');
      return /[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
    }).join(','));
    const csv = [headers, ...rows].join('\n');

    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    window.URL.revokeObjectURL(url);
  };

  const exportToExcel = (data: any[], filename: string) => {
    if (!data || data.length === 0) return;

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Report');
    XLSX.writeFile(workbook, filename);
  };

  return (
    <>
      <Header />
      <div className="p-6 space-y-6">
        <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">Warehouse Stock Control</h1>
          <p className="text-muted-foreground">Track equipment, consumables, and forecast stock requirements</p>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card data-testid="card-equipment-total" className="cursor-pointer hover:shadow-md transition-all active:scale-[0.98]" onClick={() => setActiveModal("total-equipment")}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Equipment</CardTitle>
            <Package className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-equipment-total">{equipmentTotals.total}</div>
          </CardContent>
        </Card>

        <Card data-testid="card-equipment-warehouse" className="cursor-pointer hover:shadow-md transition-all active:scale-[0.98]" onClick={() => setActiveModal("in-warehouse")}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">In Warehouse</CardTitle>
            <Package className="h-4 w-4 text-green-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-equipment-warehouse">{equipmentTotals.inWarehouse}</div>
          </CardContent>
        </Card>

        <Card data-testid="card-equipment-field" className="cursor-pointer hover:shadow-md transition-all active:scale-[0.98]" onClick={() => setActiveModal("in-field")}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">In Field</CardTitle>
            <Package className="h-4 w-4 text-blue-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-equipment-field">{equipmentTotals.inField}</div>
          </CardContent>
        </Card>

        <Card data-testid="card-low-stock" className="cursor-pointer hover:shadow-md transition-all active:scale-[0.98]" onClick={() => setActiveModal("low-stock")}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Low Stock Items</CardTitle>
            <AlertTriangle className="h-4 w-4 text-amber-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-amber-600" data-testid="text-low-stock">{lowStockItems.length}</div>
          </CardContent>
        </Card>
      </div>

      {/* Stat tile modal */}
      <Dialog open={activeModal !== null} onOpenChange={() => setActiveModal(null)}>
        <DialogContent className="max-w-3xl max-h-[80vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>
              {activeModal === "total-equipment" && "All Equipment"}
              {activeModal === "in-warehouse" && "Equipment In Warehouse"}
              {activeModal === "in-field" && "Equipment In Field"}
              {activeModal === "low-stock" && "Low Stock Items"}
            </DialogTitle>
          </DialogHeader>
          <div className="mt-2 overflow-y-auto flex-1">
            {(activeModal === "total-equipment" || activeModal === "in-warehouse" || activeModal === "in-field") && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Stock Code</TableHead>
                    <TableHead>Total</TableHead>
                    <TableHead>In Warehouse</TableHead>
                    <TableHead>In Field</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(equipmentInventory ?? [])
                    .filter(e => {
                      if (activeModal === "in-warehouse") return e.inWarehouseCount > 0;
                      if (activeModal === "in-field") return e.inFieldCount > 0;
                      return true;
                    })
                    .map((e) => (
                      <TableRow key={e.id} className="hover:!bg-blue-50 dark:hover:!bg-blue-950 transition-colors">
                        <TableCell className="font-medium">{e.name}</TableCell>
                        <TableCell>{e.stockCode}</TableCell>
                        <TableCell>{e.currentStock}</TableCell>
                        <TableCell>{e.inWarehouseCount}</TableCell>
                        <TableCell>{e.inFieldCount}</TableCell>
                      </TableRow>
                    ))}
                  {(equipmentInventory ?? []).filter(e => {
                    if (activeModal === "in-warehouse") return e.inWarehouseCount > 0;
                    if (activeModal === "in-field") return e.inFieldCount > 0;
                    return true;
                  }).length === 0 && (
                    <TableRow><TableCell colSpan={5} className="text-center py-6 text-muted-foreground">No equipment found</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            )}
            {activeModal === "low-stock" && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Stock Code</TableHead>
                    <TableHead>Current Stock</TableHead>
                    <TableHead>Min Level</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lowStockItems.map((c: any) => (
                    <TableRow key={c.id} className="hover:!bg-amber-50 dark:hover:!bg-amber-950 transition-colors">
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell>{c.stockCode}</TableCell>
                      <TableCell className="text-amber-600 font-bold">{c.currentStock ?? '-'}</TableCell>
                      <TableCell>{c.minStockLevel ?? '-'}</TableCell>
                    </TableRow>
                  ))}
                  {lowStockItems.length === 0 && (
                    <TableRow><TableCell colSpan={4} className="text-center py-6 text-muted-foreground">No low stock items</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Tabs */}
      <Tabs defaultValue="equipment" className="space-y-4">
        <TabsList>
          <TabsTrigger value="equipment" data-testid="tab-equipment">Equipment</TabsTrigger>
          <TabsTrigger value="consumables" data-testid="tab-consumables">Consumables</TabsTrigger>
          <TabsTrigger value="forecast" data-testid="tab-forecast">Weekly Forecast</TabsTrigger>
          <TabsTrigger value="reports" data-testid="tab-reports">Reports</TabsTrigger>
        </TabsList>

        {/* Equipment Tab */}
        <TabsContent value="equipment" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Equipment Inventory</CardTitle>
              <CardDescription>Stock levels grouped by equipment type</CardDescription>
            </CardHeader>
            <CardContent>
              {isLoadingEquipmentInventory ? (
                <div className="text-center py-8">Loading equipment inventory...</div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Stock Code</TableHead>
                      <TableHead>Total Stock</TableHead>
                      <TableHead>In Field</TableHead>
                      <TableHead>In Warehouse</TableHead>
                      <TableHead>Min Level</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Unit Price (R)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {equipmentInventory?.map((item) => {
                      const isLow = item.inWarehouseCount < item.minStockLevel;
                      return (
                        <TableRow key={item.id} data-testid={`row-equipment-${item.id}`}>
                          <TableCell className="font-medium">{item.name}</TableCell>
                          <TableCell>{item.stockCode}</TableCell>
                          <TableCell data-testid={`text-total-stock-${item.id}`}>{item.currentStock}</TableCell>
                          <TableCell data-testid={`text-in-field-${item.id}`}>{item.inFieldCount}</TableCell>
                          <TableCell data-testid={`text-in-warehouse-${item.id}`} className="font-semibold">
                            {item.inWarehouseCount}
                          </TableCell>
                          <TableCell>{item.minStockLevel}</TableCell>
                          <TableCell>
                            {isLow ? (
                              <Badge variant="destructive" data-testid={`badge-low-${item.id}`}>
                                <AlertTriangle className="h-3 w-3 mr-1" />
                                Low Stock
                              </Badge>
                            ) : (
                              <Badge variant="secondary" data-testid={`badge-ok-${item.id}`}>OK</Badge>
                            )}
                          </TableCell>
                          <TableCell>R {parseFloat(item.price || '0').toFixed(2)}</TableCell>
                        </TableRow>
                      );
                    })}
                    {equipmentInventory?.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center text-muted-foreground py-8">
                          No equipment inventory found
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          </TabsContent>

        {/* Consumables Tab */}
        <TabsContent value="consumables" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Consumables Stock Levels</CardTitle>
              <CardDescription>Monitor current stock and minimum levels</CardDescription>
            </CardHeader>
            <CardContent>
              {isLoadingConsumables ? (
                <div className="text-center py-8">Loading consumables...</div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Stock Code</TableHead>
                      <TableHead>Current Stock</TableHead>
                      <TableHead>Min Level</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Price (R)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {consumables?.map((consumable) => {
                      const isLow = (consumable.currentStock || 0) < (consumable.minStockLevel || 0);
                      return (
                        <TableRow key={consumable.id} data-testid={`row-consumable-${consumable.id}`}>
                          <TableCell className="font-medium">{consumable.name}</TableCell>
                          <TableCell>{consumable.stockCode}</TableCell>
                          <TableCell data-testid={`text-stock-${consumable.id}`}>{consumable.currentStock || 0}</TableCell>
                          <TableCell>{consumable.minStockLevel || 0}</TableCell>
                          <TableCell>
                            {isLow ? (
                              <Badge variant="destructive" data-testid={`badge-low-${consumable.id}`}>
                                <AlertTriangle className="h-3 w-3 mr-1" />
                                Low Stock
                              </Badge>
                            ) : (
                              <Badge variant="secondary" data-testid={`badge-ok-${consumable.id}`}>OK</Badge>
                            )}
                          </TableCell>
                          <TableCell>R {parseFloat(consumable.price || '0').toFixed(2)}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Weekly Forecast Tab */}
        <TabsContent value="forecast" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>
                    {forecastView === 'monthly' ? 'Monthly Stock Forecast' : '4-Week Stock Forecast'}
                  </CardTitle>
                  <CardDescription>Consumables required for upcoming scheduled services</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex border rounded-md">
                    <Button
                      variant={forecastView === 'monthly' ? 'default' : 'ghost'}
                      size="sm"
                      onClick={() => setForecastView('monthly')}
                      className="rounded-r-none"
                    >
                      Monthly
                    </Button>
                    <Button
                      variant={forecastView === 'weekly' ? 'default' : 'ghost'}
                      size="sm"
                      onClick={() => setForecastView('weekly')}
                      className="rounded-none"
                    >
                      Weekly
                    </Button>
                    <Button
                      variant={forecastView === 'daily' ? 'default' : 'ghost'}
                      size="sm"
                      onClick={() => setForecastView('daily')}
                      className="rounded-l-none"
                    >
                      Daily
                    </Button>
                  </div>
                  <select
                    value={selectedTeamId || ''}
                    onChange={(e) => setSelectedTeamId(e.target.value ? parseInt(e.target.value) : null)}
                    className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="">All Teams</option>
                    {serviceTeams?.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        className={cn(
                          "w-[240px] justify-start text-left font-normal",
                          !forecastStartDate && "text-muted-foreground"
                        )}
                      >
                        <CalendarIcon className="mr-2 h-4 w-4" />
                        {forecastStartDate ? format(forecastStartDate, "PPP") : <span>Pick a date</span>}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="end">
                      <Calendar
                        mode="single"
                        selected={forecastStartDate}
                        onSelect={(date) => date && setForecastStartDate(date)}
                        initialFocus
                        weekStartsOn={1}
                      />
                    </PopoverContent>
                  </Popover>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {(forecastView === 'weekly' && isLoadingForecast) || ((forecastView === 'daily' || forecastView === 'monthly') && isLoadingDailyForecast) ? (
                <div className="text-center py-8">Loading forecast...</div>
              ) : forecastView === 'monthly' ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-semibold">
                      Next 28 Days ({forecastStartDate.toISOString().split('T')[0]} to {format(addDays(forecastStartDate, 27), 'yyyy-MM-dd')})
                    </h3>
                    <Badge variant="outline">
                      {monthlyForecast.length} items needed
                    </Badge>
                  </div>

                  {monthlyForecast.length > 0 ? (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Consumable</TableHead>
                          <TableHead>Stock Code</TableHead>
                          <TableHead>Required</TableHead>
                          <TableHead>Current Stock</TableHead>
                          <TableHead>Deficit</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {monthlyForecast.map((item: any) => (
                          <TableRow key={item.id} data-testid={`monthly-forecast-item-${item.id}`}>
                            <TableCell className="font-medium">{item.name}</TableCell>
                            <TableCell>{item.stockCode}</TableCell>
                            <TableCell>{item.requiredQuantity}</TableCell>
                            <TableCell>{item.currentStock}</TableCell>
                            <TableCell>
                              {item.deficit > 0 ? (
                                <Badge variant="destructive">{item.deficit} short</Badge>
                              ) : (
                                <Badge variant="secondary">OK</Badge>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  ) : (
                    <p className="text-sm text-muted-foreground">No services scheduled for this month</p>
                  )}
                </div>
              ) : forecastView === 'weekly' ? (
                weeklyForecast && weeklyForecast.length > 0 ? (
                  weeklyForecast.map((week) => (
                    <div key={week.week} className="space-y-2" data-testid={`forecast-${week.week}`}>
                      <div className="flex items-center justify-between">
                        <h3 className="text-lg font-semibold">
                          {week.week} ({week.weekStart} to {week.weekEnd})
                        </h3>
                        <Badge variant="outline">
                          {week.consumables.length} items needed
                        </Badge>
                      </div>

                      {week.consumables.length > 0 ? (
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Consumable</TableHead>
                              <TableHead>Stock Code</TableHead>
                              <TableHead>Required</TableHead>
                              <TableHead>Current Stock</TableHead>
                              <TableHead>Deficit</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {week.consumables.map((item: any) => (
                              <TableRow key={item.id} data-testid={`forecast-item-${week.week}-${item.id}`}>
                                <TableCell className="font-medium">{item.name}</TableCell>
                                <TableCell>{item.stockCode}</TableCell>
                                <TableCell data-testid={`text-required-${week.week}-${item.id}`}>{item.requiredQuantity}</TableCell>
                                <TableCell>{item.currentStock}</TableCell>
                                <TableCell>
                                  {item.deficit > 0 ? (
                                    <Badge variant="destructive">{item.deficit} short</Badge>
                                  ) : (
                                    <Badge variant="secondary">OK</Badge>
                                  )}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      ) : (
                        <p className="text-sm text-muted-foreground">No services scheduled for this week</p>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="text-center py-8 text-muted-foreground">No forecast data available</div>
                )
              ) : (
                dailyForecast && dailyForecast.length > 0 ? (
                  dailyForecast.map((day: any, index: number) => (
                    <div key={day.date} className="space-y-2" data-testid={`forecast-day-${index}`}>
                      <div className="flex items-center justify-between">
                        <h3 className="text-lg font-semibold">
                          {format(new Date(day.date), 'EEE, MMM d')} <span className="text-sm text-muted-foreground">({day.dayOfWeek})</span>
                        </h3>
                        <Badge variant="outline">
                          {day.consumables.length} items needed
                        </Badge>
                      </div>

                      {day.consumables.length > 0 ? (
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Consumable</TableHead>
                              <TableHead>Stock Code</TableHead>
                              <TableHead>Required</TableHead>
                              <TableHead>Current Stock</TableHead>
                              <TableHead>Deficit</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {day.consumables.map((item: any) => (
                              <TableRow key={item.id}>
                                <TableCell className="font-medium">{item.name}</TableCell>
                                <TableCell>{item.stockCode}</TableCell>
                                <TableCell>{item.requiredQuantity}</TableCell>
                                <TableCell>{item.currentStock}</TableCell>
                                <TableCell>
                                  {item.deficit > 0 ? (
                                    <Badge variant="destructive">{item.deficit} short</Badge>
                                  ) : (
                                    <Badge variant="secondary">OK</Badge>
                                  )}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      ) : (
                        <p className="text-sm text-muted-foreground">No services scheduled for this day</p>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="text-center py-8 text-muted-foreground">No forecast data available</div>
                )
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Reports Tab */}
        <TabsContent value="reports" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Export Reports</CardTitle>
              <CardDescription>Download warehouse data for reporting</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-3">
                <Button
                  onClick={() => {
                    const data = consumables?.map(c => ({
                      name: c.name,
                      stockCode: c.stockCode,
                      currentStock: c.currentStock || 0,
                      minStockLevel: c.minStockLevel || 0,
                      price: c.price || 0,
                    }));
                    exportToCSV(data || [], 'warehouse_stock.csv');
                  }}
                  variant="outline"
                  className="w-full"
                  data-testid="button-export-stock"
                >
                  <Download className="h-4 w-4 mr-2" />
                  Export Warehouse Stock
                </Button>

                <Button
                  onClick={() => {
                    const data = consumables?.map(c => ({
                      name: c.name,
                      stockCode: c.stockCode,
                      currentStock: c.currentStock || 0,
                      minStockLevel: c.minStockLevel || 0,
                      price: c.price || 0,
                    }));
                    exportToExcel(data || [], 'warehouse_stock.xlsx');
                  }}
                  variant="outline"
                  className="w-full"
                  data-testid="button-export-stock-excel"
                >
                  <Download className="h-4 w-4 mr-2" />
                  Export Warehouse Stock Excel
                </Button>

                <Button
                  onClick={() => {
                    const data = weeklyForecast?.flatMap(week => 
                      week.consumables.map((c: any) => ({
                        week: week.week,
                        weekStart: week.weekStart,
                        consumable: c.name,
                        stockCode: c.stockCode,
                        required: c.requiredQuantity,
                        currentStock: c.currentStock,
                        deficit: c.deficit,
                      }))
                    );
                    exportToCSV(data || [], 'consumables_forecast.csv');
                  }}
                  variant="outline"
                  className="w-full"
                  data-testid="button-export-forecast"
                >
                  <TrendingUp className="h-4 w-4 mr-2" />
                  Export Forecast
                </Button>

                <Button
                  onClick={() => {
                    const data = weeklyForecast?.flatMap(week => 
                      week.consumables.map((c: any) => ({
                        week: week.week,
                        weekStart: week.weekStart,
                        consumable: c.name,
                        stockCode: c.stockCode,
                        required: c.requiredQuantity,
                        currentStock: c.currentStock,
                        deficit: c.deficit,
                      }))
                    );
                    exportToExcel(data || [], 'consumables_forecast.xlsx');
                  }}
                  variant="outline"
                  className="w-full"
                  data-testid="button-export-forecast-excel"
                >
                  <TrendingUp className="h-4 w-4 mr-2" />
                  Export Forecast Excel
                </Button>

                <Button
                  onClick={() => {
                    const data = lowStockItems?.map(c => ({
                      name: c.name,
                      stockCode: c.stockCode,
                      currentStock: c.currentStock || 0,
                      minStockLevel: c.minStockLevel || 0,
                      shortage: (c.minStockLevel || 0) - (c.currentStock || 0),
                    }));
                    exportToCSV(data || [], 'low_stock_items.csv');
                  }}
                  variant="outline"
                  className="w-full"
                  data-testid="button-export-low-stock"
                >
                  <AlertTriangle className="h-4 w-4 mr-2" />
                  Export Low Stock
                </Button>

                <Button
                  onClick={() => {
                    const data = lowStockItems?.map(c => ({
                      name: c.name,
                      stockCode: c.stockCode,
                      currentStock: c.currentStock || 0,
                      minStockLevel: c.minStockLevel || 0,
                      shortage: (c.minStockLevel || 0) - (c.currentStock || 0),
                    }));
                    exportToExcel(data || [], 'low_stock_items.xlsx');
                  }}
                  variant="outline"
                  className="w-full"
                  data-testid="button-export-low-stock-excel"
                >
                  <AlertTriangle className="h-4 w-4 mr-2" />
                  Export Low Stock Excel
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
      </div>
    </>
  );
}