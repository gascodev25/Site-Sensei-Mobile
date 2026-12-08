import type { Express, Request, Response } from "express";
import { createServer, type Server } from "http";
import { storage, type IStorage } from "./storage";
import { setupAuth, isAuthenticated } from "./replitAuth";
import { setupLocalAuth, hashPassword } from "./localAuth";
import { 
  insertClientSchema, 
  insertEquipmentSchema, 
  insertConsumableSchema, 
  insertServiceSchema, 
  insertTeamMemberSchema, 
  insertServiceTeamSchema,
  insertEquipmentTemplateSchema,
  insertTemplateConsumableSchema,
  serviceCompletionSchema,
  insertUserSchema,
  insertFieldReportSchema,
  fieldReportEmailResendSchema,
} from "@shared/schema";
import { generateOccurrences } from "@shared/recurrence";
import { applyCompletionInventory, CompletionInventoryError } from "./completionInventory";
import { z } from "zod";
import { requireRole } from "./permissions";
import {
  syncServiceToCalendar,
  syncAllServicesToCalendar,
  removeServiceFromCalendar,
  isFullSyncInProgress,
  isGoogleCalendarConfigured,
  getUpcomingOccurrenceDates,
} from "./googleCalendar";
import {
  processPendingFieldReportEmails,
  queueFieldReportEmail,
  refreshClientReportEmailDeliveries,
  resendFieldReportEmail,
  startFieldReportEmailWorker,
  isValidClientEmail,
} from "./fieldReportEmailWorker";

type ServicesListStorage = Pick<
  IStorage,
  "getServicesPage" | "searchServices" | "getServicesByStatus" | "getServicesForDate" | "getServices"
>;

export function createServicesListHandler(
  serviceStorage: ServicesListStorage = storage,
) {
  return async (req: Request, res: Response) => {
    try {
      const { status, date, search } = req.query;

      // The paginated form is used by the Services page. Keep the legacy
      // array response below for dashboard and other existing consumers.
      const isPaginated = req.query.page !== undefined || req.query.pageSize !== undefined;
      if (isPaginated) {
        const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
        const requestedPageSize = Number.parseInt(String(req.query.pageSize || '24'), 10) || 24;
        const pageSize = Math.min(100, Math.max(1, requestedPageSize));
        const teamIdParam = req.query.teamId;
        const teamId = teamIdParam && typeof teamIdParam === 'string' && teamIdParam !== 'all'
          ? Number.parseInt(teamIdParam, 10)
          : undefined;
        if (teamId !== undefined && (!Number.isInteger(teamId) || teamId <= 0)) {
          return res.status(400).json({ message: "Invalid team ID" });
        }

        const parseDate = (value: unknown) => {
          if (typeof value !== 'string' || !value) return undefined;
          const parsed = new Date(value);
          return Number.isNaN(parsed.getTime()) ? null : parsed;
        };
        const startDate = parseDate(req.query.startDate);
        const endDate = parseDate(req.query.endDate);
        if (startDate === null || endDate === null) {
          return res.status(400).json({ message: "Invalid service date range" });
        }

        const result = await serviceStorage.getServicesPage({
          page,
          pageSize,
          search: typeof search === 'string' ? search : undefined,
          status: typeof status === 'string' && status !== 'all' ? status : undefined,
          teamId,
          tag: typeof req.query.tag === 'string' && req.query.tag !== 'all' ? req.query.tag : undefined,
          startDate,
          endDate,
          followUpOnly: req.query.followUpOnly === 'true',
          includeStockSummary: req.query.includeStockSummary !== 'false',
        });

        return res.json(result);
      }

      let services;

      if (search && typeof search === 'string') {
        services = await serviceStorage.searchServices(search);
      } else if (status && typeof status === 'string') {
        services = await serviceStorage.getServicesByStatus(status);
      } else if (date && typeof date === 'string') {
        services = await serviceStorage.getServicesForDate(new Date(date));
      } else {
        services = await serviceStorage.getServices();
      }

      res.json(services);
    } catch (error) {
      console.error("Error fetching services:", error);
      res.status(500).json({ message: "Failed to fetch services" });
    }
  };
}

