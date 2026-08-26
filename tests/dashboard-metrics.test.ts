import assert from "node:assert/strict";
import { test } from "node:test";

// Importing the storage module initializes the database client, so provide a
// harmless URL before dynamically importing it. Every database method used by
// these tests is replaced below; no network connection is made.
process.env.DATABASE_URL ??= "postgres://dashboard-test.invalid/test";

const { DatabaseStorage } = await import("../server/storage");
const { db } = await import("../server/db");
const mutableDb = db as any;

const originalDbMethods = {
  select: mutableDb.select,
  update: mutableDb.update,
};

function queryResult<T>(result: T) {
  const query = {
    from() {
      return query;
    },
    where() {
      return query;
    },
    orderBy() {
      return query;
    },
    then(
      resolve: (value: T) => unknown,
      reject: (reason: unknown) => unknown,
    ) {
      return Promise.resolve(result).then(resolve, reject);
    },
  };

  return query;
}

function installDashboardSelectMock() {
  let selectCallCount = 0;

  mutableDb.select = () => {
    selectCallCount += 1;
    // The dashboard should make exactly these four reads per cache miss:
    // services for missed occurrences, one consolidated service summary,
    // low-stock consumables, and equipment currently in the field.
    switch ((selectCallCount - 1) % 4) {
      case 0:
        return queryResult([]);
      case 1:
        return queryResult([{
          servicesToday: "2",
          activeContracts: "4",
          completedThisMonth: "3",
          totalThisMonth: "5",
          pendingFollowUps: "1",
        }]);
      case 2:
        return queryResult([{ count: "2" }]);
      case 3:
        return queryResult([{ count: "7" }]);
    }
  };

  return () => selectCallCount;
}

function installUpdateMock() {
  mutableDb.update = () => ({
    set() {
      return this;
    },
    where() {
      return this;
    },
    returning: async () => [{
      id: 1,
      status: "scheduled",
    }],
  });
}

async function assertUpdateInvalidatesDashboardCache(
  mutate: (storage: InstanceType<typeof DatabaseStorage>) => Promise<unknown>,
) {
  const getSelectCallCount = installDashboardSelectMock();
  installUpdateMock();
  const storage = new DatabaseStorage();

  await storage.getDashboardMetrics();
  assert.equal(getSelectCallCount(), 4, "first dashboard read should use four queries");

  await storage.getDashboardMetrics();
  assert.equal(getSelectCallCount(), 4, "a warm cache should avoid database reads");

  await mutate(storage);
  await storage.getDashboardMetrics();
  assert.equal(
    getSelectCallCount(),
    8,
    "an update should invalidate the dashboard cache and trigger one refresh",
  );
}

test.after(() => {
  mutableDb.select = originalDbMethods.select;
  mutableDb.update = originalDbMethods.update;
});

test("dashboard metrics preserve their numeric API contract and values", async () => {
  const getSelectCallCount = installDashboardSelectMock();
  const storage = new DatabaseStorage();

  const metrics = await storage.getDashboardMetrics();

  assert.deepEqual(metrics, {
    servicesToday: 2,
    missedServices: 0,
    lowStockItems: 2,
    expiringContracts: 5,
    equipmentInField: 7,
    activeContracts: 4,
    completionRate: 60,
    monthlyRevenue: 24760,
    pendingFollowUps: 1,
  });
  for (const [name, value] of Object.entries(metrics)) {
    assert.equal(typeof value, "number", `${name} must remain numeric`);
  }
  assert.equal(
    getSelectCallCount(),
    4,
    "a dashboard cache miss must stay within the four-query budget",
  );

  await storage.getDashboardMetrics();
  assert.equal(getSelectCallCount(), 4, "a warm cache should avoid extra queries");
});

test("service updates invalidate the dashboard summary cache", async () => {
  await assertUpdateInvalidatesDashboardCache((storage) =>
    storage.updateService(1, { status: "scheduled" }),
  );
});

test("equipment updates invalidate the dashboard summary cache", async () => {
  await assertUpdateInvalidatesDashboardCache((storage) =>
    storage.updateEquipment(1, { status: "in_field" }),
  );
});

test("consumable updates invalidate the dashboard summary cache", async () => {
  await assertUpdateInvalidatesDashboardCache((storage) =>
    storage.updateConsumable(1, { currentStock: 10 }),
  );
});