
const safeWorkflowErrorMessages = new Set([
  "Workflow condition field is invalid.",
  "Workflow condition value must be scalar.",
  "Workflow condition value is too long.",
  "Unsupported workflow condition operator.",
  "Workflow condition nesting exceeds the maximum depth.",
  "Workflow must contain between 1 and 10 valid steps.",
  "Workflow exceeded the maximum total of 50 actions.",
  "Task step has an invalid title.",
  "Invalid CRM deal workflow step.",
  "CRM deal contact was not found in this workspace.",
  "Invalid appointment step.",
  "Appointment conflicts with an existing booking.",
  "Workflow condition branches must be arrays of steps.",
  "Unsupported workflow step.",
]);

export function safeWorkflowError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  return safeWorkflowErrorMessages.has(message)
    ? message
    : "An action failed. Check the workflow configuration and try again.";
}

function getContextValue(context: Record<string, any>, path: string) {
  if (typeof path !== "string" || path.length > 160 || !/^[a-zA-Z0-9_.]+$/.test(path)) return undefined;
  return path.split(".").reduce((value: any, key) =>
    value && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined,
    context,
  );
}

export function evaluateWorkflowCondition(context: Record<string, any>, condition: any): boolean {
  if (!condition || typeof condition.field !== "string" || condition.field.length > 160 ||
      !/^[a-zA-Z0-9_.]+$/.test(condition.field) ||
      condition.field.split(".").some((part: string) => ["__proto__", "prototype", "constructor"].includes(part))) {
    throw new Error("Workflow condition field is invalid.");
  }
  if (condition.value !== undefined && condition.value !== null &&
      !["string", "number", "boolean"].includes(typeof condition.value)) throw new Error("Workflow condition value must be scalar.");
  if (typeof condition.value === "string" && condition.value.length > 2000) throw new Error("Workflow condition value is too long.");
  const actual = getContextValue(context, condition.field);
  const expected = condition.value;
  switch (condition?.operator) {
    case "exists": return actual !== undefined && actual !== null && actual !== "";
    case "not_exists": return actual === undefined || actual === null || actual === "";
    case "equals": return actual !== undefined && actual !== null && String(actual) === String(expected ?? "");
    case "not_equals": return String(actual ?? "") !== String(expected ?? "");
    case "contains": return Array.isArray(actual) ? actual.some((item) => String(item) === String(expected)) : typeof actual === "string" && actual.includes(String(expected ?? ""));
    case "not_contains": return Array.isArray(actual) ? !actual.some((item) => String(item) === String(expected)) : typeof actual === "string" && !actual.includes(String(expected ?? ""));
    case "greater_than": return actual !== undefined && actual !== null && expected !== undefined && expected !== null && Number.isFinite(Number(actual)) && Number.isFinite(Number(expected)) && Number(actual) > Number(expected);
    case "greater_or_equal": return actual !== undefined && actual !== null && expected !== undefined && expected !== null && Number.isFinite(Number(actual)) && Number.isFinite(Number(expected)) && Number(actual) >= Number(expected);
    case "less_than": return actual !== undefined && actual !== null && expected !== undefined && expected !== null && Number.isFinite(Number(actual)) && Number.isFinite(Number(expected)) && Number(actual) < Number(expected);
    case "less_or_equal": return actual !== undefined && actual !== null && expected !== undefined && expected !== null && Number.isFinite(Number(actual)) && Number.isFinite(Number(expected)) && Number(actual) <= Number(expected);
    default: throw new Error("Unsupported workflow condition operator.");
  }
}

function renderWorkflowTemplate(value: unknown, context: Record<string, any>) {
  if (typeof value !== "string") return value;
  return value.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_match, path: string) => {
    const resolved = getContextValue(context, path);
    return resolved === undefined || resolved === null ? "" : String(resolved);
  }).slice(0, 4000);
}

