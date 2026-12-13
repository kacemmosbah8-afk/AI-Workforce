import { tenant } from "@/lib/tenant";
import { createOrder, OrderValidationError } from "@/lib/order-create";
import { readJsonObject } from "@/lib/request-security";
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
  const orders = await tenant(async (client: any, workspaceId: string) => (
    await client.query(
      `select o.*,ct.name contact_name,ct.phone
         from public.orders o
         left join public.contacts ct
           on ct.workspace_id=o.workspace_id and ct.id=o.contact_id
        where o.workspace_id=$1
        order by o.created_at desc
        limit 200`,
      [workspaceId],
    )
  ).rows);
  return orders === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json({ orders }, { headers });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }

  const body = await readJsonObject(request, 30_000);
  if (!body) return Response.json({ error: "Invalid JSON object or order payload is too large." }, { status: 400, headers });

  try {
    const order = await tenant((client: any, workspaceId: string) => createOrder(client, workspaceId, body));
    if (order === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
    wakeWorkflowEventWorker();
    return Response.json({ order }, { status: 201, headers });
  } catch (error) {
    if (error instanceof OrderValidationError) {
      return Response.json({ error: error.message }, { status: 400, headers });
    }
    return Response.json({ error: "Order could not be saved. No successful order confirmation was recorded." }, { status: 500, headers });
  }
}
