import { tenant } from "@/lib/tenant";
import { wakeWorkflowEventWorker } from "@/lib/workflow-event-wake";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const products = await client.query(
      "select * from public.products where workspace_id=$1 order by created_at desc limit 500",
      [workspaceId],
    );
    return products.rows;
  });
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json({ products: result }, { headers });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }
  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 8000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Invalid product payload." }, { status: 400, headers });
  const input = body as Record<string, unknown>;
  const allowed = new Set(["name", "description", "sku", "price", "price_minor", "currency", "attributes", "stock_quantity", "low_stock_threshold", "track_inventory"]);
  if (Object.keys(input).some((key) => !allowed.has(key))) return Response.json({ error: "Unsupported product fields." }, { status: 400, headers });

  const name = typeof input.name === "string" ? input.name.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  const sku = typeof input.sku === "string" ? input.sku.trim() : "";
  const currency = typeof input.currency === "string" ? input.currency.trim().toUpperCase() : "SAR";
  const price = input.price_minor !== undefined
    ? Number(input.price_minor)
    : input.price !== undefined && Number.isFinite(Number(input.price))
      ? Math.round(Number(input.price) * 100)
      : Number.NaN;
  const stock = input.stock_quantity === undefined ? 0 : input.stock_quantity;
  const threshold = input.low_stock_threshold === undefined ? 5 : input.low_stock_threshold;
  const track = input.track_inventory === undefined ? true : input.track_inventory;
  const attributes = input.attributes === undefined ? {} : input.attributes;

  if (!name || name.length > 180 || description.length > 4000 || sku.length > 80 ||
      !Number.isSafeInteger(price) || price < 0 || !/^[A-Z]{3}$/.test(currency) ||
      !Number.isSafeInteger(stock) || Number(stock) < 0 || Number(stock) > 1_000_000 ||
      !Number.isSafeInteger(threshold) || Number(threshold) < 0 || Number(threshold) > 1_000_000 ||
      typeof track !== "boolean" || !attributes || typeof attributes !== "object" || Array.isArray(attributes) ||
      new TextEncoder().encode(JSON.stringify(attributes)).byteLength > 4000) {
    return Response.json({ error: "Provide a valid product name, price, currency and inventory configuration." }, { status: 400, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    if (!["owner", "admin", "manager"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    const inserted = await client.query(
      "insert into public.products(workspace_id,name,description,sku,price_minor,currency,attributes,stock_quantity,low_stock_threshold,track_inventory) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10) returning *",
      [workspaceId, name, description || null, sku || null, price, currency, JSON.stringify(attributes), stock, threshold, track],
    );
    const product = inserted.rows[0];
    if (track && Number(stock) > 0) {
      await client.query(
        "insert into public.inventory_movements(workspace_id,product_id,movement_type,quantity_delta,reason,idempotency_key,actor_user_id) values($1,$2,'manual_adjustment',$3,'Initial stock',$4,NULLIF(current_setting('app.user_id',true),'')::uuid)",
        [workspaceId, product.id, stock, "product-initial:" + product.id],
      );
    }
    return { product };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners, admins and managers can create products." }, { status: 403, headers });
  wakeWorkflowEventWorker();
  return Response.json(result, { status: 201, headers });
}
