import { tenant } from "@/lib/tenant";
import { isJsonRequest, isSameOriginRequest, readJsonObject } from "@/lib/request-security";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  const result = await tenant(async (client, workspaceId) => {
    const owned = await client.query(
      "select id,current_version_id from agents where workspace_id=$1 and id=$2 and deleted_at is null",
      [workspaceId, id]
    );
    if (!owned.rows[0]) return { missing: true as const };
    const versions = await client.query(
      "select id,version_number,instructions,personality,model_name,temperature,max_output_tokens,is_published,created_at from agent_versions where workspace_id=$1 and agent_id=$2 order by version_number desc",
      [workspaceId, id]
    );
    return { missing: false as const, current_version_id: owned.rows[0].current_version_id, versions: versions.rows };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (result.missing) return Response.json({ error: "Employee not found" }, { status: 404 });
  return Response.json(result);
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400 });
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  if (!isJsonRequest(request)) return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  const body = await readJsonObject(request, 2_000);
  if (!body) return Response.json({ error: "Invalid JSON object or request is too large." }, { status: 400 });
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      typeof (body as Record<string, unknown>).version_id !== "string") {
    return Response.json({ error: "version_id is required" }, { status: 400 });
  }
  const versionId = body.version_id;
  if (typeof versionId !== "string" || !uuid.test(versionId)) return Response.json({ error: "Invalid version ID." }, { status: 400 });
  const result = await tenant(async (client, workspaceId) => {
    // Lock the employee row so concurrent restores cannot allocate the same version number.
    const agent = await client.query(
      "select id from agents where workspace_id=$1 and id=$2 and deleted_at is null for update",
      [workspaceId, id]
    );
    if (!agent.rows[0]) return { kind: "missing" as const };
    const source = await client.query(
      "select instructions,personality,model_name,temperature,max_output_tokens from agent_versions where workspace_id=$1 and agent_id=$2 and id=$3",
      [workspaceId, id, versionId]
    );
    if (!source.rows[0]) return { kind: "version_missing" as const };
    const latest = await client.query(
      "select coalesce(max(version_number),0)::int as latest from agent_versions where workspace_id=$1 and agent_id=$2",
      [workspaceId, id]
    );
    const nextNumber = Number(latest.rows[0].latest) + 1;
    const restored = await client.query(
      "insert into agent_versions(workspace_id,agent_id,version_number,instructions,personality,model_name,temperature,max_output_tokens,is_published) values($1,$2,$3,$4,$5,$6,$7,$8,false) returning id,version_number,created_at",
      [workspaceId, id, nextNumber, source.rows[0].instructions, source.rows[0].personality, source.rows[0].model_name, source.rows[0].temperature, source.rows[0].max_output_tokens]
    );
    await client.query(
      "update agents set current_version_id=$3,updated_at=now() where workspace_id=$1 and id=$2",
      [workspaceId, id, restored.rows[0].id]
    );
    return { kind: "restored" as const, version: restored.rows[0] };
  });
  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (result.kind === "missing") return Response.json({ error: "Employee not found" }, { status: 404 });
  if (result.kind === "version_missing") return Response.json({ error: "Version not found for this employee" }, { status: 404 });
  return Response.json({ restored: true, version: result.version });
}
