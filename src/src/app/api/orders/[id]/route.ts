import { tenant } from "@/lib/tenant";
import { canTransitionOrderStatus } from "@/lib/order-status";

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

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid order ID." }, { status: 400, headers });
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }

  let body: any;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 1000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => key !== "status") || typeof body.status !== "string") {
    return Response.json({ error: "A valid order status is required." }, { status: 400, headers });
  }

  const result = await tenant(async (client: any, workspaceId: string) => {
    const current = await client.query(
      "select status from public.orders where workspace_id=$1 and id=$2 for update",
      [workspaceId, id],
    );
    if (!current.rows[0]) return { missing: true as const };
    const previous = String(current.rows[0].status);
    if (!canTransitionOrderStatus(previous, body.status)) {
      return { conflict: true as const, current_status: previous };
    }
    if (previous === body.status) {
      return (await client.query(
        "select * from public.orders where workspace_id=$1 and id=$2",
        [workspaceId, id],
      )).rows[0];
    }
    const updated = (await client.query(
      "update public.orders set status=$3,updated_at=now() where workspace_id=$1 and id=$2 returning *",
      [workspaceId, id, body.status],
    )).rows[0];

    if (["cancelled", "returned"].includes(body.status)) {
      const items = await client.query(
        "select product_id,quantity from public.order_items where workspace_id=$1 and order_id=$2 and product_id is not null",
        [workspaceId, id],
      );
      for (const item of items.rows) {
        const reserveKey = "order:" + id + ":" + item.product_id + ":reserve";
        const reservation = await client.query(
          "select id from public.inventory_movements where workspace_id=$1 and idempotency_key=$2 limit 1",
          [workspaceId, reserveKey],
        );
        if (!reservation.rows[0]) continue;
        const restock = await client.query(
          `insert into public.inventory_movements
            (workspace_id,product_id,movement_type,quantity_delta,reason,reference_type,reference_id,idempotency_key,actor_user_id)
           values($1,$2,'order_restock',$3,'Stock returned from order','order',$4,$5,NULLIF(current_setting('app.user_id',true),'')::uuid)
           on conflict (workspace_id,idempotency_key) do nothing
           returning id`,
          [workspaceId, item.product_id, item.quantity, id, "order:" + id + ":" + item.product_id + ":restock"],
        );
        if (restock.rows[0]) {
          await client.query(
            "update public.products set stock_quantity=stock_quantity+$3,updated_at=now() where workspace_id=$1 and id=$2",
            [workspaceId, item.product_id, item.quantity],
          );
        }
      }
    }
    return updated;
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("missing" in result) return Response.json({ error: "Order not found." }, { status: 404, headers });
  if ("conflict" in result) {
    return Response.json({
      error: "This order cannot move from " + result.current_status + " to " + body.status + ".",
      code: "INVALID_ORDER_TRANSITION",
      current_status: result.current_status,
    }, { status: 409, headers });
  }
  return Response.json({ order: result }, { headers });
}
