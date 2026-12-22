import { tenant } from "@/lib/tenant";
import { assertPlanFeature } from "@/lib/usage";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
export const maxDuration = 60;
const privateHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const requested = Number(new URL(request.url).searchParams.get("limit") || 50);
  const limit = Number.isInteger(requested) ? Math.min(100, Math.max(1, requested)) : 50;
  try {
    const result = await tenant(async (client: any, workspaceId: string) => {
      await assertPlanFeature(client, workspaceId, "voice");
      return (await client.query(
        "select vc.*,a.name as agent_name,c.name as contact_name from public.voice_calls vc left join public.agents a on a.workspace_id=vc.workspace_id and a.id=vc.agent_id left join public.contacts c on c.workspace_id=vc.workspace_id and c.id=vc.contact_id where vc.workspace_id=$1 order by vc.created_at desc,vc.id desc limit $2",
        [workspaceId, limit],
      )).rows;
    });
    return result === null
      ? Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders })
      : Response.json({ calls: result }, { headers: privateHeaders });
  } catch (error: any) {
    if (error?.code === "PLAN_FEATURE_REQUIRED") {
      return Response.json({ error: "Voice calls are not included in this workspace plan.", code: "PLAN_FEATURE_REQUIRED" }, { status: 402, headers: privateHeaders });
    }
    throw error;
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers: privateHeaders });
  }
  if (!isJsonRequest(request)) {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers: privateHeaders });
  }
  const body = await readJsonObject(request, 8_000);
  if (!body) {
    return Response.json({ error: "Invalid JSON object or request is too large." }, { status: 400, headers: privateHeaders });
  }

  const to = typeof body.to_number === "string" ? body.to_number.trim() : "";
  const agentId = typeof body.agent_id === "string" ? body.agent_id.trim() : "";
  const idempotencyKey = request.headers.get("idempotency-key")?.trim() || "";
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i;
  if (!/^[A-Za-z0-9_-]{5,255}$/.test(idempotencyKey)) {
    return Response.json({ error: "A valid Idempotency-Key header is required." }, { status: 400, headers: privateHeaders });
  }
  if (!/^\+[1-9]\d{7,14}$/.test(to) || !uuid.test(agentId)) {
    return Response.json({ error: "A valid E.164 destination and AI employee are required." }, { status: 400, headers: privateHeaders });
  }

  try {
    const result = await tenant(async (client: any, workspaceId: string) => {
      await assertPlanFeature(client, workspaceId, "voice");
      const agent = (await client.query(
        "select id,settings from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
        [workspaceId, agentId],
      )).rows[0];
      if (!agent) return { missing: true as const };

      const retellAgentId = agent.settings?.retell_agent_id;
      const from = agent.settings?.retell_from_number;
      if (!process.env.RETELL_API_KEY || !retellAgentId || !from) return { notConfigured: true as const };

      const [contactResult, workspaceResult] = await Promise.all([
        client.query(
          "select id,name from public.contacts where workspace_id=$1 and phone=$2 order by updated_at desc,id limit 1",
          [workspaceId, to],
        ),
        client.query("select name from public.workspaces where id=$1", [workspaceId]),
      ]);
      const contact = contactResult.rows[0] || null;
      const businessName = workspaceResult.rows[0]?.name || "our team";

      const reservation = await client.query(
        "select * from public.reserve_voice_call_minutes($1,$2,$3,$4)",
        [workspaceId, agentId, idempotencyKey, 15],
      );
      if (!reservation.rows[0]?.reservation_id) throw new Error("Voice usage could not be reserved.");

      const { Retell } = await import("retell-sdk");
      const retell = new Retell({ apiKey: process.env.RETELL_API_KEY });
      const call: any = await retell.call.createPhoneCall({
        from_number: from,
        to_number: to,
        override_agent_id: retellAgentId,
        idempotency_key: idempotencyKey,
        retell_llm_dynamic_variables: {
          customer_name: contact?.name || "there",
          customer_phone: to,
          business_name: businessName,
        },
        metadata: {
          aiw_workspace_id: workspaceId,
          aiw_agent_id: agentId,
          aiw_contact_id: contact?.id || null,
        },
      });
      if (typeof call?.call_id !== "string" || !call.call_id.trim()) {
        throw new Error("Retell did not return a call ID; retry with the same idempotency key.");
      }
      await client.query(
        "select public.attach_voice_call_reservation($1,$2,$3)",
        [workspaceId, idempotencyKey, call.call_id],
      );
      const saved = await client.query(
        `insert into public.voice_calls
          (workspace_id,agent_id,contact_id,provider,provider_call_id,direction,from_number,to_number,status,metadata)
         values($1,$2,$3,'retell',$4,'outbound',$5,$6,'queued',$7::jsonb)
         on conflict(provider,provider_call_id) where provider_call_id is not null
         do update set metadata=public.voice_calls.metadata || excluded.metadata
         returning *`,
        [workspaceId, agentId, contact?.id || null, call.call_id, from, to, JSON.stringify({
          provider_status: call.call_status || null,
          idempotency_key: idempotencyKey,
        })],
      );
      return { call: saved.rows[0] };
    });

    if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers: privateHeaders });
    if ("missing" in result) return Response.json({ error: "AI employee not found." }, { status: 404, headers: privateHeaders });
    if ("notConfigured" in result) return Response.json({ error: "Voice is not provisioned for this employee yet." }, { status: 503, headers: privateHeaders });
    return Response.json(result, { status: 201, headers: privateHeaders });
  } catch (error: any) {
    if (error?.code === "PLAN_FEATURE_REQUIRED") {
      return Response.json({ error: "Voice calling is not included in this workspace plan.", code: "PLAN_FEATURE_REQUIRED", feature: "voice" }, { status: 402, headers: privateHeaders });
    }
    throw error;
  }
}