export async function registerRoutes(app: Express): Promise<Server> {
  // Auth middleware
  await setupAuth(app);
  await setupLocalAuth();
  startFieldReportEmailWorker(storage);

  // Startup reconciliation: ensure every field report has its completion date
  // reflected in the parent service's completedDates array.
  // This heals any services where the field report was created but the
  // completedDates update failed (e.g. mobile retry edge case).
  (async () => {
    try {
      const allServices = await storage.getServices();
      const serviceIds = allServices.map(s => s.id);
      if (serviceIds.length === 0) return;

      const flags = await storage.getFieldReportOccurrenceFlags(serviceIds);
      if (flags.length === 0) return;

      const serviceMap = new Map(allServices.map(s => [s.id, s]));

      for (const flag of flags) {
        const svc = serviceMap.get(flag.serviceId);
        if (!svc) continue;

        const isRecurring =
          svc.recurrencePattern &&
          typeof svc.recurrencePattern === 'object' &&
          'interval' in (svc.recurrencePattern as object);

        if (!isRecurring) continue;

        const completedDates = (svc.completedDates as string[]) || [];
        const normalizedDate = flag.completionDate.substring(0, 10);
        const alreadyRecorded = completedDates.some(d => d.substring(0, 10) === normalizedDate);

        if (!alreadyRecorded) {
          console.log(`[reconcile] Service ${svc.id} missing completedDate ${normalizedDate} — healing from field report.`);
          await storage.updateService(svc.id, {
            completedDates: [...completedDates, normalizedDate],
          });
          // Update local map so subsequent flags for the same service are consistent
          svc.completedDates = [...completedDates, normalizedDate];
        }
      }
    } catch (err) {
      console.error('[reconcile] Field report reconciliation failed:', err);
    }
  })();

  // Bootstrap superuser endpoint (can be called multiple times to ensure Gavin's account)
  app.post('/api/auth/bootstrap', async (req, res) => {
    try {
      const email = "gavin@gasco.digital";
      
      // Check if Gavin already exists
      const existingUser = await storage.getUserByEmail(email);
      
      if (existingUser) {
        // Update existing user to ensure superuser role and correct password
        const passwordHash = await hashPassword("ChangeMe123!");
        await storage.updateUser(existingUser.id, {
          firstName: "Gavin",
          lastName: "Green",
          roles: "superuser",
          passwordHash,
        });
        
        return res.status(200).json({ 
          message: "Superuser account updated successfully",
          email: email,
          temporaryPassword: "ChangeMe123!"
        });
      }

      // Create new superuser account
      const passwordHash = await hashPassword("ChangeMe123!");
      const superuser = await storage.createPasswordUser({
        email: email,
        passwordHash,
        firstName: "Gavin",
        lastName: "Green",
        roles: "superuser",
      });

      res.status(201).json({ 
        message: "Superuser account created successfully",
        email: superuser.email,
        temporaryPassword: "ChangeMe123!"
      });
    } catch (error) {
      console.error("Error bootstrapping superuser:", error);
      res.status(500).json({ message: "Failed to bootstrap system" });
    }
  });

  // Auth routes
  app.get('/api/auth/user', isAuthenticated, async (req: any, res) => {
    try {
      const user = req.user as any;
      // For local auth users, req.user is already the User object
      // For OAuth users, we need to get it from claims
      if (user.claims) {
        const userId = user.claims.sub;
        const dbUser = await storage.getUser(userId);
        res.json(dbUser);
      } else {
        // Local auth user
        res.json({
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          roles: user.roles,
          linkedTeamId: user.linkedTeamId ?? null,
        });
      }
    } catch (error) {
      console.error("Error fetching user:", error);
      res.status(500).json({ message: "Failed to fetch user" });
    }
  });

  // Helper to get user with roles from database
  const getUserWithRoles = async (req: any) => {
    const currentUser = req.user as any;
    if (currentUser.claims) {
      // OAuth user - fetch from database to get roles
      const dbUser = await storage.getUser(currentUser.claims.sub);
      return dbUser;
    }
    // Local user - already has all data
    return currentUser;
  };

  // Helper to get client name and team name for calendar sync
  const getCalendarContext = async (service: { clientId: number; teamId?: number | null }) => {
    const [client, teams] = await Promise.all([
      storage.getClient(service.clientId),
      storage.getServiceTeams(),
    ]);
    const team = teams.find(t => t.id === service.teamId);
    return {
      clientName: client?.name || `Client ${service.clientId}`,
      teamName: team?.name || 'Unassigned',
    };
  };

  // Fire-and-forget Google Calendar sync (never throws — failures are logged only)
  // Slots are assigned per day: events stack contiguously from 08:00 in 15-min
  // blocks, sorted A–Z by client. Affected days are re-packed automatically.
  const fireCalendarSync = (serviceId: number, service: any, clientName: string, teamName: string) => {
    if (!isGoogleCalendarConfigured()) return;
    syncServiceToCalendar(service, clientName, teamName, storage).catch(() => {});
  };

  const fireCalendarRemove = (serviceId: number) => {
    if (!isGoogleCalendarConfigured()) return;
    removeServiceFromCalendar(serviceId, storage).catch(() => {});
  };

  // User Management routes (superuser and manager only)
  app.get('/api/users', isAuthenticated, async (req, res) => {
    try {
      const user = await getUserWithRoles(req);
      const userRoles = user?.roles || 'user';

      // Only superuser and manager can list users
      if (!userRoles.includes('superuser') && !userRoles.includes('manager')) {
        return res.status(403).json({ message: "Insufficient permissions" });
      }

      const users = await storage.getAllUsers();
      // Don't send password hashes to frontend
      const sanitizedUsers = users.map(u => ({
        id: u.id,
        email: u.email,
        firstName: u.firstName,
        lastName: u.lastName,
        roles: u.roles,
        receiveServiceReportCopies: u.receiveServiceReportCopies,
        createdAt: u.createdAt,
      }));
      res.json(sanitizedUsers);
    } catch (error) {
      console.error("Error fetching users:", error);
      res.status(500).json({ message: "Failed to fetch users" });
    }
  });

  app.post('/api/users', isAuthenticated, async (req, res) => {
    try {
      const user = await getUserWithRoles(req);
      const userRoles = user?.roles || 'user';

      // Only superuser and manager can create users
      if (!userRoles.includes('superuser') && !userRoles.includes('manager')) {
        return res.status(403).json({ message: "Insufficient permissions" });
      }

      const userData = insertUserSchema.parse(req.body);

      if (!userData.password) {
        return res.status(400).json({ message: "Password is required" });
      }

      // Hash the password
      const passwordHash = await hashPassword(userData.password);

      const newUser = await storage.createPasswordUser({
        email: userData.email,
        passwordHash,
        firstName: userData.firstName || '',
        lastName: userData.lastName || '',
        roles: userData.roles || 'user',
        receiveServiceReportCopies: userData.receiveServiceReportCopies ?? false,
      });

      res.status(201).json({
        id: newUser.id,
        email: newUser.email,
        firstName: newUser.firstName,
        lastName: newUser.lastName,
        roles: newUser.roles,
        receiveServiceReportCopies: newUser.receiveServiceReportCopies,
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error creating user:", error);
      res.status(500).json({ message: "Failed to create user" });
    }
  });

  app.put('/api/users/:id', isAuthenticated, async (req, res) => {
    try {
      const user = await getUserWithRoles(req);
      const userRoles = user?.roles || 'user';

      // Only superuser and manager can update users
      if (!userRoles.includes('superuser') && !userRoles.includes('manager')) {
        return res.status(403).json({ message: "Insufficient permissions" });
      }

      const userId = req.params.id;
      const updateData = insertUserSchema.partial().parse(req.body);

      const rawBody = req.body as any;
      const updates: any = {
        firstName: updateData.firstName,
        lastName: updateData.lastName,
        roles: updateData.roles,
        receiveServiceReportCopies: updateData.receiveServiceReportCopies,
      };

      // Allow managers/superusers to assign a user to a team (for mobile app field users)
      if (rawBody.linkedTeamId !== undefined) {
        updates.linkedTeamId = rawBody.linkedTeamId === null ? null : parseInt(rawBody.linkedTeamId);
      }

      // If password is being changed, hash it
      if (updateData.password) {
        updates.passwordHash = await hashPassword(updateData.password);
      }

      const updatedUser = await storage.updateUser(userId, updates);

      res.json({
        id: updatedUser.id,
        email: updatedUser.email,
        firstName: updatedUser.firstName,
        lastName: updatedUser.lastName,
        roles: updatedUser.roles,
        linkedTeamId: updatedUser.linkedTeamId ?? null,
        receiveServiceReportCopies: updatedUser.receiveServiceReportCopies,
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error updating user:", error);
      res.status(500).json({ message: "Failed to update user" });
    }
  });

  app.delete('/api/users/:id', isAuthenticated, async (req, res) => {
    try {
      const user = await getUserWithRoles(req);
      const userRoles = user?.roles || 'user';
      const currentUserId = user?.id;

      // Only superuser can delete users
      if (!userRoles.includes('superuser')) {
        return res.status(403).json({ message: "Insufficient permissions" });
      }

      const userId = req.params.id;

      // Prevent deleting yourself
      if (userId === currentUserId) {
        return res.status(400).json({ message: "Cannot delete your own account" });
      }

      await storage.deleteUser(userId);
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting user:", error);
      res.status(500).json({ message: "Failed to delete user" });
    }
  });

  // Dashboard routes
  app.get('/api/dashboard/metrics', isAuthenticated, async (req, res) => {
    try {
      const metrics = await storage.getDashboardMetrics();
      res.json(metrics);
    } catch (error) {
      console.error("Error fetching dashboard metrics:", error);
      res.status(500).json({ message: "Failed to fetch dashboard metrics" });
    }
  });

  app.get('/api/geocode/search', isAuthenticated, async (req, res) => {
    try {
      const query = req.query.q as string;
      if (!query || query.trim().length < 3) {
        return res.json([]);
      }

      const params = new URLSearchParams({
        format: 'json',
        q: query,
        countrycodes: 'za',
        addressdetails: '1',
        limit: '5',
      });

      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?${params.toString()}`,
        {
          headers: {
            'User-Agent': 'ACGWorksApp/1.0',
            'Accept': 'application/json',
          },
        }
      );

      if (!response.ok) {
        throw new Error(`Nominatim responded with ${response.status}`);
      }

      const data = await response.json();
      res.json(data);
    } catch (error) {
      console.error("Geocode search error:", error);
      res.status(500).json({ message: "Address search failed" });
    }
  });

  app.get('/api/dashboard/missed-services', isAuthenticated, async (req, res) => {
    try {
      const servicesList = await storage.getServices();
      const now = new Date();
      
      // Helper to convert UTC date to SAST date string (YYYY-MM-DD)
      const toSASTDateString = (date: Date): string => {
        // SAST is UTC+2, so add 2 hours to get the correct local date
        const sastDate = new Date(date.getTime() + 2 * 60 * 60 * 1000);
        return sastDate.toISOString().substring(0, 10);
      };
      
      // Get services that could have missed occurrences
      const eligibleServices = servicesList.filter(s => 
        s.status !== 'completed' && s.installationDate && new Date(s.installationDate) <= now
      );
      
      // Calculate missed occurrences for each service
      const missedOccurrences: Array<{service: any, missedDate: string}> = [];
      
      for (const service of eligibleServices) {
        const installDate = new Date(service.installationDate!);
        const recurrencePattern = service.recurrencePattern as { interval?: string; end_date?: string } | null;
        const completedDates = (service.completedDates || []) as string[];
        const excludedDates = (service.excludedDates || []) as string[];
        
        // For non-recurring services
        if (!recurrencePattern || !recurrencePattern.interval) {
          missedOccurrences.push({ service, missedDate: toSASTDateString(installDate) });
          continue;
        }
        
        const endDate = recurrencePattern.end_date ? new Date(recurrencePattern.end_date) : null;
        
        const completedSet = new Set(completedDates.map(d => d.substring(0, 10)));
        
        const occurrences = generateOccurrences(installDate, recurrencePattern.interval, {
          rangeEnd: now,
          endDate,
          excludedDates,
        });
        
        for (const occDate of occurrences) {
          const dateStr = toSASTDateString(occDate);
          if (!completedSet.has(dateStr)) {
            missedOccurrences.push({ service, missedDate: dateStr });
          }
        }
      }
      
      // Sort by missed date descending (most recent first)
      missedOccurrences.sort((a, b) => b.missedDate.localeCompare(a.missedDate));
      
      res.json(missedOccurrences);
    } catch (error) {
      console.error("Error fetching missed services:", error);
      res.status(500).json({ message: "Failed to fetch missed services" });
    }
  });

  // Client routes
  app.get('/api/clients', isAuthenticated, async (req, res) => {
    try {
      const { search } = req.query;
      let clients;
      if (search && typeof search === 'string') {
        clients = await storage.searchClients(search);
      } else {
        clients = await storage.getClients();
      }
      res.json(clients);
    } catch (error) {
      console.error("Error fetching clients:", error);
      res.status(500).json({ message: "Failed to fetch clients" });
    }
  });

  app.get('/api/clients/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const client = await storage.getClient(id);
      if (!client) {
        return res.status(404).json({ message: "Client not found" });
      }
      res.json(client);
    } catch (error) {
      console.error("Error fetching client:", error);
      res.status(500).json({ message: "Failed to fetch client" });
    }
  });

  app.post('/api/clients', isAuthenticated, async (req, res) => {
    try {
      const clientData = insertClientSchema.parse(req.body);
      const client = await storage.createClient(clientData);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'create',
        entityType: 'client',
        entityId: client.id,
        metadata: { clientName: client.name }
      });

      res.status(201).json(client);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error creating client:", error);
      res.status(500).json({ message: "Failed to create client" });
    }
  });

  app.put('/api/clients/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const clientData = insertClientSchema.partial().parse(req.body);
      const client = await storage.updateClient(id, clientData);
      if (Object.prototype.hasOwnProperty.call(clientData, "email")) {
        await refreshClientReportEmailDeliveries(storage, client.id, client.email);
        processPendingFieldReportEmails(storage).catch(error => {
          console.error("[FieldReportEmail] Delivery cycle after client update failed:", error);
        });
      }

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'update',
        entityType: 'client',
        entityId: client.id,
        metadata: { changes: clientData }
      });

      res.json(client);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error updating client:", error);
      res.status(500).json({ message: "Failed to update client" });
    }
  });

  app.delete('/api/clients/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      await storage.deleteClient(id);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'delete',
        entityType: 'client',
        entityId: id,
        metadata: {}
      });

      res.status(204).send();
    } catch (error) {
      console.error("Error deleting client:", error);
      res.status(500).json({ message: "Failed to delete client" });
    }
  });

  // Equipment routes
  app.get('/api/equipment', isAuthenticated, async (req, res) => {
    try {
      const { status, withClientInfo } = req.query;
      let equipment;

      if (withClientInfo === 'true') {
        equipment = await storage.getEquipmentWithClientInfo();
        if (status && typeof status === 'string') {
          equipment = equipment.filter(e => e.status === status);
        }
      } else if (status && typeof status === 'string') {
        equipment = await storage.getEquipmentByStatus(status);
      } else {
        equipment = await storage.getEquipment();
      }
      res.json(equipment);
    } catch (error) {
      console.error("Error fetching equipment:", error);
      res.status(500).json({ message: "Failed to fetch equipment" });
    }
  });

  app.get('/api/equipment/:id/consumables', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const equipment = await storage.getEquipmentWithConsumables(id);
      res.json(equipment?.equipmentConsumables || []);
    } catch (error) {
      console.error("Error fetching equipment consumables:", error);
      res.status(500).json({ message: "Failed to fetch equipment consumables" });
    }
  });

  app.post('/api/equipment', isAuthenticated, async (req, res) => {
    try {
      const { consumableIds, ...equipmentData } = req.body;
      const parsedEquipmentData = insertEquipmentSchema.parse(equipmentData);

      let equipment;
      if (consumableIds && consumableIds.length > 0) {
        equipment = await storage.createEquipmentWithConsumables(parsedEquipmentData, consumableIds);
      } else {
        equipment = await storage.createEquipment(parsedEquipmentData);
      }

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'create',
        entityType: 'equipment',
        entityId: equipment.id,
        metadata: { equipmentName: equipment.name, stockCode: equipment.stockCode, consumableIds: consumableIds || [] }
      });

      res.status(201).json(equipment);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error creating equipment:", error);
      res.status(500).json({ message: "Failed to create equipment" });
    }
  });

  app.put('/api/equipment/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { consumableIds, ...equipmentData } = req.body;
      const parsedEquipmentData = insertEquipmentSchema.partial().parse(equipmentData);

      const equipment = await storage.updateEquipment(id, parsedEquipmentData);

      // Update consumables if provided
      if (consumableIds !== undefined) {
        await storage.updateEquipmentConsumables(id, consumableIds);
      }

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'update',
        entityType: 'equipment',
        entityId: equipment.id,
        metadata: { equipmentName: equipment.name, stockCode: equipment.stockCode, consumableIds: consumableIds || [] }
      });

      res.json(equipment);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error updating equipment:", error);
      res.status(500).json({ message: "Failed to update equipment" });
    }
  });

  app.delete('/api/equipment/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      await storage.deleteEquipment(id);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'delete',
        entityType: 'equipment',
        entityId: id,
        metadata: {}
      });

      res.status(204).send();
    } catch (error) {
      console.error("Error deleting equipment:", error);
      res.status(500).json({ message: "Failed to delete equipment" });
    }
  });

  // Equipment Templates routes
  app.get('/api/equipment-templates', isAuthenticated, async (req, res) => {
    try {
      const templates = await storage.getEquipmentTemplates();
      res.json(templates);
    } catch (error) {
      console.error("Error fetching equipment templates:", error);
      res.status(500).json({ message: "Failed to fetch equipment templates" });
    }
  });

  app.get('/api/equipment-templates/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const template = await storage.getEquipmentTemplateWithConsumables(id);
      if (!template) {
        return res.status(404).json({ message: "Equipment template not found" });
      }
      res.json(template);
    } catch (error) {
      console.error("Error fetching equipment template:", error);
      res.status(500).json({ message: "Failed to fetch equipment template" });
    }
  });

  app.post('/api/equipment-templates', isAuthenticated, async (req, res) => {
    try {
      const { consumableIds, ...templateData } = req.body;
      const parsedTemplateData = insertEquipmentTemplateSchema.parse({
        ...templateData,
        createdBy: req.user?.claims?.sub
      });

      const template = await storage.createEquipmentTemplate(parsedTemplateData, consumableIds || []);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'create',
        entityType: 'equipment_template',
        entityId: template.id,
        metadata: { templateName: template.name, consumableIds }
      });

      res.status(201).json(template);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error creating equipment template:", error);
      res.status(500).json({ message: "Failed to create equipment template" });
    }
  });

  app.put('/api/equipment-templates/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { consumableIds, ...templateData } = req.body;
      const parsedTemplateData = insertEquipmentTemplateSchema.partial().parse(templateData);

      const template = await storage.updateEquipmentTemplate(id, parsedTemplateData, consumableIds || []);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'update',
        entityType: 'equipment_template',
        entityId: template.id,
        metadata: { templateName: template.name, consumableIds }
      });

      res.json(template);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error updating equipment template:", error);
      res.status(500).json({ message: "Failed to update equipment template" });
    }
  });

  app.get('/api/equipment-templates/:id/consumables', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const template = await storage.getEquipmentTemplateWithConsumables(id);
      res.json(template?.templateConsumables || []);
    } catch (error) {
      console.error("Error fetching template consumables:", error);
      res.status(500).json({ message: "Failed to fetch template consumables" });
    }
  });

  app.delete('/api/equipment-templates/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      await storage.deleteEquipmentTemplate(id);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'delete',
        entityType: 'equipment_template',
        entityId: id,
        metadata: {}
      });

      res.status(204).send();
    } catch (error) {
      console.error("Error deleting equipment template:", error);
      res.status(500).json({ message: "Failed to delete equipment template" });
    }
  });

  // Consumables routes
  app.get('/api/consumables', isAuthenticated, async (req, res) => {
    try {
      const { lowStock } = req.query;
      let consumables;
      if (lowStock === 'true') {
        consumables = await storage.getLowStockConsumables();
      } else {
        consumables = await storage.getConsumables();
      }
      res.json(consumables);
    } catch (error) {
      console.error("Error fetching consumables:", error);
      res.status(500).json({ message: "Failed to fetch consumables" });
    }
  });

  app.post('/api/consumables', isAuthenticated, async (req, res) => {
    try {
      const consumableData = insertConsumableSchema.parse(req.body);
      const consumable = await storage.createConsumable(consumableData);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'create',
        entityType: 'consumable',
        entityId: consumable.id,
        metadata: { consumableName: consumable.name, stockCode: consumable.stockCode }
      });

      res.status(201).json(consumable);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error creating consumable:", error);
      res.status(500).json({ message: "Failed to create consumable" });
    }
  });

  app.put('/api/consumables/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const consumableData = insertConsumableSchema.partial().parse(req.body);
      const consumable = await storage.updateConsumable(id, consumableData);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'update',
        entityType: 'consumable',
        entityId: consumable.id,
        metadata: { consumableName: consumable.name, stockCode: consumable.stockCode }
      });

      res.json(consumable);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error updating consumable:", error);
      res.status(500).json({ message: "Failed to update consumable" });
    }
  });

  app.delete('/api/consumables/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      await storage.deleteConsumable(id);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'delete',
        entityType: 'consumable',
        entityId: id,
        metadata: {}
      });

      res.status(204).send();
    } catch (error) {
      console.error("Error deleting consumable:", error);
      res.status(500).json({ message: "Failed to delete consumable" });
    }
  });

  // Services routes
  app.get('/api/services', isAuthenticated, createServicesListHandler());

  app.get('/api/services/ready-for-invoicing', isAuthenticated, async (req, res) => {
    try {
      const services = await storage.getServicesReadyForInvoicing();
      res.json(services);
    } catch (error) {
      console.error("Error fetching services ready for invoicing:", error);
      res.status(500).json({ message: "Failed to fetch services ready for invoicing" });
    }
  });

  app.get('/api/services/completed', isAuthenticated, async (req, res) => {
    try {
      const interval = req.query.interval as string | undefined;
      const completedServices = await storage.getCompletedServices(interval);
      res.json(completedServices);
    } catch (error) {
      console.error("Error fetching completed services:", error);
      res.status(500).json({ message: "Failed to fetch completed services" });
    }
  });

  app.get('/api/services/followup-counts', isAuthenticated, async (req, res) => {
    try {
      const raw = req.query.serviceIds as string;
      if (!raw) return res.json([]);
      const ids = raw.split(',').map(Number).filter(n => !isNaN(n) && n > 0);
      if (ids.length === 0) return res.json([]);
      const counts = await storage.getFollowUpCounts(ids);
      res.json(counts);
    } catch (error) {
      console.error("Error fetching follow-up counts:", error);
      res.status(500).json({ message: "Failed to fetch follow-up counts" });
    }
  });

  app.get('/api/services/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const service = await storage.getServiceWithStockItems(id);
      if (!service) {
        return res.status(404).json({ message: "Service not found" });
      }
      res.json(service);
    } catch (error) {
      console.error("Error fetching service:", error);
      res.status(500).json({ message: "Failed to fetch service" });
    }
  });

  app.get('/api/services/:id/followups', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const followUps = await storage.getServiceFollowUps(id);
      res.json(followUps);
    } catch (error) {
      console.error("Error fetching follow-up services:", error);
      res.status(500).json({ message: "Failed to fetch follow-up services" });
    }
  });

  app.patch('/api/services/:id/mark-invoiced', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (!id || id <= 0) {
        return res.status(400).json({ message: "Invalid service ID" });
      }

      const user = await getUserWithRoles(req);
      if (!user) {
        return res.status(401).json({ message: "User not found" });
      }

      const occurrenceDate = req.body?.occurrenceDate as string | undefined;
      const invoiceNumber = req.body?.invoiceNumber as string | undefined;

      const service = await storage.getService(id);
      if (!service) {
        return res.status(404).json({ message: "Service not found" });
      }

      const isRecurring = !!(
        service.recurrencePattern &&
        typeof service.recurrencePattern === 'object' &&
        'interval' in (service.recurrencePattern as object)
      );

      if (isRecurring) {
        const completedDates = (service.completedDates as string[] | null) || [];
        if (occurrenceDate && !completedDates.includes(occurrenceDate)) {
          return res.status(400).json({ message: "Occurrence date not found in completed dates" });
        }
        if (!occurrenceDate && completedDates.length === 0) {
          return res.status(400).json({ message: "No completed occurrences to invoice" });
        }
      } else if (service.status !== 'completed') {
        return res.status(400).json({ message: "Only completed services can be invoiced" });
      }

      const updated = await storage.markServiceInvoiced(id, user.id, occurrenceDate, invoiceNumber);

      await storage.createAuditLog({
        userId: user.id,
        action: 'mark_invoiced',
        entityType: 'service',
        entityId: id,
        metadata: { invoicedBy: user.id, invoiceNumber },
      });

      res.json(updated);
    } catch (error) {
      console.error("Error marking service as invoiced:", error);
      res.status(500).json({ message: "Failed to mark service as invoiced" });
    }
  });

  app.post('/api/services', isAuthenticated, async (req, res) => {
    try {
      const serviceData = insertServiceSchema.parse(req.body);
      const service = await storage.createService(serviceData);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'create',
        entityType: 'service',
        entityId: service.id,
        metadata: { serviceType: service.type, clientId: service.clientId }
      });

      res.status(201).json(service);

      getCalendarContext(service).then(({ clientName, teamName }) => {
        fireCalendarSync(service.id, service, clientName, teamName);
      }).catch(() => {});
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error creating service:", error);
      res.status(500).json({ message: "Failed to create service" });
    }
  });

  app.put('/api/services/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const serviceData = insertServiceSchema.partial().parse(req.body);

      const existingServiceWithStock = await storage.getServiceWithStockItems(id);
      const oldEquipmentIds = (existingServiceWithStock?.equipmentItems || []).map((item: any) => item.id);
      const newEquipmentIds = ((serviceData as any).equipmentItems || []).map((item: any) => item.id);

      const service = await storage.updateService(id, serviceData);

      if ((serviceData as any).equipmentItems !== undefined) {
        const removedEquipmentIds = oldEquipmentIds.filter((eqId: number) => !newEquipmentIds.includes(eqId));
        for (const equipmentId of removedEquipmentIds) {
          await storage.updateEquipment(equipmentId, {
            status: 'in_warehouse',
            installedAtClientId: null,
            dateInstalled: null
          });
        }

        const addedEquipmentIds = newEquipmentIds.filter((eqId: number) => !oldEquipmentIds.includes(eqId));
        for (const equipmentId of addedEquipmentIds) {
          await storage.updateEquipment(equipmentId, {
            status: 'in_field',
            installedAtClientId: service.clientId,
            dateInstalled: new Date()
          });
        }
      }

      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'update',
        entityType: 'service',
        entityId: service.id,
        metadata: { changes: serviceData }
      });

      res.json(service);

      getCalendarContext(service).then(({ clientName, teamName }) => {
        fireCalendarSync(service.id, service, clientName, teamName);
      }).catch(() => {});
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error updating service:", error);
      res.status(500).json({ message: "Failed to update service" });
    }
  });

  // Complete service endpoint
  app.post('/api/services/:id/complete', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);

      // Validate service ID
      if (!id || id <= 0) {
        return res.status(400).json({ message: "Invalid service ID" });
      }

      // Permission check: Only ops_manager or team_member can mark services as complete
      const user = await getUserWithRoles(req);
      if (!user || !user.roles) {
        return res.status(403).json({ message: "User not found or no roles assigned" });
      }

      const hasRole = (role: string) => user.roles?.split(",").includes(role);
      const canMarkComplete = hasRole("superuser") || hasRole("ops_manager") || hasRole("team_member");

      if (!canMarkComplete) {
        return res.status(403).json({ 
          message: "Unauthorized: Only operations managers and team members can complete services" 
        });
      }

      // Validate request body using safeParse
      const validationResult = serviceCompletionSchema.safeParse(req.body);
      if (!validationResult.success) {
        return res.status(400).json({ 
          message: "Validation error", 
          errors: validationResult.error.errors 
        });
      }

      const { equipmentItems, consumableItems, convertToContract, serviceInterval, contractLengthMonths } = validationResult.data;

      // Get the specific date for this completion (from request body or current date)
      const completionDate = validationResult.data.completionDate || new Date().toISOString().split('T')[0]; // YYYY-MM-DD format

      // Validate equipment IDs exist in database
      if (equipmentItems && equipmentItems.length > 0) {
        const equipmentIds = equipmentItems.map(item => item.id);
        const existingEquipment = await storage.getEquipment();
        const existingEquipmentIds = existingEquipment.map(eq => eq.id);

        const invalidEquipmentIds = equipmentIds.filter(id => !existingEquipmentIds.includes(id));
        if (invalidEquipmentIds.length > 0) {
          return res.status(400).json({ 
            message: `Invalid equipment IDs: ${invalidEquipmentIds.join(', ')}. These equipment items do not exist.`
          });
        }
      }

      // Validate consumable IDs exist in database
      if (consumableItems && consumableItems.length > 0) {
        const consumableIds = consumableItems.map(item => item.id);
        const existingConsumables = await storage.getConsumables();
        const existingConsumableIds = existingConsumables.map(c => c.id);

        const invalidConsumableIds = consumableIds.filter(id => !existingConsumableIds.includes(id));
        if (invalidConsumableIds.length > 0) {
          return res.status(400).json({ 
            message: `Invalid consumable IDs: ${invalidConsumableIds.join(', ')}. These consumable items do not exist.`
          });
        }
      }

      // Get the existing service
      const existingService = await storage.getService(id);
      if (!existingService) {
        return res.status(404).json({ message: "Service not found" });
      }

      const assignedStock = await storage.getServiceWithStockItems(id);
      const usedConsumables = consumableItems ?? (assignedStock?.consumableItems || [])
        .map((item: any) => ({ id: item.id, quantity: item.quantity ?? 1 }));
      const servicedEquipment = equipmentItems ?? (assignedStock?.equipmentItems || [])
        .map((item: any) => ({ id: item.id, quantity: item.quantity ?? 1 }));
      const priorReport = await storage.getFieldReport(id, completionDate);
      const alreadyCompleted = existingService.status === "completed" ||
        ((existingService.completedDates as string[]) || []).includes(completionDate);
      await applyCompletionInventory({
        serviceId: id, completionDate,
        consumables: usedConsumables,
        equipment: servicedEquipment,
        legacyConsumables: priorReport?.stockDeducted
          ? (priorReport.actualConsumables || []).map(item => ({ id: item.id, quantity: item.actualQty }))
          : alreadyCompleted ? (assignedStock?.consumableItems || [])
            .map((item: any) => ({ id: item.id, quantity: item.quantity ?? 1 })) : undefined,
      });

      // Initialize update data
      const updateData: any = {};

      // Step 1: Determine if we're converting installation to contract
      let willBeRecurring = false;

      if (existingService.type === 'installation' && convertToContract) {
        // Convert to service contract
        updateData.type = 'service_contract';
        updateData.contractLengthMonths = contractLengthMonths || 12;

        // Set recurrence pattern if service interval provided
        if (serviceInterval) {
          const endDate = new Date(existingService.installationDate || new Date());
          endDate.setMonth(endDate.getMonth() + (contractLengthMonths || 12));

          updateData.recurrencePattern = {
            interval: serviceInterval,
            end_date: endDate.toISOString().split('T')[0]
          };

          willBeRecurring = true;
        }
      }

      // Steps 2-3: Update service status via shared helper (same logic used by /api/field-reports)
      // updateData already contains Step 1 conversion fields if applicable

      // Step 4: Handle equipment status changes
      // Only process equipment status changes if equipment items are provided
      if (equipmentItems && equipmentItems.length > 0) {
        // Get current equipment items for this service
        const currentServiceWithStock = await storage.getServiceWithStockItems(id);
        const currentEquipmentIds = (currentServiceWithStock?.equipmentItems || []).map((item: any) => item.id);
        const newEquipmentIds = equipmentItems.map(item => item.id);

        // Equipment being removed from service (was in service, now not) - return to warehouse
        const removedEquipmentIds = currentEquipmentIds.filter((eqId: number) => !newEquipmentIds.includes(eqId));
        for (const equipmentId of removedEquipmentIds) {
          await storage.updateEquipment(equipmentId, {
            status: 'in_warehouse',
            installedAtClientId: null,
            dateInstalled: null
          });
        }

        // For installations and first-time service contracts, mark ALL equipment as in_field
        // For subsequent recurring service completions, equipment should already be in_field
        if (existingService.type === 'installation' || (existingService.type === 'service_contract' && !currentEquipmentIds.length)) {
          // Installation or initial service contract setup: Update all equipment to in_field
          for (const equipmentId of newEquipmentIds) {
            await storage.updateEquipment(equipmentId, {
              status: 'in_field',
              installedAtClientId: existingService.clientId,
              dateInstalled: new Date()
            });
          }
        } else {
          // Recurring service: Only update newly added equipment to in_field
          const addedEquipmentIds = newEquipmentIds.filter(eqId => !currentEquipmentIds.includes(eqId));
          for (const equipmentId of addedEquipmentIds) {
            await storage.updateEquipment(equipmentId, {
              status: 'in_field',
              installedAtClientId: existingService.clientId,
              dateInstalled: new Date()
            });
          }
        }
      }

      // Step 5: Add equipment and consumable items if provided
      if (existingService.type === 'installation' && equipmentItems !== undefined) {
        updateData.equipmentItems = equipmentItems;
      }
      if (existingService.type === 'installation' && consumableItems !== undefined) {
        updateData.consumableItems = consumableItems;
      }

      // Steps 2-3 + service update: use shared helper so logic is identical to field reports
      const service = await coreUpdateServiceStatus(
        existingService,
        completionDate,
        updateData,
        willBeRecurring
      );

      // Step 6: Deduct consumable stock via shared helper (same logic as field reports)
      // Inventory has already been reconciled atomically for this occurrence.

      // Audit log
      await storage.createAuditLog({
        userId: user.id,
        action: 'complete',
        entityType: 'service',
        entityId: service.id,
        metadata: { 
          convertedToContract: convertToContract,
          equipmentItems: equipmentItems?.length || 0,
          consumableItems: consumableItems?.length || 0,
          serviceInterval: serviceInterval,
          contractLengthMonths: contractLengthMonths
        }
      });

      res.json(service);

      getCalendarContext(service).then(({ clientName, teamName }) => {
        fireCalendarSync(service.id, service, clientName, teamName);
      }).catch(() => {});
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ 
          message: "Validation error", 
          errors: error.errors 
        });
      }
      if (error instanceof CompletionInventoryError) {
        return res.status(409).json({ message: error.message });
      }
      console.error("Error completing service:", error);
      res.status(500).json({ message: "Failed to complete service" });
    }
  });

  // Uncomplete (revert completion) endpoint
  app.post('/api/services/:id/uncomplete', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (!id || id <= 0) {
        return res.status(400).json({ message: "Invalid service ID" });
      }

      const user = await getUserWithRoles(req);
      if (!user || !user.roles) {
        return res.status(403).json({ message: "User not found or no roles assigned" });
      }

      const hasRole = (role: string) => user.roles?.split(",").includes(role);
      const canRevert = hasRole("superuser") || hasRole("manager") || hasRole("ops_manager");
      if (!canRevert) {
        return res.status(403).json({ message: "Unauthorized: Only managers can revert a completed service" });
      }

      const existingService = await storage.getService(id);
      if (!existingService) {
        return res.status(404).json({ message: "Service not found" });
      }

      // The occurrence date to un-complete (for recurring services)
      const { occurrenceDate } = req.body as { occurrenceDate?: string };

      const isRecurring =
        existingService.recurrencePattern &&
        typeof existingService.recurrencePattern === 'object' &&
        existingService.recurrencePattern !== null &&
        'interval' in existingService.recurrencePattern;

      let updateData: any = {};

      if (isRecurring) {
        // Remove the specific date from completedDates
        const currentDates = (existingService.completedDates as string[]) || [];
        const targetDate = occurrenceDate || '';
        updateData.completedDates = currentDates.filter(d => d !== targetDate);
      } else {
        // Revert non-recurring service back to scheduled
        updateData.status = 'scheduled';
        updateData.completedAt = null;
      }

      const updated = await storage.updateService(id, updateData);

      // Restore consumable stock that was deducted on completion
      const serviceWithStock = await storage.getServiceWithStockItems(id);
      if (serviceWithStock?.consumableItems?.length > 0) {
        const allConsumables = await storage.getConsumables();
        const consumableMap = new Map(allConsumables.map((c: any) => [c.id, c]));
        for (const item of serviceWithStock.consumableItems) {
          const consumable = consumableMap.get(item.id);
          if (consumable) {
            const restoredStock = (consumable.currentStock || 0) + (item.quantity || 1);
            await storage.updateConsumable(item.id, { currentStock: restoredStock });
          }
        }
      }

      await storage.createAuditLog({
        userId: user.id,
        action: 'uncomplete',
        entityType: 'service',
        entityId: id,
        metadata: { occurrenceDate: occurrenceDate || null }
      });

      res.json(updated);

      // Sync calendar
      getCalendarContext(updated).then(({ clientName, teamName }) => {
        fireCalendarSync(updated.id, updated, clientName, teamName);
      }).catch(() => {});
    } catch (error) {
      console.error("Error reverting service completion:", error);
      res.status(500).json({ message: "Failed to revert service completion" });
    }
  });

  // Split recurring service endpoint
  app.post('/api/services/:id/split', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { splitDate, newInterval, newEquipmentItems, newConsumableItems, newServiceTag, newTeamId } = req.body;

      if (!splitDate || !newInterval) {
        return res.status(400).json({ message: "Split date and new interval are required" });
      }
      if (newTeamId !== undefined && (!Number.isInteger(newTeamId) || newTeamId <= 0)) {
        return res.status(400).json({ message: "newTeamId must be a valid team ID" });
      }

      // Get the original service
      const originalService = await storage.getService(id);
      if (!originalService) {
        return res.status(404).json({ message: "Service not found" });
      }

      // Verify it's a recurring service
      const recurrencePattern = originalService.recurrencePattern as { interval?: string; end_date?: string } | null;
      if (!recurrencePattern || !recurrencePattern.interval) {
        return res.status(400).json({ message: "Can only split recurring services" });
      }

      // Get original service's stock items (equipment and consumables)
      const originalServiceWithStock = await storage.getServiceWithStockItems(id);

      // Determine which equipment and consumables to use for new service
      // Use new items if provided, otherwise copy from original
      const equipmentItems = newEquipmentItems || 
        (originalServiceWithStock?.equipmentItems?.map((item: any) => ({
          id: item.id,
          quantity: item.quantity
        })) || []);

      const consumableItems = newConsumableItems || 
        (originalServiceWithStock?.consumableItems?.map((item: any) => ({
          id: item.id,
          quantity: item.quantity
        })) || []);

      // Update original service to end one day before split date
      const splitDateObj = new Date(splitDate);
      const endDateObj = new Date(splitDateObj);
      endDateObj.setDate(endDateObj.getDate() - 1);

      await storage.updateService(id, {
        recurrencePattern: {
          ...recurrencePattern,
          end_date: endDateObj.toISOString().split('T')[0]
        }
      });

      // Handle equipment status changes if equipment was modified
      if (newEquipmentItems) {
        const originalEquipmentIds = (originalServiceWithStock?.equipmentItems || []).map((item: any) => item.id);
        const newEquipmentIds = newEquipmentItems.map((item: any) => item.id);

        // Equipment being removed (was in original service, not in new service) - return to warehouse
        const removedEquipmentIds = originalEquipmentIds.filter((eqId: number) => !newEquipmentIds.includes(eqId));
        for (const equipmentId of removedEquipmentIds) {
          await storage.updateEquipment(equipmentId, {
            status: 'in_warehouse',
            installedAtClientId: null,
            dateInstalled: null
          });
        }

        // Equipment being added (not in original service, in new service) - mark as in_field
        const addedEquipmentIds = newEquipmentIds.filter((eqId: number) => !originalEquipmentIds.includes(eqId));
        for (const equipmentId of addedEquipmentIds) {
          await storage.updateEquipment(equipmentId, {
            status: 'in_field',
            installedAtClientId: originalService.clientId,
            dateInstalled: new Date()
          });
        }
      }

      // Create new service from split date with new interval and stock items
      const newServiceData: any = {
        clientId: originalService.clientId,
        type: originalService.type,
        installationDate: new Date(splitDate),
        teamId: newTeamId ?? originalService.teamId,
        status: 'scheduled',
        recurrencePattern: {
          interval: newInterval,
          end_date: recurrencePattern.end_date // Use original end date
        },
        contractLengthMonths: originalService.contractLengthMonths,
        servicePriority: originalService.servicePriority,
        serviceTag: newServiceTag !== undefined ? newServiceTag : originalService.serviceTag,
        estimatedDuration: originalService.estimatedDuration,
        originalServiceId: id,
        splitFromDate: splitDate,
        completedDates: [], // New series starts fresh
        excludedDates: [],
        equipmentItems,
        consumableItems
      };

      const newService = await storage.createService(newServiceData);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'split',
        entityType: 'service',
        entityId: id,
        metadata: {
          splitDate,
          oldInterval: recurrencePattern.interval,
          newInterval,
          newServiceId: newService.id,
          oldTeamId: originalService.teamId,
          newTeamId: newService.teamId,
          equipmentItemsChanged: !!newEquipmentItems,
          consumableItemsChanged: !!newConsumableItems,
          equipmentCount: equipmentItems.length,
          consumableCount: consumableItems.length
        }
      });

      const [updatedOriginal, updatedNew] = await Promise.all([
        storage.getService(id),
        storage.getService(newService.id),
      ]);
      res.json({ originalService: updatedOriginal, newService: updatedNew });

      // Sync both the trimmed original and the new series to Google Calendar
      if (updatedOriginal) {
        getCalendarContext(updatedOriginal).then(({ clientName, teamName }) => {
          fireCalendarSync(updatedOriginal!.id, updatedOriginal, clientName, teamName);
        }).catch(() => {});
      }
      if (updatedNew) {
        getCalendarContext(updatedNew).then(({ clientName, teamName }) => {
          fireCalendarSync(updatedNew!.id, updatedNew, clientName, teamName);
        }).catch(() => {});
      }
    } catch (error) {
      console.error("Error splitting service:", error);
      res.status(500).json({ message: "Failed to split service" });
    }
  });

  // Override a single occurrence of a recurring service for that date
  app.post('/api/services/:id/override-occurrence', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { occurrenceDate, consumableItems, equipmentItems, teamId } = req.body;

      if (!occurrenceDate) {
        return res.status(400).json({ message: "occurrenceDate is required" });
      }
      if (teamId !== undefined && (!Number.isInteger(teamId) || teamId <= 0)) {
        return res.status(400).json({ message: "teamId must be a valid team ID" });
      }

      const originalService = await storage.getService(id);
      if (!originalService) {
        return res.status(404).json({ message: "Service not found" });
      }

      const recurrencePattern = originalService.recurrencePattern as { interval?: string; end_date?: string } | null;
      if (!recurrencePattern || !recurrencePattern.interval) {
        return res.status(400).json({ message: "Can only override occurrences of recurring services" });
      }

      const originalServiceWithStock = await storage.getServiceWithStockItems(id);

      // Use new items if provided, otherwise copy from original
      const finalConsumableItems = consumableItems ?? 
        (originalServiceWithStock?.consumableItems?.map((item: any) => ({
          id: item.id,
          quantity: item.quantity
        })) || []);

      const finalEquipmentItems = equipmentItems ?? 
        (originalServiceWithStock?.equipmentItems?.map((item: any) => ({
          id: item.id,
          quantity: item.quantity
        })) || []);

      // Add the occurrence date to the parent's excludedDates
      const existingExcluded = (originalService.excludedDates as string[]) || [];
      if (!existingExcluded.includes(occurrenceDate)) {
        await storage.updateService(id, {
          excludedDates: [...existingExcluded, occurrenceDate]
        });
      }

      // Create a one-off service for this single occurrence with the overridden consumables
      const overrideServiceData: any = {
        clientId: originalService.clientId,
        type: originalService.type,
        installationDate: new Date(occurrenceDate),
        teamId: teamId ?? originalService.teamId,
        status: 'scheduled',
        recurrencePattern: null,
        contractLengthMonths: originalService.contractLengthMonths,
        servicePriority: originalService.servicePriority,
        serviceTag: originalService.serviceTag,
        estimatedDuration: originalService.estimatedDuration,
        originalServiceId: id,
        splitFromDate: occurrenceDate,
        completedDates: [],
        excludedDates: [],
        consumableItems: finalConsumableItems,
        equipmentItems: finalEquipmentItems,
      };

      const overrideService = await storage.createService(overrideServiceData);

      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'override_occurrence',
        entityType: 'service',
        entityId: id,
        metadata: {
          occurrenceDate,
          overrideServiceId: overrideService.id,
          originalTeamId: originalService.teamId,
          overrideTeamId: overrideService.teamId,
          consumableItemsChanged: !!consumableItems,
          equipmentItemsChanged: !!equipmentItems,
        }
      });

      res.json({ originalService: await storage.getService(id), overrideService });
    } catch (error) {
      console.error("Error overriding service occurrence:", error);
      res.status(500).json({ message: "Failed to override service occurrence" });
    }
  });

  app.delete('/api/services/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);

      // Get service with stock items before deletion
      const service = await storage.getServiceWithStockItems(id);
      if (!service) {
        return res.status(404).json({ message: "Service not found" });
      }

      console.log(`[DELETE SERVICE] Service ${id} has ${service.equipmentItems?.length || 0} equipment items`);

      // Revert all equipment assigned to this service back to warehouse
      if (service.equipmentItems && service.equipmentItems.length > 0) {
        for (const item of service.equipmentItems) {
          console.log(`[DELETE SERVICE] Reverting equipment ${item.id} (${item.equipment?.name}) to warehouse`);
          await storage.updateEquipment(item.id, {
            status: 'in_warehouse',
            installedAtClientId: null,
            dateInstalled: null
          });
        }
      }

      // Remove calendar events before deleting so we still have the ID
      fireCalendarRemove(id);

      // Now delete the service
      await storage.deleteService(id);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'delete',
        entityType: 'service',
        entityId: id,
        metadata: {
          equipmentReverted: service.equipmentItems?.length || 0
        }
      });

      res.status(204).send();
    } catch (error) {
      console.error("Error deleting service:", error);
      res.status(500).json({ message: "Failed to delete service" });
    }
  });

  // Google Calendar routes
  app.get('/api/google-calendar/status', isAuthenticated, async (req, res) => {
    const hasCredentials = !!(process.env.GOOGLE_CALENDAR_CREDENTIALS && process.env.GOOGLE_CALENDAR_ID);
    const syncEnabled = process.env.GOOGLE_CALENDAR_SYNC_ENABLED === 'true';
    res.json({
      configured: isGoogleCalendarConfigured(),
      hasCredentials,
      syncEnabled,
    });
  });

  app.post('/api/google-calendar/sync-all', isAuthenticated, async (req, res) => {
    try {
      const user = await getUserWithRoles(req);
      const userRoles = user?.roles || 'user';
      if (!userRoles.includes('superuser') && !userRoles.includes('manager')) {
        return res.status(403).json({ message: "Insufficient permissions" });
      }

      if (!isGoogleCalendarConfigured()) {
        return res.status(503).json({ message: "Google Calendar sync is not enabled. Set GOOGLE_CALENDAR_CREDENTIALS, GOOGLE_CALENDAR_ID, and GOOGLE_CALENDAR_SYNC_ENABLED=true." });
      }

      if (isFullSyncInProgress()) {
        return res.status(409).json({ message: "A full calendar sync is already running. Please wait for it to finish." });
      }

      const allServices = await storage.getServices();
      const scheduledServices = (allServices as any[]).filter((s: any) => s.status === 'scheduled');

      const items = scheduledServices.map((svc: any) => ({
        service: svc,
        clientName: svc.client?.name || `Client ${svc.clientId}`,
        teamName: svc.team?.name || 'Unassigned',
      }));

      res.json({ message: `Starting full re-sync for ${items.length} scheduled services. This wipes the calendar and rebuilds it — runs in the background.` });

      (async () => {
        try {
          const result = await syncAllServicesToCalendar(items, storage);
          console.log(`[GoogleCalendar] sync-all complete: wiped ${result.wiped}, created ${result.created} events across ${result.days} days`);
        } catch (err) {
          console.error('[GoogleCalendar] sync-all failed:', err);
        }
      })();
    } catch (error) {
      console.error("Error in sync-all:", error);
      res.status(500).json({ message: "Failed to start sync" });
    }
  });

  // Team routes
  app.get('/api/team-members', isAuthenticated, async (req, res) => {
    try {
      const members = await storage.getTeamMembers();
      res.json(members);
    } catch (error) {
      console.error("Error fetching team members:", error);
      res.status(500).json({ message: "Failed to fetch team members" });
    }
  });

  app.get('/api/service-teams', isAuthenticated, async (req, res) => {
    try {
      const teams = await storage.getServiceTeams();
      res.json(teams);
    } catch (error) {
      console.error("Error fetching service teams:", error);
      res.status(500).json({ message: "Failed to fetch service teams" });
    }
  });

  app.get('/api/team-assignments', isAuthenticated, async (req, res) => {
    try {
      const assignments = await storage.getTeamAssignments();
      res.json(assignments);
    } catch (error) {
      console.error("Error fetching team assignments:", error);
      res.status(500).json({ message: "Failed to fetch team assignments" });
    }
  });

  app.post('/api/team-members', isAuthenticated, async (req, res) => {
    try {
      const memberData = insertTeamMemberSchema.parse(req.body);
      // Convert "none" to null for skill field
      if (memberData.skill === "none") {
        memberData.skill = null;
      }
      const member = await storage.createTeamMember(memberData);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'create',
        entityType: 'team_member',
        entityId: member.id,
        metadata: { memberName: member.name, skill: member.skill }
      });

      res.status(201).json(member);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error creating team member:", error);
      res.status(500).json({ message: "Failed to create team member" });
    }
  });

  app.post('/api/service-teams', isAuthenticated, async (req, res) => {
    try {
      const teamData = insertServiceTeamSchema.parse(req.body);
      const team = await storage.createServiceTeam(teamData);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'create',
        entityType: 'service_team',
        entityId: team.id,
        metadata: { teamName: team.name }
      });

      res.status(201).json(team);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error creating service team:", error);
      res.status(500).json({ message: "Failed to create service team" });
    }
  });

  app.put('/api/team-members/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const memberData = insertTeamMemberSchema.partial().parse(req.body);
      // Convert "none" to null for skill field
      if (memberData.skill === "none") {
        memberData.skill = null;
      }
      const member = await storage.updateTeamMember(id, memberData);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'update',
        entityType: 'team_member',
        entityId: member.id,
        metadata: { memberName: member.name, skill: member.skill }
      });

      res.json(member);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error updating team member:", error);
      res.status(500).json({ message: "Failed to update team member" });
    }
  });

  app.delete('/api/team-members/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      await storage.deleteTeamMember(id);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'delete',
        entityType: 'team_member',
        entityId: id,
        metadata: {}
      });

      res.status(204).send();
    } catch (error) {
      console.error("Error deleting team member:", error);
      res.status(500).json({ message: "Failed to delete team member" });
    }
  });

  app.put('/api/service-teams/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const teamData = insertServiceTeamSchema.partial().parse(req.body);
      const team = await storage.updateServiceTeam(id, teamData);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'update',
        entityType: 'service_team',
        entityId: team.id,
        metadata: { teamName: team.name }
      });

      res.json(team);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      console.error("Error updating service team:", error);
      res.status(500).json({ message: "Failed to update service team" });
    }
  });

  app.delete('/api/service-teams/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      await storage.deleteServiceTeam(id);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'delete',
        entityType: 'service_team',
        entityId: id,
        metadata: {}
      });

      res.status(204).send();
    } catch (error) {
      console.error("Error deleting service team:", error);
      res.status(500).json({ message: "Failed to delete service team" });
    }
  });

  app.get('/api/team-assignments', isAuthenticated, async (req, res) => {
    try {
      const assignments = await storage.getTeamAssignments();
      res.json(assignments);
    } catch (error) {
      console.error("Error fetching team assignments:", error);
      res.status(500).json({ message: "Failed to fetch team assignments" });
    }
  });

  app.put('/api/service-teams/:id/assignments', isAuthenticated, async (req, res) => {
    try {
      const teamId = parseInt(req.params.id);
      const { memberIds } = req.body;
      await storage.updateTeamAssignments(teamId, memberIds);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'update',
        entityType: 'team_assignment',
        entityId: teamId,
        metadata: { memberIds }
      });

      res.json({ success: true });
    } catch (error) {
      console.error("Error updating team assignments:", error);
      res.status(500).json({ message: "Failed to update team assignments" });
    }
  });

  // Service Stock Assignment routes
  app.post('/api/service-stock', isAuthenticated, async (req, res) => {
    try {
      const { serviceId, equipmentId, consumableId, quantity } = req.body;

      const payload: any = {
        serviceId,
        quantity: quantity || 1,
      };

      if (equipmentId) {
        payload.equipmentId = equipmentId;
      }

      if (consumableId) {
        payload.consumableId = consumableId;
      }

      const assignment = await storage.createServiceStockAssignment(payload);

      // Audit log
      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'create',
        entityType: 'service_stock',
        entityId: assignment.id,
        metadata: { serviceId, equipmentId, consumableId, quantity }
      });

      res.status(201).json(assignment);
    } catch (error) {
      console.error("Error creating service stock assignment:", error);
      res.status(500).json({ message: "Failed to create service stock assignment" });
    }
  });

  app.get('/api/services/:id/stock', isAuthenticated, async (req, res) => {
    try {
      const serviceId = parseInt(req.params.id);
      const assignments = await storage.getServiceStockAssignments(serviceId);
      res.json(assignments);
    } catch (error) {
      console.error("Error fetching service stock assignments:", error);
      res.status(500).json({ message: "Failed to fetch service stock assignments" });
    }
  });

  // Bulk upload routes
  app.post('/api/bulk-upload/clients', isAuthenticated, async (req, res) => {
    try {
      const { data } = req.body;
      if (!Array.isArray(data)) {
        return res.status(400).json({ message: "Data must be an array" });
      }

      let successCount = 0;
      let errorCount = 0;
      const errors: any[] = [];

      console.log('Processing bulk upload for clients, data:', JSON.stringify(data, null, 2));

      for (let index = 0; index < data.length; index++) {
        const row = data[index];
        try {
          console.log(`Processing row ${index + 1}:`, row);

          // Validate required fields first
          if (!row.name || typeof row.name !== 'string' || row.name.trim() === '') {
            throw new Error('Name is required and cannot be empty');
          }

          if (!row.addressText || typeof row.addressText !== 'string' || row.addressText.trim() === '') {
            throw new Error('Address is required and cannot be empty');
          }

          // Transform CSV row to match schema - handle both camelCase and snake_case
          const clientData = {
            name: row.name.trim(),
            addressText: row.addressText.trim(),
            latitude: "0", // Will be updated by geocoding if needed
            longitude: "0",
            city: row.city && typeof row.city === 'string' ? row.city.trim() : null,
            contactPerson: row.contactPerson && typeof row.contactPerson === 'string' ? row.contactPerson.trim() : null,
            phone: row.phone && typeof row.phone === 'string' ? row.phone.trim() : null,
          };

          console.log(`Transformed data for row ${index + 1}:`, clientData);

          const validatedData = insertClientSchema.parse(clientData);
          const createdClient = await storage.createClient(validatedData);
          console.log(`Successfully created client ${index + 1}:`, createdClient.id);
          successCount++;

          // Audit log for each client
          await storage.createAuditLog({
            userId: req.user?.claims?.sub,
            action: 'bulk_create',
            entityType: 'client',
            entityId: createdClient.id,
            metadata: { bulkUpload: true, clientName: row.name }
          });
        } catch (error: any) {
          console.error(`Error processing row ${index + 1}:`, error);
          errorCount++;
          errors.push({ 
            row: index + 1, 
            error: error.message || 'Unknown error',
            data: row 
          });
        }
      }

      console.log(`Bulk upload completed: ${successCount} successful, ${errorCount} errors`);

      res.json({
        success: successCount,
        errors: errorCount,
        total: data.length,
        errorDetails: errors
      });
    } catch (error) {
      console.error("Error in bulk client upload:", error);
      res.status(500).json({ message: "Failed to process bulk upload" });
    }
  });

  app.post('/api/bulk-upload/equipment', isAuthenticated, async (req, res) => {
    try {
      const { data } = req.body;
      if (!Array.isArray(data)) {
        return res.status(400).json({ message: "Data must be an array" });
      }

      let successCount = 0;
      let errorCount = 0;
      const errors: any[] = [];

      for (let index = 0; index < data.length; index++) {
        const row = data[index];
        try {
          // Transform CSV row to match schema - handle both camelCase and snake_case
          const equipmentData = {
            name: row.name,
            stockCode: row.stockCode || row.stock_code,
            price: row.price ? parseFloat(row.price).toString() : null,
            status: row.status || "in_warehouse",
            barcode: row.barcode || null,
            qrCode: row.qrCode || row.qr_code || null,
          };

          const validatedData = insertEquipmentSchema.parse(equipmentData);
          await storage.createEquipment(validatedData);
          successCount++;

          // Audit log for each equipment
          await storage.createAuditLog({
            userId: req.user?.claims?.sub,
            action: 'bulk_create',
            entityType: 'equipment',
            entityId: null,
            metadata: { bulkUpload: true, equipmentName: row.name }
          });
        } catch (error: any) {
          errorCount++;
          errors.push({ row: index + 1, error: error.message });
        }
      }

      res.json({
        success: successCount,
        errors: errorCount,
        total: data.length,
        errorDetails: errors
      });
    } catch (error) {
      console.error("Error in bulk equipment upload:", error);
      res.status(500).json({ message: "Failed to process bulk upload" });
    }
  });

  app.post('/api/bulk-upload/consumables', isAuthenticated, async (req, res) => {
    try {
      const { data } = req.body;
      if (!Array.isArray(data)) {
        return res.status(400).json({ message: "Data must be an array" });
      }

      let successCount = 0;
      let errorCount = 0;
      const errors: any[] = [];

      for (let index = 0; index < data.length; index++) {
        const row = data[index];
        try {
          // Transform CSV row to match schema - handle both camelCase and snake_case
          const consumableData = {
            name: row.name,
            stockCode: row.stockCode || row.stock_code,
            price: row.price ? parseFloat(row.price).toString() : null,
            minStockLevel: row.minStockLevel ? parseInt(row.minStockLevel) : (row.min_stock_level ? parseInt(row.min_stock_level) : 0),
            currentStock: row.currentStock ? parseInt(row.currentStock) : (row.current_stock ? parseInt(row.current_stock) : 0),
            barcode: row.barcode || null,
            qrCode: row.qrCode || row.qr_code || null,
          };

          const validatedData = insertConsumableSchema.parse(consumableData);
          await storage.createConsumable(validatedData);
          successCount++;

          // Audit log for each consumable
          await storage.createAuditLog({
            userId: req.user?.claims?.sub,
            action: 'bulk_create',
            entityType: 'consumable',
            entityId: null,
            metadata: { bulkUpload: true, consumableName: row.name }
          });
        } catch (error: any) {
          errorCount++;
          errors.push({ row: index + 1, error: error.message });
        }
      }

      res.json({
        success: successCount,
        errors: errorCount,
        total: data.length,
        errorDetails: errors
      });
    } catch (error) {
      console.error("Error in bulk consumables upload:", error);
      res.status(500).json({ message: "Failed to process bulk upload" });
    }
  });

  // Warehouse routes
  app.get('/api/warehouse/equipment-status', isAuthenticated, async (req, res) => {
    try {
      const status = await storage.getEquipmentStatus();
      res.json(status);
    } catch (error) {
      console.error("Error fetching equipment status:", error);
      res.status(500).json({ message: "Failed to fetch equipment status" });
    }
  });

  app.get('/api/warehouse/equipment-inventory', isAuthenticated, async (req, res) => {
    try {
      const inventory = await storage.getEquipmentInventorySummary();
      res.json(inventory);
    } catch (error) {
      console.error("Error fetching equipment inventory:", error);
      res.status(500).json({ message: "Failed to fetch equipment inventory" });
    }
  });

  app.get('/api/warehouse/consumables', isAuthenticated, async (req, res) => {
    try {
      const consumables = await storage.getConsumablesWithStockInfo();
      res.json(consumables);
    } catch (error) {
      console.error("Error fetching consumables:", error);
      res.status(500).json({ message: "Failed to fetch consumables" });
    }
  });

  // Get weekly stock forecast
  app.get('/api/warehouse/weekly-forecast', async (req, res) => {
    try {
      const startDate = req.query.startDate as string | undefined;
      const teamId = req.query.teamId ? parseInt(req.query.teamId as string) : undefined;
      const forecast = await storage.getWeeklyStockForecast(startDate, teamId);
      res.json(forecast);
    } catch (error) {
      console.error('Error fetching weekly forecast:', error);
      res.status(500).json({ message: 'Failed to fetch weekly forecast' });
    }
  });

  app.get('/api/warehouse/daily-forecast', async (req, res) => {
    try {
      const startDate = req.query.startDate as string | undefined;
      const teamId = req.query.teamId ? parseInt(req.query.teamId as string) : undefined;
      const forecast = await storage.getDailyStockForecast(startDate, teamId);
      res.json(forecast);
    } catch (error) {
      console.error('Error fetching daily forecast:', error);
      res.status(500).json({ message: 'Failed to fetch daily forecast' });
    }
  });

  app.post('/api/warehouse/return-stock/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const result = await storage.returnStockItem(id);

      await storage.createAuditLog({
        userId: req.user?.claims?.sub,
        action: 'return_stock',
        entityType: 'service_stock_issued',
        entityId: id,
        metadata: { returnedAt: new Date() }
      });

      res.json(result);
    } catch (error) {
      console.error("Error returning stock:", error);
      res.status(500).json({ message: "Failed to return stock" });
    }
  });

  // ── Shared service completion helpers ────────────────────────────────────
  // These functions are called by BOTH /api/services/:id/complete (web)
  // AND /api/field-reports (mobile) to ensure identical completion semantics.

  /**
   * Applies the core service status update for a single occurrence.
   * Called as Steps 2-3 in /api/services/:id/complete and from field reports.
   *
   * @param existingService - The service object (already fetched)
   * @param completionDate  - YYYY-MM-DD string for the occurrence being completed
   * @param additionalUpdateData - Optional extra fields to merge (e.g. from step 1 conversions)
   * @param willBeRecurring - True when an installation is being converted to a contract
   */
  async function coreUpdateServiceStatus(
    existingService: any,
    completionDate: string,
    additionalUpdateData: Record<string, any> = {},
    willBeRecurring = false
  ): Promise<any> {
    const updateData: any = { ...additionalUpdateData };

    // Parse recurrencePattern safely — Drizzle returns JSONB as object but guard against strings
    let pattern = existingService.recurrencePattern;
    if (typeof pattern === 'string') {
      try { pattern = JSON.parse(pattern); } catch { pattern = null; }
    }

    const currentlyRecurring =
      pattern !== null &&
      pattern !== undefined &&
      typeof pattern === 'object' &&
      !!(pattern as any).interval;

    const isRecurringService = currentlyRecurring || willBeRecurring;

    if (isRecurringService) {
      const currentCompletedDates = (existingService.completedDates as string[]) || [];
      updateData.completedDates = currentCompletedDates.includes(completionDate)
        ? currentCompletedDates
        : [...currentCompletedDates, completionDate];
      updateData.status = 'scheduled';
    } else {
      updateData.status = 'completed';
      updateData.completedAt = new Date();
    }

    return await storage.updateService(existingService.id, updateData);
  }

  // ── Mobile API routes ────────────────────────────────────────────────────

  /**
   * GET /api/mobile/services
   * Returns services for a team, filtered by date range.
   *
   * Authorization:
   *   - Managers / superusers may pass any teamId.
   *   - Users with team_member role may only request their own linkedTeamId.
   *
   * Query params:
   *   - teamId: number (required)
   *   - range: 'today' | 'week' | 'month' (default: 'today')
   */
  app.get('/api/mobile/services', isAuthenticated, async (req, res) => {
    try {
      const user = await getUserWithRoles(req);
      const userRoles = user?.roles || '';

      const isManager = userRoles.includes('superuser') || userRoles.includes('manager');

      const rawTeamId = req.query.teamId as string;
      const requestedTeamId = rawTeamId ? parseInt(rawTeamId) : null;

      if (!isManager) {
        // Non-managers may only access their own linked team
        const linkedTeamId = user?.linkedTeamId ?? null;
        if (!linkedTeamId) {
          return res.status(403).json({ message: "No team assigned to this user. Contact a manager." });
        }
        if (requestedTeamId !== null && linkedTeamId !== requestedTeamId) {
          return res.status(403).json({ message: "Access denied: you may only view your own team's services." });
        }
      }

      if (!isManager && (requestedTeamId === null || isNaN(requestedTeamId))) {
        return res.status(400).json({ message: "teamId query parameter is required" });
      }

      const rawRange = req.query.range as string;
      const range: 'today' | 'week' | 'month' =
        rawRange === 'week' ? 'week' :
        rawRange === 'month' ? 'month' :
        'today';

      const mobileServices = await storage.getMobileServices(
        (requestedTeamId !== null && !isNaN(requestedTeamId)) ? requestedTeamId : null,
        range
      );
      res.json(mobileServices);
    } catch (error) {
      console.error("Error fetching mobile services:", error);
      res.status(500).json({ message: "Failed to fetch mobile services" });
    }
  });

  /**
   * GET /api/field-reports/batch
   * Returns hasAdjustments flags for multiple services in a single request.
   * Query param: serviceIds — comma-separated list of service IDs.
   * Returns: Array of { serviceId, hasAdjustments, completionDate }
   */
  app.get('/api/field-reports/batch', isAuthenticated, async (req, res) => {
    try {
      const user = await getUserWithRoles(req);
      const userRoles = user?.roles || '';
      const isManager = userRoles.includes('superuser') || userRoles.includes('manager');
      if (!isManager) {
        return res.status(403).json({ message: "Insufficient permissions" });
      }

      const raw = req.query.serviceIds as string | undefined;
      if (!raw || !raw.trim()) {
        return res.json([]);
      }
      const serviceIds = raw.split(',').map(s => parseInt(s.trim())).filter(n => !isNaN(n));
      if (serviceIds.length === 0) {
        return res.json([]);
      }
      const results = await storage.getFieldReportOccurrenceFlags(serviceIds);
      res.json(results);
    } catch (error) {
      console.error("Error fetching field report batch flags:", error);
      res.status(500).json({ message: "Failed to fetch field report flags" });
    }
  });

  app.get('/api/field-reports', isAuthenticated, async (req, res) => {
    try {
      const user = await getUserWithRoles(req);
      const roles = user?.roles || '';
      if (!roles.includes('superuser') && !roles.includes('manager')) {
        return res.status(403).json({ message: "Insufficient permissions" });
      }
      const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
      const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(req.query.pageSize || '25'), 10) || 25));
      const result = await storage.getFieldReportsPage({
        page,
        pageSize,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      res.json({ ...result, totalPages: Math.max(1, Math.ceil(result.total / result.pageSize)) });
    } catch (error) {
      console.error("Error listing mobile field reports:", error);
      res.status(500).json({ message: "Failed to list field reports" });
    }
  });

  /**
   * POST /api/field-reports
   * Creates or updates a field report for a service occurrence.
   *
   * Authorization: managers/superusers can submit for any service.
   * Team members can only submit for services belonging to their linkedTeamId.
   *
   * Stock deduction is idempotent:
   * Uses the same transactional per-occurrence inventory receipt as web
   * completion. Resubmissions reconcile differences without double deduction.
   *
   * Body: serviceId, completionDate, teamMemberId?, actualConsumables,
    *       teamMemberName, teamSignature, clientSignerName, clientSignature,
    *       photos, notes?
   */
  app.post('/api/field-reports', isAuthenticated, async (req, res) => {
    try {
      const user = await getUserWithRoles(req);
      const userRoles = user?.roles || '';
      const isManager = userRoles.includes('superuser') || userRoles.includes('manager');

      // Validate request body
      const fieldReportBodySchema = z.object({
        serviceId: z.coerce.number().int().positive(),
        completionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "completionDate must be YYYY-MM-DD"),
        startedAt: z.coerce.date(),
        finishedAt: z.coerce.date(),
        teamMemberId: z.coerce.number().int().positive().optional().nullable(),
        actualConsumables: z.array(z.object({
          id: z.coerce.number().int().positive(),
          name: z.string(),
          plannedQty: z.coerce.number().int().min(0),
          actualQty: z.coerce.number().int().min(0),
        })).optional().default([]),
        actualEquipment: z.array(z.object({
          id: z.coerce.number().int().positive(),
          name: z.string(),
          plannedQty: z.coerce.number().int().min(0),
          actualQty: z.coerce.number().int().min(0),
        })).optional().default([]),
        teamMemberName: z.string().trim().max(150).optional().nullable(),
        teamSignature: z.string().optional().nullable(),
        clientSignerName: z.string().trim().max(150).optional().nullable(),
        clientSignature: z.string().optional().nullable(),
        photos: z.array(z.object({
          dataUrl: z.string(),
          comment: z.string().default(''),
          timestamp: z.string(),
        })).optional().default([]),
        notes: z.string().optional().nullable(),
        needsFollowUp: z.boolean().optional().default(false),
      });

      const parseResult = fieldReportBodySchema.safeParse(req.body);
      if (!parseResult.success) {
        return res.status(400).json({ message: "Validation error", errors: parseResult.error.errors });
      }
      const body = parseResult.data;

      // Verify the service exists
      const service = await storage.getService(body.serviceId);
      if (!service) {
        return res.status(404).json({ message: "Service not found" });
      }

      // Object-level authorization: team members may only submit reports for their team's services
      if (!isManager) {
        const linkedTeamId = user?.linkedTeamId ?? null;
        if (!linkedTeamId) {
          return res.status(403).json({ message: "No team assigned to this user. Contact a manager." });
        }
        if (service.teamId !== linkedTeamId) {
          return res.status(403).json({ message: "Access denied: you may only submit reports for your team's services." });
        }
      }

      const actualConsumables = body.actualConsumables || [];
      const actualEquipment = body.actualEquipment || [];
      const hasAdjustments =
        actualConsumables.some(c => c.actualQty !== c.plannedQty) ||
        actualEquipment.some(item => item.actualQty !== item.plannedQty);

      // Check if a field report already exists for this service + date
      const existing = await storage.getFieldReport(body.serviceId, body.completionDate);

      await applyCompletionInventory({
        serviceId: body.serviceId,
        completionDate: body.completionDate,
        consumables: actualConsumables.map(item => ({ id: item.id, quantity: item.actualQty })),
        equipment: actualEquipment.map(item => ({ id: item.id, quantity: item.actualQty })),
        legacyConsumables: existing?.stockDeducted
          ? (existing.actualConsumables || []).map(item => ({ id: item.id, quantity: item.actualQty }))
          : service.status === "completed" || ((service.completedDates as string[]) || []).includes(body.completionDate)
            ? (await storage.getServiceWithStockItems(body.serviceId))?.consumableItems?.map(
              (item: any) => ({ id: item.id, quantity: item.quantity ?? 1 }))
            : undefined,
      });

      let fieldReport;
      if (existing) {
        // UPDATE: apply stock delta vs previous submission (idempotent, no double-deduction)
        // Stock changes are committed with the per-occurrence inventory receipt.

        fieldReport = await storage.updateFieldReport(existing.id, {
          teamMemberId: body.teamMemberId ?? null,
          actualConsumables,
          actualEquipment,
          startedAt: body.startedAt,
          finishedAt: body.finishedAt,
          teamMemberName: body.teamMemberName?.trim() || null,
          teamSignature: body.teamSignature ?? null,
          clientSignerName: body.clientSignerName?.trim() || null,
          clientSignature: body.clientSignature ?? null,
          photos: body.photos || [],
          hasAdjustments,
          needsFollowUp: body.needsFollowUp ?? false,
          notes: body.notes ?? null,
          stockDeducted: true,
        });

        // Also ensure the service status reflects this completion in case a previous
        // attempt created the report but failed before updating the service's completedDates.
        // coreUpdateServiceStatus is idempotent — it won't add the date twice.
        await coreUpdateServiceStatus(service, body.completionDate);
      } else {
        // CREATE: first submission
        // Step A — create the report record first (stockDeducted=true to mark intent)
        fieldReport = await storage.createFieldReport({
          serviceId: body.serviceId,
          completionDate: body.completionDate,
          startedAt: body.startedAt,
          finishedAt: body.finishedAt,
          teamMemberId: body.teamMemberId ?? null,
          actualConsumables,
          actualEquipment,
          teamMemberName: body.teamMemberName?.trim() || null,
          teamSignature: body.teamSignature ?? null,
          clientSignerName: body.clientSignerName?.trim() || null,
          clientSignature: body.clientSignature ?? null,
          photos: body.photos || [],
          hasAdjustments,
          needsFollowUp: body.needsFollowUp ?? false,
          stockDeducted: true,
          notes: body.notes ?? null,
        });

        // Step B — deduct consumable stock via shared helper (same as Step 6 in web completion)
        // Stock was deducted atomically before persisting the report.

        // Step C — update service status via shared helper (same as Steps 2-3 in web completion)
        await coreUpdateServiceStatus(service, body.completionDate);
      }

      // Audit log
      await storage.createAuditLog({
        userId: user?.id,
        action: existing ? 'field_report_updated' : 'field_report_submitted',
        entityType: 'field_report',
        entityId: fieldReport.id,
        metadata: {
          serviceId: body.serviceId,
          completionDate: body.completionDate,
          hasAdjustments,
          consumableCount: actualConsumables.length,
          equipmentCount: actualEquipment.length,
          photoCount: (body.photos || []).length,
        }
      });

      const reportClient = await storage.getClient(service.clientId);
      const reportService = await storage.getServiceWithStockItems(service.id);
      await queueFieldReportEmail(storage, reportService || service, fieldReport, reportClient);
      processPendingFieldReportEmails(storage).catch(error => {
        console.error("[FieldReportEmail] Immediate delivery cycle failed:", error);
      });

      res.status(existing ? 200 : 201).json(fieldReport);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation error", errors: error.errors });
      }
      if (error instanceof CompletionInventoryError) {
        return res.status(409).json({ message: error.message });
      }
      console.error("Error submitting field report:", error);
      res.status(500).json({ message: "Failed to submit field report" });
    }
  });

  /**
   * GET /api/field-reports/:serviceId
   * Retrieves a field report for a given service.
   * Query param: date (YYYY-MM-DD) — if provided, looks up that specific occurrence.
   * Without a date, returns the most recent report for that service.
   *
   * Authorization: managers/superusers may access any service's reports.
   * Team members may only access reports for their team's services.
   */
  app.get('/api/field-reports/:serviceId', isAuthenticated, async (req, res) => {
    try {
      const user = await getUserWithRoles(req);
      const userRoles = user?.roles || '';
      const isManager = userRoles.includes('superuser') || userRoles.includes('manager');

      const serviceId = parseInt(req.params.serviceId);
      if (isNaN(serviceId)) {
        return res.status(400).json({ message: "Invalid serviceId" });
      }

      // Object-level authorization
      if (!isManager) {
        const linkedTeamId = user?.linkedTeamId ?? null;
        if (!linkedTeamId) {
          return res.status(403).json({ message: "No team assigned to this user. Contact a manager." });
        }
        const service = await storage.getService(serviceId);
        if (!service || service.teamId !== linkedTeamId) {
          return res.status(403).json({ message: "Access denied: you may only view reports for your team's services." });
        }
      }

      const date = req.query.date as string | undefined;

      if (date) {
        const report = await storage.getFieldReport(serviceId, date);
        if (!report) {
          return res.status(404).json({ message: "Field report not found" });
        }
        const emailDelivery = await storage.getFieldReportEmailDelivery(serviceId, report.completionDate);
        const service = await storage.getService(serviceId);
        const client = service ? await storage.getClient(service.clientId) : undefined;
        return res.json({
          ...report,
          emailDelivery: emailDelivery ?? null,
          currentRecipientEmail: client?.email?.trim() || null,
        });
      }

      // Without a date, return the latest report for this service
      const report = await storage.getLatestFieldReport(serviceId);
      if (!report) {
        return res.status(404).json({ message: "No field reports found for this service" });
      }
      const emailDelivery = await storage.getFieldReportEmailDelivery(serviceId, report.completionDate);
      const service = await storage.getService(serviceId);
      const client = service ? await storage.getClient(service.clientId) : undefined;
      res.json({
        ...report,
        emailDelivery: emailDelivery ?? null,
        currentRecipientEmail: client?.email?.trim() || null,
      });
    } catch (error) {
      console.error("Error fetching field report:", error);
      res.status(500).json({ message: "Failed to fetch field report" });
    }
  });

  /**
   * POST /api/field-reports/:serviceId/resend-email
   * Manually resends a failed or blocked client report.
   * Managers must confirm the current recipient in the request body.
   */
  app.post('/api/field-reports/:serviceId/resend-email', isAuthenticated, async (req, res) => {
    try {
      const user = await getUserWithRoles(req);
      const userRoles = user?.roles || '';
      const isManager = userRoles.includes('superuser') || userRoles.includes('manager');
      if (!isManager) {
        return res.status(403).json({ message: "Only managers can resend service reports" });
      }

      const serviceId = Number.parseInt(req.params.serviceId, 10);
      if (!Number.isInteger(serviceId) || serviceId <= 0) {
        return res.status(400).json({ message: "Invalid serviceId" });
      }

      const parseResult = fieldReportEmailResendSchema.safeParse(req.body);
      if (!parseResult.success) {
        return res.status(400).json({ message: "Validation error", errors: parseResult.error.errors });
      }
      const { completionDate, recipientEmail } = parseResult.data;

      const service = await storage.getService(serviceId);
      const report = await storage.getFieldReport(serviceId, completionDate);
      if (!service || !report) {
        return res.status(404).json({ message: "Field report not found" });
      }

      const client = await storage.getClient(service.clientId);
      const currentRecipient = client?.email?.trim() || null;
      if (!currentRecipient || !isValidClientEmail(currentRecipient)) {
        return res.status(400).json({ message: "The client must have a valid email address before resending" });
      }
      if (currentRecipient.toLowerCase() !== recipientEmail.toLowerCase()) {
        return res.status(409).json({ message: "The client recipient has changed. Review the current address and try again." });
      }

      const delivery = await storage.getFieldReportEmailDelivery(serviceId, completionDate);
      if (!delivery) {
        return res.status(404).json({ message: "No email delivery record exists for this report" });
      }
      const resendableStatuses = ["failed", "blocked_missing_recipient", "blocked_invalid_recipient"];
      if (!resendableStatuses.includes(delivery.status)) {
        return res.status(409).json({
          message: delivery.status === "sent"
            ? "This report has already been sent"
            : "This report can only be resent after a failed or blocked delivery",
          emailDelivery: delivery,
        });
      }

      await storage.createAuditLog({
        userId: user?.id,
        action: "field_report_email_resend_requested",
        entityType: "field_report_email_delivery",
        entityId: delivery.id,
        metadata: {
          serviceId,
          completionDate,
          recipientEmail: currentRecipient,
          previousStatus: delivery.status,
          previousAttempts: delivery.attempts,
        },
      });

      try {
        await resendFieldReportEmail(storage, delivery.id, currentRecipient);
      } catch (error) {
        const failedDelivery = await storage.getFieldReportEmailDelivery(serviceId, completionDate);
        await storage.createAuditLog({
          userId: user?.id,
          action: "field_report_email_resend_failed",
          entityType: "field_report_email_delivery",
          entityId: delivery.id,
          metadata: {
            serviceId,
            completionDate,
            recipientEmail: currentRecipient,
            error: error instanceof Error ? error.message.slice(0, 1000) : String(error).slice(0, 1000),
            attempts: failedDelivery?.attempts,
          },
        });
        return res.status(502).json({
          message: "The service report could not be resent",
          emailDelivery: failedDelivery ?? null,
        });
      }

      const sentDelivery = await storage.getFieldReportEmailDelivery(serviceId, completionDate);
      await storage.createAuditLog({
        userId: user?.id,
        action: "field_report_email_resend_succeeded",
        entityType: "field_report_email_delivery",
        entityId: delivery.id,
        metadata: {
          serviceId,
          completionDate,
          recipientEmail: currentRecipient,
          attempts: sentDelivery?.attempts,
          providerMessageId: sentDelivery?.providerMessageId,
        },
      });
      return res.json({ emailDelivery: sentDelivery ?? null });
    } catch (error) {
      console.error("Error resending field report email:", error);
      return res.status(500).json({ message: "Failed to resend field report email" });
    }
  });

  // --- Admin: Backup & Restore endpoints ---

  // List available backups (superuser only)
  app.get("/api/admin/backups", isAuthenticated, requireRole("superuser"), async (req, res) => {
    try {
      const { exec } = await import("child_process");
      const { promisify } = await import("util");
      const execAsync = promisify(exec);

      const backupDir = "/opt/sitesensei/backups";
      const globPattern = `${backupDir}/sitesensei-*.sql.gz`;

      const { stdout } = await execAsync(`ls -1 ${globPattern} 2>/dev/null || echo ""`);
      if (!stdout.trim()) {
        return res.json({ backups: [], totalCount: 0, totalSize: "0 B" });
      }

      const files = stdout.trim().split("\n").filter(Boolean).reverse(); // newest first

      const backups = files.map((filePath) => {
        const filename = filePath.split("/").pop() || "";
        const dateMatch = filename.match(/sitesensei-(\d{4}-\d{2}-\d{2})\.sql\.gz/);
        const date = dateMatch ? dateMatch[1] : filename;
        return { date, filename, filePath };
      });

      // Get file sizes in parallel
      const sizedBackups = await Promise.all(
        backups.map(async (b) => {
          try {
            const { stdout: sizeOut } = await execAsync(`stat -c %s "${b.filePath}"`);
            const bytes = parseInt(sizeOut.trim(), 10);
            return {
              date: b.date,
              filename: b.filename,
              size: formatBytes(bytes),
              sizeBytes: bytes,
            };
          } catch {
            return { date: b.date, filename: b.filename, size: "unknown", sizeBytes: 0 };
          }
        })
      );

      const totalBytes = sizedBackups.reduce((sum, b) => sum + b.sizeBytes, 0);
      res.json({
        backups: sizedBackups,
        totalCount: sizedBackups.length,
        totalSize: formatBytes(totalBytes),
      });
    } catch (error) {
      console.error("Error listing backups:", error);
      res.status(500).json({ message: "Failed to list backups" });
    }
  });

  // Restore from a backup (superuser only)
  app.post("/api/admin/restore", isAuthenticated, requireRole("superuser"), async (req, res) => {
    try {
      const { date } = req.body as { date?: string };
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ message: "Invalid date format. Use YYYY-MM-DD." });
      }

      const { exec } = await import("child_process");
      const { promisify } = await import("util");
      const execAsync = promisify(exec);

      const backupDir = "/opt/sitesensei/backups";
      const backupFile = `${backupDir}/sitesensei-${date}.sql.gz`;

      // Verify file exists
      try {
        await execAsync(`test -f "${backupFile}"`);
      } catch {
        return res.status(404).json({ message: `Backup for ${date} not found.` });
      }

      // Read DATABASE_URL from .env
      const { stdout: envOut } = await execAsync(`grep "^DATABASE_URL=" /opt/sitesensei/.env | head -1`);
      const databaseUrl = envOut.replace("DATABASE_URL=", "").trim().replace(/^['"]/, "").replace(/['"]$/g, "");
      if (!databaseUrl) {
        return res.status(500).json({ message: "DATABASE_URL not found in .env" });
      }

      // 1. Take a pre-restore safety snapshot
      const timestamp = new Date().toISOString().replace(/[:T]/g, "-").split(".")[0];
      const safetyFile = `${backupDir}/pre-restore-${timestamp}.sql.gz`;
      try {
        await execAsync(`pg_dump "${databaseUrl}" | gzip > "${safetyFile}"`);
        console.log(`[RESTORE] Pre-restore safety snapshot: ${safetyFile}`);
      } catch (e) {
        return res.status(500).json({ message: "Failed to create safety snapshot before restore." });
      }

      // 2. Run the restore
      console.log(`[RESTORE] Restoring from ${backupFile}...`);
      await execAsync(`gunzip -c "${backupFile}" | psql "${databaseUrl}"`);
      console.log(`[RESTORE] Restore completed from ${backupFile}`);

      // Audit log
      const user = await getUserWithRoles(req);
      await storage.createAuditLog({
        userId: user?.id,
        action: "restore",
        entityType: "database",
        entityId: 0,
        metadata: { date, safetyFile },
      });

      res.json({ success: true, message: `Database restored to ${date}.` });
    } catch (error: any) {
      console.error("Error restoring database:", error);
      res.status(500).json({ message: "Restore failed." });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${sizes[i]}`;
}