export async function executeWorkflowSteps(
  client: any,
  workspaceId: string,
  steps: any[],
  context: Record<string, any> = {},
  depth = 0,
  budget: { remaining: number } = { remaining: 50 },
) {
  if (depth > 3) throw new Error("Workflow condition nesting exceeds the maximum depth.");
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 10) {
    throw new Error("Workflow must contain between 1 and 10 valid steps.");
  }
  const output: any[] = [];
  for (const step of steps) {
    budget.remaining -= 1;
    if (budget.remaining < 0) throw new Error("Workflow exceeded the maximum total of 50 actions.");
    if (step?.type === "create_task") {
      const title = String(renderWorkflowTemplate(step.title || "", context) || "").trim();
      if (!title || title.length > 160) throw new Error("Task step has an invalid title.");
      const priority = ["low", "normal", "high", "urgent"].includes(step.priority)
        ? step.priority : "normal";
      const row = await client.query(
        "insert into public.business_tasks(workspace_id,title,description,priority,source,due_at) values($1,$2,$3,$4,'workflow',$5) returning id,title,status",
        [workspaceId, title, renderWorkflowTemplate(step.description || "", context) || null, priority, renderWorkflowTemplate(step.due_at || null, context) || null],
      );
      output.push({ type: step.type, ...row.rows[0] });
      continue;
    }
    if (step?.type === "create_deal") {
      const contactId = String(renderWorkflowTemplate(step.contact_id || "", context) || "").trim();
      const title = String(renderWorkflowTemplate(step.title || "", context) || "").trim();
      const amount = Number(renderWorkflowTemplate(step.amount ?? 0, context));
      const currency = String(renderWorkflowTemplate(step.currency || "USD", context) || "USD").trim().toUpperCase();
      const stage = String(step.stage || "lead");
      const probability = Number(step.probability ?? 10);
      const expectedCloseDate = step.expected_close_date
        ? String(renderWorkflowTemplate(step.expected_close_date, context) || "").trim()
        : null;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(contactId) ||
          !title || title.length > 200 || !Number.isFinite(amount) || amount < 0 ||
          !/^[A-Z]{3}$/.test(currency) ||
          !["lead","qualified","proposal","negotiation","won","lost"].includes(stage) ||
          !Number.isInteger(probability) || probability < 0 || probability > 100 ||
          (expectedCloseDate && (!/^\d{4}-\d{2}-\d{2}$/.test(expectedCloseDate) ||
            new Date(expectedCloseDate + "T00:00:00Z").toISOString().slice(0,10) !== expectedCloseDate))) {
        throw new Error("Invalid CRM deal workflow step.");
      }
      const contact = await client.query(
        "select id from public.contacts where workspace_id=$1 and id=$2 limit 1",
        [workspaceId, contactId],
      );
      if (!contact.rows[0]) throw new Error("CRM deal contact was not found in this workspace.");
      const row = await client.query(
        `insert into public.crm_deals
          (workspace_id,contact_id,title,amount,currency,stage,probability,expected_close_date,source,notes)
         values($1,$2,$3,$4,$5,$6,$7,$8,'workflow',null)
         returning id,title,contact_id,amount,currency,stage,probability,expected_close_date`,
        [workspaceId,contactId,title,amount,currency,stage,probability,expectedCloseDate],
      );
      output.push({ type: step.type, ...row.rows[0] });
      continue;
    }
    if (step?.type === "create_appointment") {
      const start = new Date(step.starts_at);
      const end = new Date(step.ends_at);
      const customerName = String(renderWorkflowTemplate(step.customer_name || "", context) || "").trim();
      const serviceName = String(renderWorkflowTemplate(step.service_name || "", context) || "").trim();
      const customerPhone = String(renderWorkflowTemplate(step.customer_phone || "", context) || "").trim();
      const timezone = String(renderWorkflowTemplate(step.timezone || "UTC", context) || "UTC").trim();
      let validTimezone = true;
      try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); } catch { validTimezone = false; }
      if (!customerName || customerName.length > 120 || !serviceName || serviceName.length > 160 ||
          customerPhone.length > 24 || !validTimezone ||
          !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
        throw new Error("Invalid appointment step.");
      }
      // Use the same transaction-scoped lock as the API and AI tool adapters.
      // This closes the check-then-insert race across every booking entry point.
      await client.query("select pg_advisory_xact_lock(hashtext($1),hashtext('appointments'))", [workspaceId]);
      const overlap = await client.query(
        "select id from public.appointments where workspace_id=$1 and status not in ('cancelled','no_show') and starts_at<$3 and ends_at>$2 limit 1",
        [workspaceId, start, end],
      );
      if (overlap.rows.length) throw new Error("Appointment conflicts with an existing booking.");
      const row = await client.query(
        "insert into public.appointments(workspace_id,customer_name,customer_phone,service_name,starts_at,ends_at,timezone,status,source) values($1,$2,$3,$4,$5,$6,$7,'pending','workflow') returning id,customer_name,service_name,starts_at,ends_at,status",
        [workspaceId, customerName, customerPhone || null, serviceName, start, end, timezone],
      );
      output.push({ type: step.type, ...row.rows[0] });
      continue;
    }
    if (step?.type === "condition") {
      if ((step.then_steps !== undefined && !Array.isArray(step.then_steps)) ||
          (step.else_steps !== undefined && !Array.isArray(step.else_steps))) {
        throw new Error("Workflow condition branches must be arrays of steps.");
      }
      const passed = evaluateWorkflowCondition(context, step);
      const branch = passed ? step.then_steps : step.else_steps;
      const nested = Array.isArray(branch) && branch.length
        ? await executeWorkflowSteps(client, workspaceId, branch, context, depth + 1, budget)
        : [];
      output.push({ type: "condition", passed, output: nested });
      continue;
    }
    throw new Error("Unsupported workflow step.");
  }
  return output;
}
