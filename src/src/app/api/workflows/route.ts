import { tenant } from "@/lib/tenant";
import { assertWorkflowCountLimit, PlanLimitError } from "@/lib/usage";
import { isJsonRequest, isSameOriginRequest } from "@/lib/request-security";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const priorities = new Set(["low", "normal", "high", "urgent"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const [workflows, runs, contacts] = await Promise.all([
      client.query("select * from public.workflows where workspace_id=$1 order by created_at desc", [workspaceId]),
      client.query("select r.*,w.name as workflow_name from public.workflow_runs r left join public.workflows w on w.workspace_id=r.workspace_id and w.id=r.workflow_id where r.workspace_id=$1 order by r.created_at desc limit 30", [workspaceId]),
      client.query("select id,name,email,phone from public.contacts where workspace_id=$1 order by name asc limit 500", [workspaceId]),
    ]);
    return { workflows: workflows.rows, runs: runs.rows, contacts: contacts.rows };
  });
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json(result, { headers });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  let body: any;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 24000) return Response.json({ error: "Workflow definition is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }

  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const triggerType = body?.trigger_type || "manual";
  const steps = Array.isArray(body?.definition?.steps) ? body.definition.steps : [];
  if (!name || name.length > 120 || description.length > 1000) {
    return Response.json({ error: "Workflow name is required and must be 120 characters or fewer." }, { status: 400, headers });
  }
  if (!["manual", "scheduled", "event"].includes(triggerType)) {
    return Response.json({ error: "Unsupported trigger type." }, { status: 400, headers });
  }
  const eventType = triggerType === "event" ? body?.event_type : null;
  if (triggerType === "event" && !["order.created", "appointment.created", "contact.created", "order.updated", "appointment.updated", "contact.updated", "deal.created", "deal.updated", "inventory.low_stock"].includes(eventType)) {
    return Response.json({ error: "Choose a supported event trigger." }, { status: 400, headers });
  }
  let scheduleFrequency: string | null = null;
  let scheduleTimezone = "UTC";
  let nextRunAt: string | null = null;
  if (triggerType === "scheduled") {
    scheduleFrequency = body?.schedule_frequency;
    scheduleTimezone = typeof body?.schedule_timezone === "string" ? body.schedule_timezone : "UTC";
    if (!scheduleTimezone || scheduleTimezone.length > 80) return Response.json({ error: "Invalid schedule timezone." }, { status: 400, headers });
    const scheduledStart = new Date(body?.schedule_start_at);
    try { new Intl.DateTimeFormat("en-US", { timeZone: scheduleTimezone }); }
    catch { return Response.json({ error: "Invalid schedule timezone." }, { status: 400, headers }); }
    if (!["hourly", "daily", "weekly"].includes(scheduleFrequency || "") ||
        !Number.isFinite(scheduledStart.getTime()) ||
        scheduledStart.getTime() < Date.now() + 60_000 ||
        scheduledStart.getTime() > Date.now() + 366 * 24 * 60 * 60 * 1000) {
      return Response.json({ error: "Scheduled workflows need an hourly, daily or weekly frequency and a start time at least one minute in the future, within one year." }, { status: 400, headers });
    }
    nextRunAt = scheduledStart.toISOString();
  }
  if (steps.length < 1 || steps.length > 10) {
    return Response.json({ error: "A workflow must contain between 1 and 10 steps." }, { status: 400, headers });
  }

  const normalized: any[] = [];
  for (const step of steps) {
    if (!step || typeof step !== "object" || Array.isArray(step)) {
      return Response.json({ error: "Every workflow step must be an object." }, { status: 400, headers });
    }
    if (step.type === "create_task") {
      const title = typeof step.title === "string" ? step.title.trim() : "";
      const priority = step.priority || "normal";
      if (!title || title.length > 160 || !priorities.has(priority)) {
        return Response.json({ error: "Task steps need a title and valid priority." }, { status: 400, headers });
      }
      const dueAt = step.due_at || null;
      if (dueAt && (typeof dueAt !== "string" || !Number.isFinite(Date.parse(dueAt)))) {
        return Response.json({ error: "Task due date is invalid." }, { status: 400, headers });
      }
      normalized.push({ type: "create_task", title, description: String(step.description || "").slice(0, 2000), priority, due_at: dueAt });
      continue;
    }
    if (step.type === "create_deal") {
      const contactId = typeof step.contact_id === "string" ? step.contact_id.trim() : "";
      const title = typeof step.title === "string" ? step.title.trim() : "";
      const amount = Number(step.amount ?? 0);
      const currency = typeof step.currency === "string" ? step.currency.trim().toUpperCase() : "USD";
      const stage = step.stage || "lead";
      const probability = Number(step.probability ?? 10);
      const closeDate = step.expected_close_date || null;
      if (!uuid.test(contactId) || !title || title.length > 200 ||
          !Number.isFinite(amount) || amount < 0 || amount > 999999999999.99 ||
          !/^[A-Z]{3}$/.test(currency) ||
          !["lead","qualified","proposal","negotiation","won","lost"].includes(stage) ||
          !Number.isInteger(probability) || probability < 0 || probability > 100 ||
          (closeDate && (typeof closeDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(closeDate) ||
            !Number.isFinite(Date.parse(closeDate)) || new Date(closeDate + "T00:00:00Z").toISOString().slice(0,10) !== closeDate))) {
        return Response.json({ error: "CRM deal steps need a valid contact ID, title, amount, currency, stage, probability and close date." }, { status: 400, headers });
      }
      normalized.push({
        type: "create_deal", contact_id: contactId, title, amount, currency, stage, probability,
        expected_close_date: closeDate, source: "workflow",
      });
      continue;
    }
    if (step.type === "condition") {
      const field = typeof step.field === "string" ? step.field.trim() : "";
      const operator = typeof step.operator === "string" ? step.operator : "";
      const operators = new Set(["exists","not_exists","equals","not_equals","contains","not_contains","greater_than","greater_or_equal","less_than","less_or_equal"]);
      const forbiddenPath = field.split(".").some((part: string) => ["__proto__","prototype","constructor"].includes(part));
      const scalar = step.value === undefined || step.value === null ||
        ["string","number","boolean"].includes(typeof step.value);
      const numericOperator = ["greater_than","greater_or_equal","less_than","less_or_equal"].includes(operator);
      if (!field || field.length > 160 || !/^[a-zA-Z0-9_.]+$/.test(field) || forbiddenPath ||
          !operators.has(operator) || !scalar ||
          (numericOperator && (typeof step.value !== "number" || !Number.isFinite(step.value))) ||
          (typeof step.value === "string" && step.value.length > 2000) ||
          (typeof step.value === "number" && !Number.isFinite(step.value))) {
        return Response.json({ error: "Condition steps need a safe field path, supported operator and scalar value." }, { status: 400, headers });
      }
      const normalizeBranch = (branch: unknown) => {
        if (branch === undefined) return [];
        if (!Array.isArray(branch) || branch.length > 10) return null;
        const result: any[] = [];
        for (const action of branch) {
          if (!action || typeof action !== "object" || Array.isArray(action) || action.type !== "create_task") return null;
          const title = typeof action.title === "string" ? action.title.trim() : "";
          const priority = action.priority || "normal";
          const dueAt = action.due_at || null;
          if (!title || title.length > 160 || !priorities.has(priority) ||
              (dueAt && (typeof dueAt !== "string" || !Number.isFinite(Date.parse(dueAt))))) return null;
          result.push({
            type: "create_task", title,
            description: String(action.description || "").slice(0, 2000),
            priority,
            due_at: dueAt,
          });
        }
        return result;
      };
      const thenSteps = normalizeBranch(step.then_steps);
      const elseSteps = normalizeBranch(step.else_steps);
      if (thenSteps === null || elseSteps === null) {
        return Response.json({ error: "Condition branches can contain up to 10 valid task actions." }, { status: 400, headers });
      }
      normalized.push({
        type: "condition", field, operator,
        ...(operator === "exists" || operator === "not_exists" ? {} : { value: step.value }),
        then_steps: thenSteps, else_steps: elseSteps,
      });
      continue;
    }
    if (step.type === "create_appointment") {
      const customerName = typeof step.customer_name === "string" ? step.customer_name.trim() : "";
      const serviceName = typeof step.service_name === "string" ? step.service_name.trim() : "";
      const startsAt = new Date(step.starts_at);
      const endsAt = new Date(step.ends_at);
      const customerPhone = typeof step.customer_phone === "string" ? step.customer_phone.trim() : "";
      const timezone = typeof step.timezone === "string" && step.timezone.trim() ? step.timezone.trim() : "UTC";
      let validTimezone = true;
      try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); } catch { validTimezone = false; }
      if (!customerName || customerName.length > 120 || !serviceName || serviceName.length > 160 ||
          customerPhone.length > 24 || timezone.length > 80 || !validTimezone ||
          !Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime()) || endsAt <= startsAt) {
        return Response.json({ error: "Appointment steps need a valid customer, service, phone, timezone and time range." }, { status: 400, headers });
      }
      normalized.push({
        type: "create_appointment",
        customer_name: customerName,
        customer_phone: customerPhone || null,
        service_name: serviceName,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        timezone,
      });
      continue;
    }
    return Response.json({ error: "Unsupported workflow step type." }, { status: 400, headers });
  }

  let result: any;
  try {
    result = await tenant(async (client, workspaceId) => {
    const member = await client.query(
      `select role from public.workspace_members
        where workspace_id=$1 and user_id::text=current_setting('app.user_id',true) and status='active'
        limit 1`,
      [workspaceId],
    );
    if (!["owner", "admin"].includes(member.rows[0]?.role)) return { forbidden: true as const };
    await assertWorkflowCountLimit(client, workspaceId);
    const inserted = await client.query(
      `insert into public.workflows
        (workspace_id,name,description,trigger_type,enabled,definition,schedule_frequency,schedule_timezone,next_run_at,event_type)
       values ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10)
       returning *`,
      [workspaceId, name, description || null, triggerType, body.enabled === true, JSON.stringify({ steps: normalized }), scheduleFrequency, scheduleTimezone, nextRunAt, eventType],
    );
    return { workflow: inserted.rows[0] };
    });
  } catch (error) {
    if (error instanceof PlanLimitError) {
      return Response.json({ error: error.message, code: error.code, limit: error.limit, used: error.used }, { status: 402, headers });
    }
    throw error;
  }

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if ("forbidden" in result) return Response.json({ error: "Only workspace owners and admins can create automations." }, { status: 403, headers });
  return Response.json({ workflow: result.workflow }, { status: 201, headers });
}
