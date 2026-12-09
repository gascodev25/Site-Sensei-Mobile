export interface HelpTopic {
  title: string;
  keywords: string[];
  content: string[];
}

export interface HelpSection {
  title: string;
  summary: string;
  topics: HelpTopic[];
}

// Keep this manual aligned with the live menu, screens, and workflow rules.
export const helpSections: HelpSection[] = [
  {
    title: "Getting started",
    summary: "Sign in, understand access levels, and learn the operating sequence.",
    topics: [
      {
        title: "Sign in and find your way around",
        keywords: ["login", "navigation", "account", "menu"],
        content: [
          "Sign in with the account supplied by your administrator. The website opens on the Dashboard. Use the top navigation to open Dashboard, Clients, Services, Inventory, Teams, Warehouse, Reports, and Invoicing. Tutorial & Help is available to all signed-in users.",
          "Users with manager or superuser access also see Users. Only superusers see Settings and its database backup and restore controls. Your access level determines which actions and pages are available.",
        ],
      },
      {
        title: "Recommended workflow from setup to service",
        keywords: ["methodology", "workflow", "sequence", "process"],
        content: [
          "1. Add accurate client records, including the service address and contact details.",
          "2. Set up consumables and equipment in Inventory, then create templates when the same equipment setup will be reused.",
          "3. Create teams and team members, and assign members to teams.",
          "4. Schedule a service against the correct client, team, date, service type, equipment, and planned consumables. Choose once-off for a single visit or a contract schedule for recurring visits.",
          "5. Check the Warehouse forecast and low-stock list, then prepare the stock and equipment needed for upcoming work.",
          "6. The field team completes the assigned visit in the mobile app and submits actual usage, signatures, photos, and notes.",
          "7. Managers review completion and field reports, arrange follow-up visits when needed, and use Reports or Invoicing to review and export records.",
          "Keep client addresses, stock codes, quantities, dates, team assignments, and service schedules accurate. These records feed field instructions, warehouse forecasts, and reports.",
        ],
      },
      {
        title: "Search, edit, and safe record handling",
        keywords: ["search", "edit", "delete", "records"],
        content: [
          "Most management pages have a search field and edit controls on each record. Search by the name, address, code, or other visible fields where supported. Save an edit before leaving the form.",
          "Deleting a record can affect linked work or historical context. Check whether a client, item, or team is still used by services before deleting it. Database restore in Settings is more destructive: it replaces current data with an earlier backup and cannot be undone from the restore screen.",
        ],
      },
    ],
  },
  {
    title: "Dashboard",
    summary: "Use the overview to spot work, stock, and service issues that need attention.",
    topics: [
      {
        title: "Read the dashboard",
        keywords: ["overview", "kpi", "alerts", "status"],
        content: [
          "The Dashboard summarizes operational activity such as services, team status, stock levels, recent work, and contract alerts. Select a card or alert when it offers a drill-down to see the underlying records.",
          "Treat the dashboard as an overview, not as the source for changing a record. Open the relevant page—Services, Warehouse, Inventory, or Teams—to investigate and make updates.",
        ],
      },
    ],
  },
  {
    title: "Clients",
    summary: "Create and maintain the customer and site details used by service visits.",
    topics: [
      {
        title: "Create or edit a client",
        keywords: ["customer", "site", "address", "contact", "phone", "email"],
        content: [
          "Open Clients and choose Add New Client. Enter the client name and the best available site address, contact person, telephone number, email, and city. Save the record. Use the search field to find a client by name, address, email, or city.",
          "Use Edit on a client card to correct details. The service tile and generated service report use the client’s saved address and name, so enter a real street address rather than relying only on city or area.",
        ],
      },
      {
        title: "Import clients and avoid duplicates",
        keywords: ["bulk upload", "csv", "import", "duplicate"],
        content: [
          "Use the client upload option when importing a prepared client list. Check the upload format expected by the dialog and ensure required names and identifying details are present.",
          "Search for the client before importing or creating another record. Review the results after upload and correct missing or inconsistent addresses on the client record.",
        ],
      },
    ],
  },
  {
    title: "Inventory",
    summary: "Manage equipment, consumables, reusable equipment templates, and stock identifiers.",
    topics: [
      {
        title: "Create and edit equipment",
        keywords: ["equipment", "asset", "stock code", "barcode", "qr", "quantity"],
        content: [
          "Open Inventory and select the Equipment tab. Choose Add Equipment and enter the equipment name and unique stock code. Add price, stock and minimum-stock values where relevant, current status, and barcode or QR details if used.",
          "Choose an Equipment Template to start with its common consumables, or choose a custom setup and select required consumables yourself. Selected consumables are shown above the full selection list; review quantities and remove anything that does not apply before saving.",
          "Use Edit to update an existing equipment record. Check its current status and service assignments before changing stock details. Equipment status and service assignments are reflected in warehouse tracking.",
        ],
      },
      {
        title: "Create and edit consumables",
        keywords: ["consumable", "supplies", "stock", "minimum", "low stock"],
        content: [
          "Open Inventory and select Consumables, then choose Add Consumable. Enter the consumable name and unique stock code. Add price, current stock, minimum stock level, barcode, or QR code as needed.",
          "Use Edit to keep item details and stock thresholds accurate. The Warehouse page highlights items at or below the configured minimum. A low-stock indicator is a prompt to review and replenish stock; it is not a purchase order.",
        ],
      },
      {
        title: "Use equipment templates",
        keywords: ["template", "required consumables", "linked", "preset"],
        content: [
          "Templates store a reusable set of equipment-related consumables. In Inventory, open Templates to create, edit, or remove a template. Give it a clear name and select its required consumables.",
          "When creating or editing equipment, selecting a template preselects its common consumables. Review the selected items and quantities for that specific equipment; you can adjust the selections before saving.",
          "A template is a starting point for equipment setup. Changing a template later does not automatically mean that every existing equipment item should be changed; check the equipment record and service needs.",
        ],
      },
      {
        title: "Read stock codes and item status",
        keywords: ["stock code", "status", "in warehouse", "in field"],
        content: [
          "Stock codes identify inventory records and should be consistent and unique. Use them to distinguish similar item names in search, reports, and warehouse lists.",
          "Equipment status indicates where an item is tracked, such as in the warehouse or in the field. Follow the service assignment and return workflow rather than changing a status just to make a count appear correct.",
        ],
      },
    ],
  },
  {
    title: "Services",
    summary: "Schedule one-off work and recurring contracts, then track each visit through completion.",
    topics: [
      {
        title: "Create a once-off service",
        keywords: ["once-off", "one-time", "schedule", "visit", "installation"],
        content: [
          "Open Services and choose Schedule New Service. Select the client and service date, assign a team, and choose the service type and tag. Add priority, duration, equipment, and planned consumables, then save.",
          "A once-off service represents one scheduled visit. Verify the client’s address, team, equipment, and planned quantities before saving because these details guide field work and warehouse preparation.",
        ],
      },
      {
        title: "Create a recurring service contract",
        keywords: ["recurring", "contract", "frequency", "interval", "series"],
        content: [
          "In the service form, choose the contract/recurring service option, set the contract term and visit frequency, then add the team, equipment, and consumables. Confirm the first scheduled date and save.",
          "Recurring schedules produce future visits according to the selected interval. When editing a recurring service, read the scope prompt carefully: some changes apply to one occurrence, while series changes affect future visits. Use the forward-from-date option only when you intend to split or revise the future schedule.",
          "Review the calendar after changing dates or recurrence so the planned visits appear when expected. A cancelled or completed occurrence is not the same as removing the whole contract.",
        ],
      },
      {
        title: "Find and manage scheduled services",
        keywords: ["calendar", "list", "filter", "team", "tag", "follow-up", "reschedule"],
        content: [
          "Use List View for service tiles and Calendar View to see work by date. Search by client, status, or service type. Filter by team, service tag, date range, or follow-up status where available.",
          "Use the service card actions to open a report, mark a visit complete, edit it, or delete it. When rescheduling recurring work, check whether the change applies only to one visit or to the remaining series.",
          "The follow-up filter helps managers find visits that need another appointment. Create the follow-up service from the relevant visit so it is linked to the original work, then confirm that the new appointment has the right client, team, date, and materials.",
        ],
      },
      {
        title: "Complete or reverse a service in the website",
        keywords: ["complete", "completed", "reopen", "status"],
        content: [
          "Use the completion control on the service tile to mark the selected visit complete. Confirm the correct occurrence date, especially for recurring work. The visit’s status and related summaries update.",
          "If a visit was marked complete by mistake, use the completion control again to revert it to scheduled when that action is available. Verify the correct visit and date before changing status.",
          "For mobile submissions, review the field report for actual quantities, signatures, photos, notes, and any adjustments. Use the service’s Field Report panel when you need the detailed submission.",
        ],
      },
      {
        title: "Create a follow-up visit",
        keywords: ["follow-up", "adjustment", "revisit", "new service"],
        content: [
          "When work needs another visit, use the follow-up action from the relevant service and enter the follow-up date, team, and work details. Confirm that the new visit appears in Services and is linked to the original service.",
          "If the follow-up flag remains visible after creating or changing a visit, refresh the service list and verify the linked follow-up record. Managers can use the follow-up filter to review outstanding cases.",
        ],
      },
    ],
  },
  {
    title: "Teams and users",
    summary: "Organize field staff into service teams and grant the correct account access.",
    topics: [
      {
        title: "Create teams and team members",
        keywords: ["team", "staff", "member", "assignment", "skills"],
        content: [
          "Open Teams. Use Service Teams to create a team, edit its name, and assign team members. Use the team member area to add or update each person and their relevant details.",
          "Assigning members connects the people who perform field work to a service team. Check the active assignments before removing a member or team because scheduled service planning depends on accurate team data.",
        ],
      },
      {
        title: "Create users and connect a field user to a team",
        keywords: ["users", "account", "role", "manager", "superuser", "linked team", "login"],
        content: [
          "Managers and superusers can open Users to create or edit sign-in accounts and choose an appropriate role. Grant only the access needed for the person’s work.",
          "For a field user to see assigned services in the mobile app, edit that user and set Linked Team to the correct service team. Without a linked team, the mobile app cannot show the team’s assigned work.",
          "User accounts control sign-in and permissions. Team members are the operational people assigned to teams; keep the user-to-team link and the team’s member assignments consistent.",
        ],
      },
    ],
  },
  {
    title: "Warehouse",
    summary: "Prepare equipment and consumables for services and monitor upcoming demand.",
    topics: [
      {
        title: "Check equipment and consumable stock",
        keywords: ["warehouse", "stock control", "in warehouse", "in field", "minimum"],
        content: [
          "Open Warehouse and use the Equipment and Consumables tabs to review stock counts and minimum levels. Summary cards open lists of equipment in the warehouse, equipment in the field, and low-stock items.",
          "If a number looks wrong, check the underlying Inventory record and related service assignment or return state. Use the warehouse tables as a monitoring view; update the source record through the appropriate service or inventory workflow.",
        ],
      },
      {
        title: "Prepare equipment for a service and record returns",
        keywords: ["issue", "assign", "return", "field", "equipment movement"],
        content: [
          "Check upcoming Services and the warehouse equipment list before dispatch. Service assignments track equipment used for field work. When equipment comes back, use the return action on the relevant warehouse item so its state returns to warehouse tracking.",
          "Do not mark an item returned until it has physically come back. If a return action is unavailable or the counts disagree, check the service assignment and item status rather than creating a duplicate equipment record.",
        ],
      },
      {
        title: "Use the stock forecast and exports",
        keywords: ["forecast", "weekly", "daily", "team filter", "csv", "excel", "export"],
        content: [
          "Open Weekly Forecast to review planned consumable demand based on scheduled services. Choose a start date and, where available, a team filter. Use the weekly, daily, or monthly breakdowns to plan picking and replenishment.",
          "Forecast quantities are based on service schedules and their planned consumables. A forecast is a planning estimate, not proof that stock has been issued or consumed. Update service plans when requirements change.",
          "Use the Reports tab to review warehouse information and the export buttons to download supported CSV or Excel files. Check your date and team filters before exporting.",
        ],
      },
    ],
  },
  {
    title: "Reports and invoicing",
    summary: "Review submitted service records, export operational data, and track invoice status.",
    topics: [
      {
        title: "Review and download mobile service reports",
        keywords: ["field report", "service completion report", "pdf", "mobile", "signature", "photos"],
        content: [
          "Open Reports and choose Mobile Service Reports to search submitted field reports by client, staff member, or service type. Open a report to inspect its details or download its PDF.",
          "A service completion report can include the company name, company address and logo, client name and address, equipment serviced, planned and actual quantities, consumables used, and field completion details. Check the client and company details in their source records if a report header is wrong.",
          "A missing report message means no field report has been submitted for that visit. Confirm the correct service and occurrence before concluding that a team did not submit work.",
        ],
      },
      {
        title: "Filter and export service reports",
        keywords: ["report", "invoicing report", "filters", "interval", "export", "pdf", "csv"],
        content: [
          "Use Reports filters to choose date range, service interval, team, and invoice status, and search by client or service type. Review the filtered records and totals before exporting.",
          "Use the available CSV or PDF export for the report you need. An export reflects the current filters, so clear or adjust filters when expected records are missing.",
        ],
      },
      {
        title: "Track invoices",
        keywords: ["invoicing", "invoice status", "invoiced", "not invoiced"],
        content: [
          "Open Invoicing to review service billing records and their invoiced or not-invoiced status. Use available filters and record actions to update the status after following your organization’s billing process.",
          "Invoicing status is a tracking aid; it does not itself issue an invoice or collect payment. Verify the service and billing details against your accounting process before marking work invoiced.",
        ],
      },
    ],
  },
  {
    title: "Field mobile app",
    summary: "Field teams use the Android app to find assigned visits and submit completion details.",
    topics: [
      {
        title: "Sign in and find assigned services",
        keywords: ["android", "mobile", "login", "today", "week", "month", "team"],
        content: [
          "Sign in with the field user’s account. The app lists services assigned to that user’s Linked Team and provides Today, This Week, and This Month views. If the list is empty, check the date range, service assignment, user’s linked team, and account access in the website.",
          "Open a service for its details. Use the map and call shortcuts when available to navigate to the saved client address or contact the client. Start Service when you are ready to begin the visit.",
        ],
      },
      {
        title: "Complete and submit a field report",
        keywords: ["consumables", "actual quantity", "team signature", "client signature", "photos", "notes", "submit"],
        content: [
          "The completion form guides the field user through a five-step process: record actual consumables, capture the team signature, capture the client signature, add photos, and review before submitting.",
          "Enter the quantities actually used, not just the planned amounts. Review any differences carefully. Capture clear signatures and useful photos, and add notes that explain work performed, access issues, damage, or required follow-up.",
          "Review the details before submitting. Wait for the success confirmation before leaving the app. The report is then available to managers in Reports and on the service’s field report panel.",
        ],
      },
      {
        title: "Troubleshoot a missing service or failed submission",
        keywords: ["sync", "no services", "upload", "internet", "team assignment"],
        content: [
          "If no service appears, confirm the visit is scheduled for the selected date range and assigned to the field user’s linked team. Ask a manager to check the user’s Linked Team and service team assignment.",
          "If submission does not complete, check the device’s connection and reopen the service to see whether a success confirmation appeared. Avoid repeatedly submitting if a report may already have been accepted; ask a manager to check Mobile Service Reports first.",
        ],
      },
    ],
  },
  {
    title: "Settings and frequently asked questions",
    summary: "Understand backups, restore safeguards, and common operational questions.",
    topics: [
      {
        title: "Backup and restore",
        keywords: ["settings", "backup", "restore", "database", "superuser"],
        content: [
          "Settings is available to superusers. The Backup & Restore panel lists stored nightly backups and their dates and sizes. Select a backup date to start the two-step restore confirmation.",
          "A restore replaces all current database data with the selected backup. Review the date carefully, continue only when authorized, then type RESTORE exactly to confirm. A safety snapshot is taken before restore, but restoring still changes the live data and should be treated as a last resort.",
        ],
      },
      {
        title: "Why does a client tile say Location not specified?",
        keywords: ["location not specified", "address", "client tile", "city"],
        content: [
          "Open Clients, search for the client, and edit its saved street address. A city name by itself may not provide a usable service location. Save the full site address, then refresh the service view.",
        ],
      },
      {
        title: "Why does a mobile user see no services?",
        keywords: ["no services", "linked team", "mobile", "assignment"],
        content: [
          "Check that the user has a Linked Team in Users, that the visit is assigned to that same team, and that the visit falls within the selected Today, This Week, or This Month range.",
        ],
      },
      {
        title: "Why do warehouse counts or forecasts differ?",
        keywords: ["counts", "forecast", "planned", "actual", "stock"],
        content: [
          "Warehouse counts, forecasts, planned service quantities, and field-reported actual quantities represent different things. Confirm the service plan, inventory record, return state, and submitted field report before changing stock values.",
        ],
      },
      {
        title: "Where should I report an inaccurate instruction?",
        keywords: ["manual", "help", "incorrect", "feature update", "feedback"],
        content: [
          "If the screen has changed or an instruction no longer matches the workflow, report the page and action that differ to the system administrator. The help topics are maintained with the application and should be updated whenever menus, fields, permissions, or workflow behavior changes.",
        ],
      },
    ],
  },
];
