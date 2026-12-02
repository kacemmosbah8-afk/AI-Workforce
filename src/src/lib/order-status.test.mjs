import assert from "node:assert/strict";
import { test } from "node:test";
import { canTransitionOrderStatus, restockOrderInventory } from "./order-status.ts";

test("order lifecycle permits only forward operational transitions", () => {
  const allowed = [
    ["new", "confirmed"],
    ["new", "processing"],
    ["new", "cancelled"],
    ["confirmed", "processing"],
    ["confirmed", "cancelled"],
    ["processing", "shipped"],
    ["processing", "cancelled"],
    ["shipped", "delivered"],
    ["shipped", "returned"],
    ["delivered", "returned"],
  ];
  for (const [current, next] of allowed) assert.equal(canTransitionOrderStatus(current, next), true, current + " -> " + next);
});

test("terminal and backward order transitions are rejected", () => {
  const rejected = [
    ["cancelled", "confirmed"],
    ["returned", "processing"],
    ["delivered", "shipped"],
    ["shipped", "processing"],
    ["confirmed", "new"],
    ["processing", "confirmed"],
  ];
  for (const [current, next] of rejected) assert.equal(canTransitionOrderStatus(current, next), false, current + " -> " + next);
  assert.equal(canTransitionOrderStatus("delivered", "delivered"), true);
});

test("order inventory restocking is idempotent and only restores previously reserved stock", async () => {
  const calls = [];
  let alreadyRestocked = false;
  const client = {
    async query(sql, params = []) {
      const query = String(sql);
      calls.push({ query, params });
      if (query.includes("from public.order_items")) return { rows: [{ product_id: "30000000-0000-4000-8000-000000000001", quantity: 2 }] };
      if (query.includes("from public.inventory_movements")) return { rows: [{ id: "reserve-1" }] };
      if (query.includes("insert into public.inventory_movements")) {
        if (alreadyRestocked) return { rows: [] };
        alreadyRestocked = true;
        return { rows: [{ id: "restock-1" }] };
      }
      if (query.includes("update public.products set stock_quantity")) return { rows: [] };
      throw new Error("Unexpected query: " + query);
    },
  };
  assert.equal(await restockOrderInventory(client, "workspace-1", "order-1"), 2);
  assert.equal(await restockOrderInventory(client, "workspace-1", "order-1"), 0);
  assert.equal(calls.filter((call) => call.query.includes("update public.products set stock_quantity")).length, 1);
  assert.ok(calls.some((call) => call.query.includes("order_restock")));
});
