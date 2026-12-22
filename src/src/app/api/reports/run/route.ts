import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const valid = ["daily_summary", "weekly_summary", "calls", "appointments", "sales", "crm_pipeline", "agent_performance", "custom"];

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  }
  let body: any = {};
  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > 4000) {
      return Response.json({ error: "Request is too large." }, { status: 413 });
    }
    body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid report request");
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const type = String(body.report_type || "daily_summary");
  if (!valid.includes(type)) return Response.json({ error: "Unsupported report type" }, { status: 400 });

  const result = await tenant(async (client: any, workspaceId: string) => {
    const end = new Date();
    const start = new Date(end);
    const periodDays = type === "weekly_summary" ? 7 : type === "sales" || type === "crm_pipeline" ? 30 : 1;
    start.setDate(start.getDate() - periodDays);

    const [agents, calls, appointments, tasks, orders, sales, topProducts] = await Promise.all([
      client.query(
        "select count(*)::int total,count(*) filter(where status='active')::int active from public.agents where workspace_id=$1 and deleted_at is null",
        [workspaceId],
      ),
      client.query(
        "select count(*)::int total,count(*) filter(where status='completed')::int completed,coalesce(sum(duration_seconds),0)::bigint duration_seconds from public.voice_calls where workspace_id=$1 and created_at between $2 and $3",
        [workspaceId, start, end],
      ),
      client.query(
        "select count(*)::int total,count(*) filter(where status='confirmed')::int confirmed from public.appointments where workspace_id=$1 and starts_at between $2 and $3",
        [workspaceId, start, end],
      ),
      client.query(
        "select count(*)::int total,count(*) filter(where status='completed')::int completed from public.business_tasks where workspace_id=$1 and created_at between $2 and $3",
        [workspaceId, start, end],
      ),
      client.query(
        "select count(*)::int total from public.orders where workspace_id=$1 and created_at between $2 and $3",
        [workspaceId, start, end],
      ),
      client.query(
        `select currency,
                count(*)::int as orders_created,
                count(*) filter(where status in ('new','confirmed','processing','shipped'))::int as active_orders,
                count(*) filter(where status='delivered')::int as delivered_orders,
                count(*) filter(where status='cancelled')::int as cancelled_orders,
                count(*) filter(where status='returned')::int as returned_orders,
                count(*) filter(where origin_type='ai_employee')::int as ai_created_orders,
                count(*) filter(where origin_type='ai_employee' and status='delivered')::int as ai_delivered_orders,
                coalesce(sum(total_minor) filter(where origin_type='ai_employee' and status='delivered'),0)::bigint as ai_delivered_value_minor,
                coalesce(sum(total_minor) filter(where status in ('new','confirmed','processing','shipped','delivered')),0)::bigint as pipeline_value_minor,
                coalesce(sum(total_minor) filter(where status='delivered'),0)::bigint as delivered_value_minor,
                coalesce(sum(total_minor) filter(where status='returned'),0)::bigint as returned_value_minor,
                coalesce(avg(total_minor) filter(where status='delivered'),0)::numeric(18,2) as average_delivered_order_minor
           from public.orders
          where workspace_id=$1 and created_at between $2 and $3
          group by currency
          order by currency`,
        [workspaceId, start, end],
      ),
      client.query(
        `select oi.product_name,o.currency,
                coalesce(sum(oi.quantity),0)::bigint as units_sold,
                coalesce(sum(oi.line_total_minor),0)::bigint as gross_sales_minor
           from public.order_items oi
           join public.orders o on o.workspace_id=oi.workspace_id and o.id=oi.order_id
          where oi.workspace_id=$1 and o.created_at between $2 and $3
            and o.status not in ('cancelled','returned')
          group by oi.product_name,o.currency
          order by gross_sales_minor desc
          limit 10`,
        [workspaceId, start, end],
      ),
    ]);

    const crmPipeline = type === "crm_pipeline" ? await client.query(
      `select currency,
              count(*)::int as total_deals,
              count(*) filter(where stage='won')::int as won_deals,
              count(*) filter(where stage='lost')::int as lost_deals,
              count(*) filter(where stage not in ('won','lost'))::int as open_deals,
              coalesce(sum(amount) filter(where stage='won'),0)::numeric(18,2) as won_value,
              coalesce(sum(amount) filter(where stage not in ('won','lost')),0)::numeric(18,2) as open_value,
              coalesce(sum(amount * probability / 100.0) filter(where stage not in ('won','lost')),0)::numeric(18,2) as weighted_pipeline_value,
              coalesce(jsonb_agg(jsonb_build_object(
                'stage',stage,'count',stage_count,'value',stage_value
              ) order by stage), '[]'::jsonb) as stages
         from (
           select currency,stage,count(*)::int as stage_count,coalesce(sum(amount),0)::numeric(18,2) as stage_value
             from public.crm_deals
            where workspace_id=$1 and created_at between $2 and $3
            group by currency,stage
         ) grouped
        group by currency
        order by currency`,
      [workspaceId, start, end],
    ) : { rows: [] };
    const topDeals = type === "crm_pipeline" ? await client.query(
      `select d.id,d.title,d.amount,d.currency,d.stage,d.probability,d.expected_close_date,
              c.name as contact_name
         from public.crm_deals d
         join public.contacts c on c.workspace_id=d.workspace_id and c.id=d.contact_id
        where d.workspace_id=$1 and d.created_at between $2 and $3
        order by d.amount desc,d.updated_at desc
        limit 10`,
      [workspaceId, start, end],
    ) : { rows: [] };

    const data = {
      period_days: periodDays,
      agents: agents.rows[0],
      calls: calls.rows[0],
      appointments: appointments.rows[0],
      tasks: tasks.rows[0],
      orders: orders.rows[0],
      sales: {
        currencies: sales.rows,
        top_products: topProducts.rows,
        revenue_definition: "Pipeline value includes new, confirmed, processing, shipped and delivered orders. Delivered value includes delivered orders only. Cancelled and returned orders are excluded from pipeline value. AI-created figures count orders created by an AI employee tool; they do not claim that AI caused the sale.",
      },
      crm_pipeline: {
        currencies: crmPipeline.rows,
        top_deals: topDeals.rows,
        win_rate_definition: "Won deals divided by all closed deals (won plus lost). Currency totals are never combined.",
      },
    };
    const saved = await client.query(
      "insert into public.report_runs(workspace_id,report_type,period_start,period_end,status,report_data) values($1,$2,$3,$4,'completed',$5::jsonb) returning *",
      [workspaceId, type, start, end, JSON.stringify(data)],
    );
    return saved.rows[0];
  });

  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401 })
    : Response.json({ report: result }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
}
