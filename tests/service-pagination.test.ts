import assert from "node:assert/strict";
import { test } from "node:test";

// Importing the storage module initializes the database client. The query
// builder is replaced in these tests, so no network connection is made.
process.env.DATABASE_URL ??= "postgres://service-pagination-test.invalid/test";

const { createServicesListHandler } = await import("../server/routes");
const { DatabaseStorage } = await import("../server/storage");
const { db } = await import("../server/db");
const mutableDb = db as any;

const originalSelect = mutableDb.select;

type ServiceRow = {
  service: { id: number; installationDate: Date };
  client: null;
  team: null;
};

function installServicePageSelectMock(rows: ServiceRow[], total: number) {
  const calls: Array<{
    isCount: boolean;
    whereClause: unknown;
    limit?: number;
    offset?: number;
    orderByArgs?: unknown[];
  }> = [];

  mutableDb.select = (selection: Record<string, unknown>) => {
    const call = {
      isCount: "count" in selection,
      whereClause: undefined as unknown,
      limit: undefined as number | undefined,
      offset: undefined as number | undefined,
      orderByArgs: undefined as unknown[] | undefined,
    };
    calls.push(call);

    const query = {
      from() {
        return query;
      },
      leftJoin() {
        return query;
      },
      where(whereClause: unknown) {
        call.whereClause = whereClause;
        return query;
      },
      orderBy(...args: unknown[]) {
        call.orderByArgs = args;
        return query;
      },
      limit(value: number) {
        call.limit = value;
        return query;
      },
      offset(value: number) {
        call.offset = value;
        return query;
      },
      then(
        resolve: (value: unknown) => unknown,
        reject: (reason: unknown) => unknown,
      ) {
        const value = call.isCount
          ? [{ count: String(total) }]
          : rows.slice(call.offset ?? 0, (call.offset ?? 0) + (call.limit ?? rows.length));
        return Promise.resolve(value).then(resolve, reject);
      },
    };

    return query;
  };

  return calls;
}

function serviceRow(id: number): ServiceRow {
  return {
    service: {
      id,
      installationDate: new Date(`2026-01-${String(id).padStart(2, "0")}T00:00:00.000Z`),
    },
    client: null,
    team: null,
  };
}

function responseRecorder() {
  let body: unknown;
  let statusCode = 200;

  return {
    response: {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(value: unknown) {
        body = value;
        return this;
      },
    },
    get body() {
      return body;
    },
    get statusCode() {
      return statusCode;
    },
  };
}

test.after(() => {
  mutableDb.select = originalSelect;
});

test("service list API forwards pagination, search, team, tag, and date filters", async () => {
  let receivedOptions: Record<string, unknown> | undefined;
  const result = {
    services: [],
    total: 49,
    page: 2,
    pageSize: 24,
    totalPages: 3,
  };
  const serviceStorage = {
    getServicesPage: async (options: Record<string, unknown>) => {
      receivedOptions = options;
      return result;
    },
    searchServices: async () => [],
    getServicesByStatus: async () => [],
    getServicesForDate: async () => [],
    getServices: async () => [],
  };
  const handler = createServicesListHandler(serviceStorage);
  const recorder = responseRecorder();

  await handler(
    {
      query: {
        page: "2",
        pageSize: "24",
        search: "  Acme  ",
        teamId: "7",
        tag: "Hygiene",
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        includeStockSummary: "false",
      },
    } as any,
    recorder.response as any,
  );

  assert.equal(recorder.statusCode, 200);
  assert.deepEqual(recorder.body, result);
  assert.ok(receivedOptions);
  assert.equal(receivedOptions.page, 2);
  assert.equal(receivedOptions.pageSize, 24);
  assert.equal(receivedOptions.search, "  Acme  ");
  assert.equal(receivedOptions.teamId, 7);
  assert.equal(receivedOptions.tag, "Hygiene");
  assert.deepEqual(receivedOptions.startDate, new Date("2026-01-01"));
  assert.deepEqual(receivedOptions.endDate, new Date("2026-01-31"));
  assert.equal(receivedOptions.includeStockSummary, false);
  assert.equal(result.totalPages, 3);
});

test("paginated service storage uses bounded queries and omits stock summaries when disabled", async () => {
  const rows = [serviceRow(5), serviceRow(4), serviceRow(3), serviceRow(2), serviceRow(1)];
  const calls = installServicePageSelectMock(rows, rows.length);
  const storage = new DatabaseStorage();

  const result = await storage.getServicesPage({
    page: 2,
    pageSize: 2,
    includeStockSummary: false,
  });

  assert.deepEqual(result.services.map(service => service.id), [3, 2]);
  assert.equal(result.total, 5);
  assert.equal(result.page, 2);
  assert.equal(result.pageSize, 2);
  assert.equal(result.totalPages, 3);
  assert.equal(calls.length, 2, "stock queries must not run when stock summaries are disabled");

  const resultQuery = calls.find(call => !call.isCount);
  assert.ok(resultQuery);
  assert.equal(resultQuery.limit, 2);
  assert.equal(resultQuery.offset, 2);
  assert.equal(resultQuery.orderByArgs?.length, 2);
  assert.ok(result.services.every(service => !("stockSummary" in service)));
});

test("moving from the first service page to an older page preserves database ordering", async () => {
  const rows = [serviceRow(5), serviceRow(4), serviceRow(3), serviceRow(2), serviceRow(1)];
  const calls = installServicePageSelectMock(rows, rows.length);
  const storage = new DatabaseStorage();

  const firstPage = await storage.getServicesPage({
    page: 1,
    pageSize: 2,
    includeStockSummary: false,
  });
  const olderPage = await storage.getServicesPage({
    page: 3,
    pageSize: 2,
    includeStockSummary: false,
  });

  assert.deepEqual(firstPage.services.map(service => service.id), [5, 4]);
  assert.deepEqual(olderPage.services.map(service => service.id), [1]);
  assert.deepEqual(
    calls.filter(call => !call.isCount).map(call => call.offset),
    [0, 4],
  );
});