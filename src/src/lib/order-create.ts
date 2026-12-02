import { randomUUID } from "node:crypto";
import { recordUsage } from "./usage.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class OrderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrderValidationError";
  }
}

type OrderItemInput = { product_id: string; quantity: number };

export async function createOrder(client: any, workspaceId: string, body: any, agentId: string | null = null) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new OrderValidationError("A valid order payload is required.");
  }

  const contactId = typeof body.contact_id === "string" ? body.contact_id : "";
  if (!uuid.test(contactId)) throw new OrderValidationError("Choose a valid customer contact.");

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length < 1 || rawItems.length > 50) {
    throw new OrderValidationError("An order must contain between 1 and 50 distinct products.");
  }

  const items: OrderItemInput[] = [];
  const seen = new Set<string>();
  for (const item of rawItems) {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        Object.keys(item).some((key) => !["product_id", "quantity"].includes(key))) {
      throw new OrderValidationError("Each order item must contain only a product and quantity.");
    }
    const productId = typeof item.product_id === "string" ? item.product_id : "";
    const quantity = item.quantity;
    if (!uuid.test(productId) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) {
      throw new OrderValidationError("Every order item needs a valid product and a whole-number quantity from 1 to 100.");
    }
    if (seen.has(productId)) throw new OrderValidationError("Add each product once and adjust its quantity instead of duplicating it.");
    seen.add(productId);
    items.push({ product_id: productId, quantity });
  }

  if (agentId !== null) {
    if (!uuid.test(agentId)) throw new OrderValidationError("AI employee identity is invalid.");
    const agent = await client.query(
      "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null limit 1",
      [workspaceId, agentId],
    );
    if (!agent.rows[0]) throw new OrderValidationError("AI employee not found in this workspace.");
  }

  const contact = await client.query(
    "select id,name,phone from public.contacts where workspace_id=$1 and id=$2 limit 1",
    [workspaceId, contactId],
  );
  if (!contact.rows[0]) throw new OrderValidationError("Customer contact not found in this workspace.");

  const ids = items.map((item) => item.product_id);
  const products = await client.query(
    "select id,name,sku,price_minor,currency,stock_quantity,track_inventory from public.products where workspace_id=$1 and id=any($2::uuid[]) and is_active=true for update",
    [workspaceId, ids],
  );
  if (products.rows.length !== items.length) {
    throw new OrderValidationError("One or more products are unavailable or do not belong to this workspace.");
  }

  const currencyCodes: string[] = products.rows.map((product: any) => String(product.currency || "").toUpperCase());
  const currency = currencyCodes[0] || "";
  if (new Set<string>(currencyCodes).size !== 1 || !/^[A-Z]{3}$/.test(currency)) {
    throw new OrderValidationError("All products in one order must use the same supported currency.");
  }

  const productById = new Map(products.rows.map((product: any) => [String(product.id), product]));
  let subtotal = 0;
  const pricedItems = items.map((item) => {
    const product: any = productById.get(item.product_id);
    const unitPrice = Number(product.price_minor);
    if (product.track_inventory === true && (!Number.isSafeInteger(Number(product.stock_quantity)) || Number(product.stock_quantity) < item.quantity)) {
      throw new OrderValidationError("Not enough stock is available for " + product.name + ".");
    }
    if (!Number.isSafeInteger(unitPrice) || unitPrice < 0) {
      throw new OrderValidationError("A product has an invalid price and cannot be ordered.");
    }
    const lineTotal = unitPrice * item.quantity;
    if (!Number.isSafeInteger(lineTotal)) throw new OrderValidationError("Order total exceeds the supported amount.");
    subtotal += lineTotal;
    if (!Number.isSafeInteger(subtotal)) throw new OrderValidationError("Order total exceeds the supported amount.");
    return { ...item, product, unitPrice, lineTotal };
  });

  const shipping = body.shipping_minor === undefined ? 0 : Number(body.shipping_minor);
  if (!Number.isSafeInteger(shipping) || shipping < 0 || shipping > 1_000_000_000) {
    throw new OrderValidationError("Shipping amount must be a valid non-negative minor-unit amount.");
  }
  const total = subtotal + shipping;
  if (!Number.isSafeInteger(total)) throw new OrderValidationError("Order total exceeds the supported amount.");

  const customerName = typeof body.customer_name === "string" ? body.customer_name.trim().slice(0, 160) : contact.rows[0].name;
  const customerPhone = typeof body.customer_phone === "string" ? body.customer_phone.trim().slice(0, 24) : contact.rows[0].phone;
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  if (notes.length > 2000) throw new OrderValidationError("Order notes must be 2,000 characters or fewer.");
  const address = body.shipping_address === undefined ? {} : body.shipping_address;
  if (!address || typeof address !== "object" || Array.isArray(address) ||
      new TextEncoder().encode(JSON.stringify(address)).byteLength > 5000) {
    throw new OrderValidationError("Shipping address must be a small JSON object.");
  }

  const order = await client.query(
    "insert into public.orders(workspace_id,contact_id,order_number,currency,subtotal_minor,shipping_minor,total_minor,customer_name,customer_phone,shipping_address,notes,origin_type,origin_agent_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13) returning *",
    [workspaceId, contactId, "ORD-" + randomUUID().slice(0, 8).toUpperCase(), currency, subtotal, shipping, total, customerName, customerPhone, JSON.stringify(address), notes || null, agentId ? "ai_employee" : "manual", agentId],
  );

  for (const item of pricedItems) {
    await client.query(
      "insert into public.order_items(workspace_id,order_id,product_id,product_name,sku,quantity,unit_price_minor,line_total_minor) values($1,$2,$3,$4,$5,$6,$7,$8)",
      [workspaceId, order.rows[0].id, item.product_id, item.product.name, item.product.sku, item.quantity, item.unitPrice, item.lineTotal],
    );
  }

  for (const item of pricedItems) {
    if (!item.product.track_inventory) continue;
    const stock = await client.query(
      "update public.products set stock_quantity=stock_quantity-$3,updated_at=now() where workspace_id=$1 and id=$2 and stock_quantity >= $3 returning stock_quantity",
      [workspaceId, item.product_id, item.quantity],
    );
    if (!stock.rows[0]) throw new OrderValidationError("Stock changed while this order was being saved. Please retry.");
    await client.query(
      `insert into public.inventory_movements
        (workspace_id,product_id,movement_type,quantity_delta,reason,reference_type,reference_id,idempotency_key,actor_user_id)
       values($1,$2,'order_reserve',$3,'Stock reserved for order','order',$4,$5,NULLIF(current_setting('app.user_id',true),'')::uuid)
       on conflict (workspace_id,idempotency_key) do nothing`,
      [workspaceId, item.product_id, -item.quantity, order.rows[0].id, "order:" + order.rows[0].id + ":" + item.product_id + ":reserve"],
    );
  }

  await recordUsage(client, workspaceId, agentId, "orders_created", 1, agentId ? "ai_employee_tool" : "order");
  return order.rows[0];
}
