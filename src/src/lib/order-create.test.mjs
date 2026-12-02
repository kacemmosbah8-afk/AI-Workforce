import assert from "node:assert/strict";
import { test } from "node:test";
import { createOrder } from "./order-create.ts";

const workspace = "10000000-0000-4000-8000-000000000001";
const contactId = "20000000-0000-4000-8000-000000000001";
const productA = "30000000-0000-4000-8000-000000000001";
const productB = "30000000-0000-4000-8000-000000000002";
const orderId = "40000000-0000-4000-8000-000000000001";
const agentId = "50000000-0000-4000-8000-000000000001";

function makeClient(options = {}) {
  const products = options.products || [
    { id: productA, name: "Premium service", sku: "SVC-01", price_minor: "1250", currency: "USD" },
  ];
  const calls = [];
  const client = {
    async query(sql, params = []) {
      const query = String(sql);
      calls.push({ query, params });
      if (query.includes("from public.agents")) {
        return { rows: options.agent === false ? [] : [{ id: agentId }] };
      }
      if (query.includes("from public.contacts")) {
        return { rows: options.contact === false ? [] : [{ id: contactId }] };
      }
      if (query.includes("from public.products")) {
        return { rows: products };
      }
      if (query.includes("update public.products set stock_quantity")) {
        return { rows: [{ stock_quantity: 3 }] };
      }
      if (query.includes("insert into public.inventory_movements")) return { rows: [] };
      if (query.includes("insert into public.orders")) {
        return { rows: [{ id: orderId, order_number: params[2], total_minor: params[6] }] };
      }
      if (query.includes("insert into public.order_items")) return { rows: [] };
      if (query.includes("insert into public.usage_records")) return { rows: [] };
      throw new Error("Unexpected query: " + query);
    },
  };
  return { client, calls };
}

test("order creation uses server product prices and writes an accurate itemized total", async () => {
  const { client, calls } = makeClient({
    products: [
      { id: productA, name: "Premium service", sku: "SVC-01", price_minor: "1250", currency: "USD" },
      { id: productB, name: "Consultation", sku: "CONS-01", price_minor: "500", currency: "USD" },
    ],
  });
  const order = await createOrder(client, workspace, {
    contact_id: contactId,
    items: [{ product_id: productA, quantity: 2 }, { product_id: productB, quantity: 1 }],
    shipping_minor: 100,
  });
  assert.equal(order.total_minor, 3100);
  const itemWrites = calls.filter((call) => call.query.includes("insert into public.order_items"));
  assert.equal(itemWrites.length, 2);
  assert.equal(itemWrites[0].params[7], 2500);
  assert.equal(itemWrites[1].params[7], 500);
  assert.ok(calls.some((call) => call.query.includes("insert into public.usage_records")));
});

test("order creation rejects duplicate products instead of silently pricing only the first quantity", async () => {
  const { client } = makeClient();
  await assert.rejects(
    () => createOrder(client, workspace, {
      contact_id: contactId,
      items: [{ product_id: productA, quantity: 1 }, { product_id: productA, quantity: 4 }],
    }),
    /Add each product once/,
  );
});

test("order creation rejects fractional, zero and excessive quantities", async () => {
  const { client } = makeClient();
  for (const quantity of [0, -1, 1.5, 101]) {
    await assert.rejects(
      () => createOrder(client, workspace, { contact_id: contactId, items: [{ product_id: productA, quantity }] }),
      /whole-number quantity/,
    );
  }
});

test("order creation rejects contacts outside the current workspace", async () => {
  const { client } = makeClient({ contact: false });
  await assert.rejects(
    () => createOrder(client, workspace, { contact_id: contactId, items: [{ product_id: productA, quantity: 1 }] }),
    /Customer contact not found/,
  );
});

test("order creation rejects missing products and mixed currencies", async () => {
  const missing = makeClient({ products: [] });
  await assert.rejects(
    () => createOrder(missing.client, workspace, { contact_id: contactId, items: [{ product_id: productA, quantity: 1 }] }),
    /unavailable/,
  );

  const mixed = makeClient({
    products: [
      { id: productA, name: "USD item", sku: "USD-1", price_minor: "100", currency: "USD" },
      { id: productB, name: "EUR item", sku: "EUR-1", price_minor: "100", currency: "EUR" },
    ],
  });
  await assert.rejects(
    () => createOrder(mixed.client, workspace, {
      contact_id: contactId,
      items: [{ product_id: productA, quantity: 1 }, { product_id: productB, quantity: 1 }],
    }),
    /same supported currency/,
  );
});

test("order creation rejects invalid shipping values and never accepts a client-supplied price", async () => {
  const { client } = makeClient();
  await assert.rejects(
    () => createOrder(client, workspace, {
      contact_id: contactId,
      items: [{ product_id: productA, quantity: 1, price_minor: 1 }],
    }),
    /only a product and quantity/,
  );
  await assert.rejects(
    () => createOrder(client, workspace, {
      contact_id: contactId,
      items: [{ product_id: productA, quantity: 1 }],
      shipping_minor: -10,
    }),
    /Shipping amount/,
  );
});

test("AI employee orders record trusted origin and agent identity", async () => {
  const { client, calls } = makeClient();
  await createOrder(client, workspace, {
    contact_id: contactId,
    items: [{ product_id: productA, quantity: 1 }],
  }, agentId);
  const insert = calls.find((call) => call.query.includes("insert into public.orders"));
  assert.ok(insert);
  assert.equal(insert.params[11], "ai_employee");
  assert.equal(insert.params[12], agentId);
  assert.ok(calls.some((call) => call.query.includes("from public.agents")));
});

test("AI employee order creation rejects an agent outside the workspace", async () => {
  const { client } = makeClient({ agent: false });
  await assert.rejects(
    () => createOrder(client, workspace, {
      contact_id: contactId,
      items: [{ product_id: productA, quantity: 1 }],
    }, agentId),
    /AI employee not found in this workspace/,
  );
});

test("tracked products reserve stock and append an idempotent order movement", async () => {
  const { client, calls } = makeClient({
    products: [{ id: productA, name: "Tracked item", sku: "TRK-1", price_minor: "1000", currency: "USD", stock_quantity: 5, track_inventory: true }],
  });
  await createOrder(client, workspace, { contact_id: contactId, items: [{ product_id: productA, quantity: 2 }] });
  const stockUpdate = calls.find((call) => call.query.includes("update public.products set stock_quantity"));
  const movement = calls.find((call) => call.query.includes("insert into public.inventory_movements"));
  assert.ok(stockUpdate);
  assert.equal(stockUpdate.params[2], 2);
  assert.ok(movement);
  assert.equal(movement.params[2], -2);
  assert.match(movement.params[4], /:reserve$/);
});

test("tracked products reject orders that exceed available stock before creating an order", async () => {
  const { client, calls } = makeClient({
    products: [{ id: productA, name: "Limited item", sku: "LIMIT-1", price_minor: "1000", currency: "USD", stock_quantity: 1, track_inventory: true }],
  });
  await assert.rejects(
    () => createOrder(client, workspace, { contact_id: contactId, items: [{ product_id: productA, quantity: 2 }] }),
    /Not enough stock is available/,
  );
  assert.equal(calls.some((call) => call.query.includes("insert into public.orders")), false);
});
