import { createInventoryPool } from "./db";
import type { PoolClient } from "@neondatabase/serverless";

export type InventoryQuantity = { id: number; quantity: number };
export class CompletionInventoryError extends Error {}

export function templateUsageQuantities(
  equipment: { templateId: number | null; quantity: number | null }[],
  templates: { templateId: number; consumableId: number; recommendedQuantity: number | null }[],
) {
  const required = new Map<number, number>();
  for (const item of equipment) {
    for (const template of templates) {
      if (template.templateId !== item.templateId) continue;
      required.set(template.consumableId,
        (required.get(template.consumableId) ?? 0) +
        (item.quantity ?? 1) * (template.recommendedQuantity ?? 1));
    }
  }
  return required;
}

export function quantityDeltas(next: InventoryQuantity[], previous: InventoryQuantity[]) {
  const totals = (items: InventoryQuantity[]) => {
    const result = new Map<number, number>();
    for (const item of items) {
      if (!Number.isInteger(item.id) || item.id <= 0 ||
          !Number.isInteger(item.quantity) || item.quantity < 0) {
        throw new Error("Invalid completion inventory quantity");
      }
      result.set(item.id, (result.get(item.id) || 0) + item.quantity);
    }
    return result;
  };
  const current = totals(next);
  const old = totals(previous);
  return Array.from(new Set([...Array.from(current.keys()), ...Array.from(old.keys())]))
    .sort((a, b) => a - b)
    .map(id => ({ id, quantity: (current.get(id) || 0) - (old.get(id) || 0) }))
    .filter(item => item.quantity !== 0);
}

let pool: ReturnType<typeof createInventoryPool> | undefined;

// A visit's stock deduction and its receipt commit together. The lock also
// serializes simultaneous web/mobile completions for the same occurrence.
export type CompletionInventoryInput = {
  serviceId: number;
  completionDate: string;
  consumables: InventoryQuantity[];
  equipment: InventoryQuantity[];
  legacyConsumables?: InventoryQuantity[];
};

export async function applyCompletionInventory(input: CompletionInventoryInput) {
  pool ??= createInventoryPool();
  const connection = await pool.connect();
  try {
    await applyCompletionInventoryWithConnection(input, connection);
  } finally {
    connection.release();
  }
}

export async function applyCompletionInventoryWithConnection(
  input: CompletionInventoryInput,
  connection: Pick<PoolClient, "query">,
) {
  quantityDeltas(input.consumables, []);
  quantityDeltas(input.equipment, []);
  try {
    await connection.query("BEGIN");
    await connection.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `completion-inventory:${input.serviceId}:${input.completionDate}`,
    ]);
    const previous = await connection.query(
      "SELECT consumables FROM service_completion_inventory WHERE service_id = $1 AND completion_date = $2",
      [input.serviceId, input.completionDate],
    );
    const deltas = quantityDeltas(input.consumables,
      previous.rows[0]?.consumables ?? input.legacyConsumables ?? []);
    for (const item of deltas) {
      const result = await connection.query(
        `UPDATE consumables SET current_stock = COALESCE(current_stock, 0) - $2
         WHERE id = $1 AND ($2 <= 0 OR COALESCE(current_stock, 0) >= $2) RETURNING id`,
        [item.id, item.quantity],
      );
      if (!result.rowCount) throw new CompletionInventoryError(
        `Consumable ${item.id} is missing or has insufficient stock. Correct the stock or usage quantity before completing the service.`);
    }
    // Equipment is reusable: record quantities in field, not a consumption
    // deduction from total equipment owned on every recurring visit.
    for (const item of [...input.equipment].sort((a, b) => a.id - b.id)) {
      if (item.quantity === 0) continue;
      const result = await connection.query(
        `UPDATE equipment SET status = 'in_field',
          installed_at_client_id = (SELECT client_id FROM services WHERE id = $2),
          date_installed = COALESCE(date_installed, now())
         WHERE id = $1 RETURNING id`,
        [item.id, input.serviceId],
      );
      if (!result.rowCount) throw new CompletionInventoryError(`Equipment ${item.id} not found`);
    }
    await connection.query(
      `INSERT INTO service_completion_inventory (service_id, completion_date, consumables, equipment)
       VALUES ($1, $2, $3::jsonb, $4::jsonb)
       ON CONFLICT (service_id, completion_date) DO UPDATE
       SET consumables = EXCLUDED.consumables, equipment = EXCLUDED.equipment, updated_at = now()`,
      [input.serviceId, input.completionDate, JSON.stringify(input.consumables), JSON.stringify(input.equipment)],
    );
    await connection.query("COMMIT");
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  }
}
