export async function executeWorkflowSteps(
  client: any,
  workspaceId: string,
  steps: any[],
) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 10) {
    throw new Error("Workflow must contain between 1 and 10 valid steps.");
  }
  const output: any[] = [];
  for (const step of steps) {
    if (step?.type === "create_task") {
      const title = String(step.title || "").trim();
      if (!title || title.length > 160) throw new Error("Task step has an invalid title.");
      const priority = ["low", "normal", "high", "urgent"].includes(step.priority)
        ? step.priority : "normal";
      const row = await client.query(
        "insert into public.business_tasks(workspace_id,title,description,priority,source,due_at) values($1,$2,$3,$4,'workflow',$5) returning id,title,status",
        [workspaceId, title, step.description || null, priority, step.due_at || null],
      );
      output.push({ type: step.type, ...row.rows[0] });
      continue;
    }
    if (step?.type === "create_appointment") {
      const start = new Date(step.starts_at);
      const end = new Date(step.ends_at);
      const customerName = typeof step.customer_name === "string" ? step.customer_name.trim() : "";
      const serviceName = typeof step.service_name === "string" ? step.service_name.trim() : "";
      const customerPhone = typeof step.customer_phone === "string" ? step.customer_phone.trim() : "";
      const timezone = typeof step.timezone === "string" && step.timezone.trim() ? step.timezone.trim() : "UTC";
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
    throw new Error("Unsupported workflow step.");
  }
  return output;
}
