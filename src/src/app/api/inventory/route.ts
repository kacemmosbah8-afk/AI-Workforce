import { randomUUID } from "node:crypto";
import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
    const [products, movements] = await Promise.all([
      client.query(
        "select id,name,sku,price_minor,currency,is_active,track_inventory,stock_quantity,low_stock_threshold,updated_at from public.products where workspace_id=$1 order by name asc limit 500",
        [workspaceId],
      ),
      client.query(
        "select m.id,m.product_id,p.name product_name,m.movement_type,m.quantity_delta,m.reason,m.reference_type,m.reference_id,m.created_at from public.inventory_movements m join public.products p on p.workspace_id=m.workspace_id and p.id=m.product_id where m.workspace_id=$1 order by m.created_at desc limit 100",
        [workspaceId],
      ),
    ]);
    return { products: products.rows, movements: movements.rows };
  });
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json(result, { headers });
}

export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }
  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 2000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Invalid inventory adjustment." }, { status: 400, headers });
  const input = body as Record<string, unknown>;
  const enabling = input.enable_tracking === true;
  const allowed = enabling
    ? ["product_id", "enable_tracking", "initial_stock", "low_stock_threshold", "reason"]
    : ["product_id", "quantity_delta", "reason"];
  if (Object.keys(input).some((key) => !allowed.includes(key)) ||
      typeof input.product_id !== "string" || !uuid.test(input.product_id)) {
    return Response.json({ error: "Invalid inventory adjustment." }, { status: 422, headers });
  }
  if (enabling) {
    const initialStock = input.initial_stock === undefined ? 0 : input.initial_stock;
    const threshold = input.low_stock_threshold === undefined ? 5 : input.low_stock_threshold;
    const reason = typeof input.reason === "string" ? input.reason.trim() : "Inventory tracking enabled";
    if (typeof initialStock !== "number" || !Number.isSafeInteger(initialStock) || initialStock < 0 || initialStock > 1_000_000 ||
        typeof threshold !== "number" || !Number.isSafeInteger(threshold) || threshold < 0 || threshold > 1_000_000 ||
        reason.length < 1 || reason.length > 200) {
      return Response.json({ error: "Provide valid opening stock, low-stock threshold and reason." }, { status: 422, headers });
    }
    input.initial_stock = initialStock;
    input.low_stock_threshold = threshold;
    input.reason = reason;
  } else if (
    typeof input.quantity_delta !== "number" || !Number.isSafeInteger(input.quantity_delta) ||
    input.quantity_delta === 0 || Math.abs(input.quantity_delta) > 100000 ||
    typeof input.reason !== "string" || !input.reason.trim() || input.reason.trim().length > 200
  ) {
    return Response.json({ error: "Provide a non-zero quantity adjustment (up to 100,000 units) and a short reason." }, { status: 422, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      "select role from public.workspace_members where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active' limit 1",
      [workspaceId],
    );
    if (!["owner", "admin", "manager"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    const product = await client.query(
      "select id,name,stock_quantity,track_inventory from public.products where workspace_id=$1 and id=$2 and is_active=true for update",
      [workspaceId, input.product_id],
    );
    if (!product.rows[0]) return { missing: true as const };
    if (enabling) {
      if (product.rows[0].track_inventory) return { product: product.rows[0], already_tracked: true as const };
      const enabled = await client.query(
        "update public.products set track_inventory=true,stock_quantity=$3,low_stock_threshold=$4,updated_at=now() where workspace_id=$1 and id=$2 returning id,name,stock_quantity,low_stock_threshold,track_inventory",
        [workspaceId, input.product_id, input.initial_stock, input.low_stock_threshold],
      );
      if (Number(input.initial_stock) > 0) {
        await client.query(
          "insert into public.inventory_movements(workspace_id,product_id,movement_type,quantity_delta,reason,idempotency_key,actor_user_id) values($1,$2,'manual_adjustment',$3,$4,$5,NULLIF(current_setting('app.user_id',true),'')::uuid)",
          [workspaceId, input.product_id, input.initial_stock, input.reason, "enable-tracking:" + randomUUID()],
        );
      }
      return { product: enabled.rows[0] };
    }
    if (!product.rows[0].track_inventory) return { not_tracked: true as const };
    const nextStock = Number(product.rows[0].stock_quantity) + Number(input.quantity_delta);
    if (!Number.isSafeInteger(nextStock) || nextStock < 0 || nextStock > 1_000_000) return { invalid_stock: true as const };
    const updated = await client.query(
      "update public.products set stock_quantity=$3,updated_at=now() where workspace_id=$1 and id=$2 returning id,name,stock_quantity,low_stock_threshold,track_inventory",
      [workspaceId, input.product_id, nextStock],
    );
    await client.query(
      "insert into public.inventory_movements(workspace_id,product_id,movement_type,quantity_delta,reason,idempotency_key,actor_user_id) values($1,$2,'manual_adjustment',$3,$4,$5,NULLIF(current_setting('app.user_id',true),'')::uuid)",
      [workspaceId, input.product_id, input.quantity_delta, String(input.reason).trim(), "manual:" + randomUUID()],
    );
    return { product: updated.rows[0] };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners, admins and managers can adjust inventory." }, { status: 403, headers });
  if ("missing" in result) return Response.json({ error: "Active product not found." }, { status: 404, headers });
  if ("already_tracked" in result) return Response.json({ error: "Inventory tracking is already enabled for this product.", product: result.product }, { status: 409, headers });
  if ("not_tracked" in result) return Response.json({ error: "Enable inventory tracking for this product before adjusting stock." }, { status: 409, headers });
  if ("invalid_stock" in result) return Response.json({ error: "Stock cannot become negative or exceed one million units." }, { status: 409, headers });
  return Response.json(result, { headers });
}
