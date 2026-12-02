import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const priorities = new Set(["low", "normal", "high", "urgent"]);

export async function GET() {
  const result = await tenant(async (client, workspaceId) => {
    const rows = await client.query(
      "select * from public.business_tasks where workspace_id=$1 order by created_at desc limit 100",
      [workspaceId],
    );
    return rows.rows;
  });
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json({ tasks: result }, { headers });
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
    } catch {
      return Response.json({ error: "Invalid request origin." }, { status: 403, headers });
    }
  } else if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 8000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Invalid request body." }, { status: 400, headers });
  }
  const input = body as Record<string, unknown>;
  const allowedKeys = new Set(["title", "description", "priority", "due_at"]);
  if (Object.keys(input).some((key) => !allowedKeys.has(key))) {
    return Response.json({ error: "Unsupported task fields." }, { status: 400, headers });
  }
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  const priority = input.priority ?? "normal";
  const dueAt = input.due_at ?? null;

  if (title.length < 2 || title.length > 160) return Response.json({ error: "Task title must be between 2 and 160 characters." }, { status: 400, headers });
  if (description.length > 4000) return Response.json({ error: "Task description must be 4,000 characters or fewer." }, { status: 400, headers });
  if (typeof priority !== "string" || !priorities.has(priority)) return Response.json({ error: "Invalid task priority." }, { status: 400, headers });
  if (dueAt !== null && (typeof dueAt !== "string" || dueAt.length > 64 || !Number.isFinite(Date.parse(dueAt)))) {
    return Response.json({ error: "Invalid due date." }, { status: 400, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    const inserted = await client.query(
      "insert into public.business_tasks(workspace_id,title,description,priority,due_at) values($1,$2,$3,$4,$5) returning *",
      [workspaceId, title, description || null, priority, dueAt],
    );
    return inserted.rows[0];
  });
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json({ task: result }, { status: 201, headers });
}
