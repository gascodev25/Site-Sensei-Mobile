import assert from "node:assert/strict";
import { test } from "node:test";
import { createInventoryPool } from "../server/db";
import { quantityDeltas, templateUsageQuantities, applyCompletionInventoryWithConnection } from "../server/completionInventory";

test("usage differences include removed items, zero usage, and duplicate IDs", () => {
  assert.deepEqual(quantityDeltas(
    [{ id: 1, quantity: 2 }, { id: 1, quantity: 3 }, { id: 3, quantity: 0 }],
    [{ id: 1, quantity: 4 }, { id: 2, quantity: 7 }],
  ), [{ id: 1, quantity: 1 }, { id: 2, quantity: -7 }]);
  assert.throws(() => quantityDeltas([{ id: 1, quantity: -1 }], []));
});

test("template consumables scale with equipment quantity, combine templates, and preserve zero", () => {
  assert.deepEqual(Array.from(templateUsageQuantities(
    [{ templateId: 1, quantity: 4 }, { templateId: 2, quantity: 3 }, { templateId: 3, quantity: 0 }],
    [{ templateId: 1, consumableId: 5, recommendedQuantity: 2 },
      { templateId: 2, consumableId: 5, recommendedQuantity: 1 },
      { templateId: 3, consumableId: 6, recommendedQuantity: 8 }],
  ).entries()), [[5, 11], [6, 0]]);
});
test("web/mobile inventory receipts deduct once per visit and roll back failures", async () => {
  const pool = createInventoryPool();
  const connection = await pool.connect();
  try {
    // Temporary tables shadow production names on THIS connection only.
    // No live service, stock, or report rows are created or modified.
    await connection.query(`
      CREATE TEMP TABLE consumables (id integer PRIMARY KEY, current_stock integer);
      CREATE TEMP TABLE services (id integer PRIMARY KEY, client_id integer);
      CREATE TEMP TABLE equipment (id integer PRIMARY KEY, current_stock integer,
        status text, installed_at_client_id integer, date_installed timestamp);
      CREATE TEMP TABLE service_completion_inventory (
        service_id integer, completion_date text, consumables jsonb, equipment jsonb,
        updated_at timestamp DEFAULT now(), UNIQUE(service_id, completion_date));
      INSERT INTO consumables VALUES (1,100), (2,50);
      INSERT INTO services VALUES (1,1), (2,1);
      INSERT INTO equipment VALUES (1,30,'in_warehouse',null,null);
    `);
    const base = {
      serviceId: 1, completionDate: "2026-10-05",
      consumables: [{ id: 1, quantity: 5 }, { id: 2, quantity: 3 }],
      equipment: [{ id: 1, quantity: 4 }],
    };
    const stock = async () => (await connection.query("SELECT current_stock FROM consumables ORDER BY id"))
      .rows.map(row => row.current_stock);
    await applyCompletionInventoryWithConnection(base, connection);
    assert.deepEqual(await stock(), [95, 47]);
    await applyCompletionInventoryWithConnection(base, connection);
    assert.deepEqual(await stock(), [95, 47], "retry/cross-channel completion must not deduct again");
    await applyCompletionInventoryWithConnection({
      ...base, consumables: [{ id: 1, quantity: 7 }],
      equipment: [{ id: 1, quantity: 2 }],
    }, connection);
    assert.deepEqual(await stock(), [93, 50], "changed usage applies only delta and restores removed usage");
    await applyCompletionInventoryWithConnection({ ...base, completionDate: "2026-10-06" }, connection);
    assert.deepEqual(await stock(), [88, 47], "next recurring occurrence has its own deduction");
    await applyCompletionInventoryWithConnection({ ...base, serviceId: 2 }, connection);
    assert.deepEqual(await stock(), [83, 44], "once-off service has an independent receipt");
    assert.equal((await connection.query("SELECT current_stock FROM equipment WHERE id=1")).rows[0].current_stock, 30,
      "servicing reusable equipment does not consume it");
    await assert.rejects(applyCompletionInventoryWithConnection({
      ...base, completionDate: "2026-10-07",
      consumables: [{ id: 1, quantity: 2 }, { id: 2, quantity: 1000 }],
    }, connection), /insufficient stock/);
    assert.deepEqual(await stock(), [83, 44], "partial deductions roll back");
    const receipts = await connection.query("SELECT count(*)::integer AS count FROM service_completion_inventory");
    assert.equal(receipts.rows[0].count, 3);
    await applyCompletionInventoryWithConnection({
      ...base, completionDate: "2026-10-08", consumables: [], equipment: [],
    }, connection);
    assert.deepEqual(await stock(), [83, 44], "empty usage must not deduct planned quantities");
    await applyCompletionInventoryWithConnection({
      ...base, completionDate: "2026-10-09",
      legacyConsumables: base.consumables,
    }, connection);
    assert.deepEqual(await stock(), [83, 44], "legacy completed usage must not be deducted again");
    await assert.rejects(applyCompletionInventoryWithConnection({
      ...base, completionDate: "2026-10-10", equipment: [{ id: 999, quantity: 1 }],
    }, connection), /Equipment 999 not found/);
    assert.deepEqual(await stock(), [83, 44], "equipment failure also rolls back consumable deduction");
  } finally {
    // Explicitly remove the shadows before releasing the connection.
    await connection.query("DROP TABLE IF EXISTS pg_temp.service_completion_inventory, pg_temp.consumables, pg_temp.equipment, pg_temp.services");
    connection.release();
    await pool.end();
  }
});

test("warehouse equipment totals count units from the latest visit, not visits or catalogue rows", async () => {
  const { DatabaseStorage } = await import("../server/storage");
  const { db } = await import("../server/db");
  const mutableDb = db as any;
  const originalSelect = mutableDb.select;
  const fixtures = [
    [{ id: 1, name: "Reusable unit", stockCode: "E1", currentStock: 20,
      minStockLevel: 1, status: "in_field", price: "10" }],
    [
      { serviceId: 1, completionDate: "2026-10-06", equipment: [{ id: 1, quantity: 3 }] },
      { serviceId: 3, completionDate: "2026-10-06", equipment: [{ id: 1, quantity: 10 }] },
      { serviceId: 1, completionDate: "2026-10-05", equipment: [{ id: 1, quantity: 5 }] },
    ],
    [
      { serviceId: 1, equipmentId: 1, quantity: 9, returned: false },
      { serviceId: 2, equipmentId: 1, quantity: 2, returned: false },
      { serviceId: 3, equipmentId: 1, quantity: 10, returned: true },
    ],
  ];
  let calls = 0;
  mutableDb.select = () => {
    const result = fixtures[calls++];
    const query = {
      from() { return query; },
      where() { return query; },
      orderBy() { return query; },
      then(resolve: any, reject: any) { return Promise.resolve(result).then(resolve, reject); },
    };
    return query;
  };
  try {
    const [item] = await new DatabaseStorage().getEquipmentInventorySummary();
    assert.equal(item.currentStock, 20);
    assert.equal(item.inFieldCount, 5, "latest actual 3 + legacy assigned 2; exclude prior visit and returns");
    assert.equal(item.inWarehouseCount, 15);
  } finally {
    mutableDb.select = originalSelect;
  }
});
