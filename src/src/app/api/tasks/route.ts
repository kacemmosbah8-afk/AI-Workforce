import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";

const priorities = new Set(["low", "normal", "high", "urgent"]);

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const rows = await client.query(
      "select * from business_tasks where workspace_id=$1 order by created_at desc limit 100",
      [workspaceId]
    );
    return rows.rows;
  });

  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401 })
    : Response.json({ tasks: result });
}

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Invalid request body" }, { status: 400 });
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const description =
    typeof body.description === "string" ? body.description.trim() : "";
  const priority = body.priority ?? "normal";
  const dueAt = body.due_at ?? null;

  if (title.length < 2 || title.length > 160) {
    return Response.json(
      { error: "Task title must be between 2 and 160 characters" },
      { status: 400 }
    );
  }
  if (description.length > 4000) {
    return Response.json(
      { error: "Task description must be 4,000 characters or fewer" },
      { status: 400 }
    );
  }
  if (typeof priority !== "string" || !priorities.has(priority)) {
    return Response.json({ error: "Invalid task priority" }, { status: 400 });
  }
  if (
    dueAt !== null &&
    (typeof dueAt !== "string" || !Number.isFinite(Date.parse(dueAt)))
  ) {
    return Response.json({ error: "Invalid due date" }, { status: 400 });
  }

  const result = await tenant(async (client, workspaceId) => {
    const inserted = await client.query(
      "insert into business_tasks(workspace_id,title,description,priority,due_at) values($1,$2,$3,$4,$5) returning *",
      [workspaceId, title, description || null, priority, dueAt]
    );
    return inserted.rows[0];
  });

  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401 })
    : Response.json({ task: result }, { status: 201 });
}
