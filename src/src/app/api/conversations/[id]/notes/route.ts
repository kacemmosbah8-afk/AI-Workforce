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

type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid conversation ID." }, { status: 400, headers });
  const result = await tenant(async (client, workspaceId) => {
    const exists = await client.query(
      "select 1 from public.conversations where workspace_id=$1 and id=$2 limit 1",
      [workspaceId, id],
    );
    if (!exists.rowCount) return { missing: true as const };
    const notes = await client.query(
      `select n.id,n.conversation_id,n.content,n.created_at,n.author_user_id,
              coalesce(nullif(p.full_name,''),p.email,'Team member') author_name
         from public.conversation_internal_notes n
         join public.profiles p on p.id=n.author_user_id
        where n.workspace_id=$1 and n.conversation_id=$2
        order by n.created_at asc,n.id asc
        limit 200`,
      [workspaceId, id],
    );
    return { missing: false as const, notes: notes.rows };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  if (result.missing) return Response.json({ error: "Conversation not found." }, { status: 404, headers });
  return Response.json({ notes: result.notes }, { headers });
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid conversation ID." }, { status: 400, headers });
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }
  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 10000) return Response.json({ error: "Note payload is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  const content = body && typeof body === "object" && !Array.isArray(body) &&
    typeof (body as Record<string, unknown>).content === "string"
    ? (body as Record<string, string>).content.trim()
    : "";
  if (!content || content.length > 4000) {
    return Response.json({ error: "Internal note must contain between 1 and 4,000 characters." }, { status: 400, headers });
  }

  const result = await tenant(async (client, workspaceId) => {
    const actor = await client.query("select current_setting('app.user_id',true)::uuid as user_id");
    const userId = actor.rows[0]?.user_id;
    if (!userId) return { unauthorized: true as const };
    const inserted = await client.query(
      `insert into public.conversation_internal_notes
        (workspace_id,conversation_id,author_user_id,content)
       select $1,$2,$3,$4
        where exists (select 1 from public.conversations c where c.workspace_id=$1 and c.id=$2)
       returning id,conversation_id,author_user_id,content,created_at`,
      [workspaceId, id, userId, content],
    );
    if (!inserted.rowCount) return { missing: true as const };
    return { missing: false as const, note: { ...inserted.rows[0], author_name: "You" } };
  });
  if (result === null || ("unauthorized" in result && result.unauthorized)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  if (result.missing) return Response.json({ error: "Conversation not found." }, { status: 404, headers });
  return Response.json({ note: result.note }, { status: 201, headers });
}
